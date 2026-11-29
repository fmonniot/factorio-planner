import { describe, it, expect, afterEach, vi } from 'vitest'
import { listUploadIds, loadUpload, saveUpload, removeUpload, uploadSourceId, UploadsBlockedError, storeUploadedFile, storeNeededUpload, describeUploadError, uploadMismatchReason } from './uploadStore'
import { GameDataLoadError } from '../data/loader'
import { customPlanSourceId } from './sourceId'
import { useGameDataStore } from './gameDataStore'
import { makeFakeIndexedDb, type FakeIndexedDbOptions } from '../test/fakeIndexedDb'
import { makeMenuGameData } from '../test/menuGameData'

const AT = '2026-01-01T00:00:00.000Z'
const stub = (opts: FakeIndexedDbOptions = {}) => {
  const fake = makeFakeIndexedDb({ version: 2, ...opts })
  vi.stubGlobal('indexedDB', fake.factory)
  return fake
}
const rec = (filename: string) => ({ json: '{}', filename, uploadedAt: AT })

afterEach(() => { vi.unstubAllGlobals() })

describe('uploadStore', () => {
  it('saves an upload and reads it back', async () => {
    stub()
    await saveUpload('custom:a.json#0000000a', '{"x":1}', 'a.json')
    expect(await listUploadIds()).toEqual(['custom:a.json#0000000a'])
    const up = await loadUpload('custom:a.json#0000000a')
    expect(up).toMatchObject({ json: '{"x":1}', filename: 'a.json' })
    expect(new Date(up!.uploadedAt).toISOString()).toBe(up!.uploadedAt)
  })

  it('lists custom ids only, by display name then id, ignoring the bare legacy key', async () => {
    stub({ records: {
      'custom:b.json#0000000b': rec('b.json'), 'custom:a.json#0000000a': rec('a.json'), custom: rec('x.json'), other: rec('o'),
    } })
    expect(await listUploadIds()).toEqual(['custom:a.json#0000000a', 'custom:b.json#0000000b'])
  })

  it('replaces an upload saved under an existing id', async () => {
    const fake = stub({ records: { 'custom:a.json#0000000a': { json: 'old', filename: 'a.json', uploadedAt: AT } } })
    await saveUpload('custom:a.json#0000000a', 'new', 'a.json')
    expect(fake.records.size).toBe(1)
    const up = await loadUpload('custom:a.json#0000000a')
    expect(up?.json).toBe('new')
    expect(up!.uploadedAt > AT).toBe(true)
  })

  it('returns null for a missing or unreadable record', async () => {
    stub({ records: { 'custom:bad#0000000a': { nope: true } } })
    expect(await loadUpload('custom:missing#0000000a')).toBeNull()
    expect(await loadUpload('custom:bad#0000000a')).toBeNull()
  })

  it('re-keys the version 1 entry on upgrade so stamped plans keep matching', async () => {
    const modSet = { base: '2.0.1', m: '1' }
    const fake = stub({ version: 1, records: { custom: { json: JSON.stringify({ modSet }), filename: 'x.json' } } })
    expect(await listUploadIds()).toEqual([customPlanSourceId('x.json', modSet)])
    expect([...fake.records.keys()]).toEqual([customPlanSourceId('x.json', modSet)])
    expect(fake.records.get(customPlanSourceId('x.json', modSet))).toMatchObject({ filename: 'x.json', json: JSON.stringify({ modSet }) })
    expect(fake.version()).toBe(2)
  })

  it('leaves an unreadable version 1 entry in place and still upgrades', async () => {
    const fake = stub({ version: 1, records: { custom: { json: 'not json', filename: 'x.json' } } })
    expect(await listUploadIds()).toEqual([])
    expect(fake.records.has('custom')).toBe(true)
    expect(fake.version()).toBe(2)
  })

  it('keeps the old entry and still upgrades when the copy cannot be stored', async () => {
    const modSet = { base: '2.0.1' }
    const fake = stub({
      version: 1, records: { custom: { json: JSON.stringify({ modSet }), filename: 'x.json' } },
      failRequest: (op) => op === 'put',
    })
    expect(await listUploadIds()).toEqual([])
    expect(fake.records.has('custom')).toBe(true)
    expect(fake.log, 'no delete after a failed put').not.toContain('delete:custom')
    expect(fake.version()).toBe(2)
  })

  it('still upgrades when reading or deleting the old entry fails', async () => {
    const modSet = { base: '2.0.1' }
    const record = { custom: { json: JSON.stringify({ modSet }), filename: 'x.json' } }
    const a = stub({ version: 1, records: record, failRequest: (op) => op === 'get' })
    expect(await listUploadIds()).toEqual([])
    expect(a.version()).toBe(2)
    vi.unstubAllGlobals()
    const b = stub({ version: 1, records: record, failRequest: (op) => op === 'delete' })
    await listUploadIds()
    expect(b.version()).toBe(2)
  })

  it('the fake aborts an upgrade whose request fails unhandled', async () => {
    const fake = stub({ version: 1, records: { custom: rec('x.json') }, failRequest: (op) => op === 'get' })
    const req = fake.factory.open('x', 2)
    req.onupgradeneeded = () => { (req.transaction as unknown as IDBTransaction).objectStore('s').get('custom') }
    await new Promise<void>(r => { req.onerror = () => r(); req.onsuccess = () => r() })
    expect(fake.version()).toBe(1)
  })

  it('creates the store when there is no database yet', async () => {
    const fake = stub({ version: 0 })
    expect(await listUploadIds()).toEqual([])
    expect(fake.records.size).toBe(0)
    expect(fake.version()).toBe(2)
  })

  describe('removeUpload', () => {
    const ID = 'custom:a.json#0000000a'

    it('deletes when the check says unused, keeps when it does not', async () => {
      const fake = stub({ records: { [ID]: rec('a.json') } })
      expect(await removeUpload(ID, () => false)).toBe(false)
      expect(fake.records.has(ID)).toBe(true)
      expect(await removeUpload(ID, () => true)).toBe(true)
      expect(fake.records.has(ID)).toBe(false)
    })

    it('asks in the same task that issues the delete', async () => {
      const fake = stub({ records: { [ID]: rec('a.json') } })
      let logAtAsk: string[] = []
      await removeUpload(ID, () => { logAtAsk = [...fake.log]; return true })
      expect(logAtAsk.at(-1)).toBe(`getKey:${ID}`)
      expect(fake.log.at(-1)).toBe(`delete:${ID}`)
    })

    it('does not ask for a missing upload, and asks once for a stored one', async () => {
      stub({ records: { [ID]: rec('a.json') } })
      const ask = vi.fn(() => true)
      expect(await removeUpload('custom:none#0000000a', ask)).toBe(false)
      expect(ask).not.toHaveBeenCalled()
      await removeUpload(ID, ask)
      expect(ask).toHaveBeenCalledTimes(1)
    })
  })

  describe('uploadSourceId', () => {
    it('gives the id the loaded status carries', () => {
      const json = JSON.stringify(makeMenuGameData())
      useGameDataStore.getState().importGameData(json, 'custom:f.json')
      const status = useGameDataStore.getState().status
      expect(status.type === 'loaded' && status.sourceId).toBe(uploadSourceId(json, 'f.json'))
    })

    it('throws for invalid JSON and for a file that fails validation', () => {
      expect(() => uploadSourceId('nope', 'f.json')).toThrow(SyntaxError)
      expect(() => uploadSourceId('{}', 'f.json')).toThrow(/Invalid game data/)
    })
  })

  describe('storeUploadedFile', () => {
    it('stores the file under its source id and resolves the id', async () => {
      const fake = stub()
      const json = JSON.stringify(makeMenuGameData())
      const id = await storeUploadedFile(new File([json], 'f.json'))
      expect(id).toBe(uploadSourceId(json, 'f.json'))
      expect(fake.records.get(id)).toMatchObject({ filename: 'f.json', json })
    })

    it('stores nothing for an invalid file and throws', async () => {
      const fake = stub()
      await expect(storeUploadedFile(new File(['{}'], 'f.json'))).rejects.toThrow(/Invalid game data/)
      await expect(storeUploadedFile(new File(['nope'], 'f.json'))).rejects.toBeInstanceOf(SyntaxError)
      expect(fake.records.size).toBe(0)
    })
  })

  describe('storeNeededUpload', () => {
    const json = () => JSON.stringify(makeMenuGameData())

    it('stores the very file the plan needs', async () => {
      const fake = stub()
      const id = uploadSourceId(json(), 'mine.json')
      expect(await storeNeededUpload(id, new File([json()], 'mine.json'))).toEqual({ type: 'stored' })
      expect(fake.records.has(id)).toBe(true)
    })

    it('refuses a file with another name and stores nothing', async () => {
      const fake = stub()
      const id = uploadSourceId(json(), 'mine.json')
      expect(await storeNeededUpload(id, new File([json()], 'other.json')))
        .toEqual({ type: 'refused', message: uploadMismatchReason(id, uploadSourceId(json(), 'other.json')) })
      expect(fake.records.size).toBe(0)
    })

    it('refuses a file with another mod set', async () => {
      const fake = stub()
      const id = uploadSourceId(json(), 'mine.json')
      const other = makeMenuGameData()
      other.modSet = { ...other.modSet, extra: '1.0.0' }
      const r = await storeNeededUpload(id, new File([JSON.stringify(other)], 'mine.json'))
      expect(r).toMatchObject({ type: 'refused', message: expect.stringContaining('different mod set') })
      expect(fake.records.size).toBe(0)
    })

    it('refuses invalid JSON', async () => {
      stub()
      const r = await storeNeededUpload('custom:mine.json#0000000a', new File(['nope'], 'mine.json'))
      expect(r).toMatchObject({ type: 'refused', message: expect.stringMatching(/^Invalid JSON/) })
    })
  })

  describe('describeUploadError', () => {
    it('words each kind of failure', () => {
      expect(describeUploadError(new GameDataLoadError([{ path: 'items', message: 'Required' }]))).toBe('Invalid game data:\nitems: Required')
      expect(describeUploadError(new SyntaxError('Unexpected token'))).toBe('Invalid JSON: Unexpected token')
      expect(describeUploadError(new Error('disk full'))).toBe('Could not store the uploaded file: disk full')
    })
  })

  describe('uploadMismatchReason', () => {
    const a = 'custom:a.json#0000000a'
    it('is null for the very same file', () => {
      expect(uploadMismatchReason(a, a)).toBeNull()
    })

    it('names both file names when they differ', () => {
      expect(uploadMismatchReason(a, 'custom:b.json#0000000a')).toBe('This plan was made with "a.json"; the file you picked is called "b.json".')
    })

    it('says the mod set differs when only the fingerprint does', () => {
      expect(uploadMismatchReason(a, 'custom:a.json#0000000b')).toBe('"a.json" has a different mod set than the file this plan was made with.')
    })
  })

  it('rejects with a hint to close other tabs when the upgrade is blocked', async () => {
    stub({ blocked: true })
    await expect(listUploadIds()).rejects.toThrow('Close the other Factorio Planner tabs')
    await expect(listUploadIds()).rejects.toBeInstanceOf(UploadsBlockedError)
  })

  it('closes a connection that opens after the blocked open was rejected', async () => {
    const fake = stub({ blocked: 'later' })
    await expect(listUploadIds()).rejects.toThrow('Close the other')
    await new Promise(r => setTimeout(r, 20))
    expect(fake.closes()).toBe(1)
  })
})
