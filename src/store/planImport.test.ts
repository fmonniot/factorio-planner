import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { routePlanStamp, readDataSet, checkPlanAgainstDataSet } from './planImport'
import { useGameDataStore } from './gameDataStore'
import { SERVER_DATASETS } from './dataSets'
import { uploadSourceId } from './uploadStore'
import { makeFakeIndexedDb } from '../test/fakeIndexedDb'
import { makeMenuGameData } from '../test/menuGameData'
import { makeEmptyBlock } from './blockStore'
import type { AppState, GameData } from '../data/types'

const AT = '2026-01-01T00:00:00.000Z'
const rec = (filename: string, json = '{}') => ({ json, filename, uploadedAt: AT })
const NULLIUS = SERVER_DATASETS[0]
const SEA = SERVER_DATASETS[1]

function stubFetch(handler: (url: string) => { ok: boolean; status?: number; body?: string }) {
  const fn = vi.fn(async (url: string) => {
    const r = handler(String(url))
    return { ok: r.ok, status: r.status ?? (r.ok ? 200 : 500), text: async () => r.body ?? '' } as Response
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

beforeEach(() => { useGameDataStore.setState({ status: { type: 'empty' } }) })
afterEach(() => { vi.unstubAllGlobals() })

describe('routePlanStamp', () => {
  it('asks when there is no stamp', async () => {
    expect(await routePlanStamp(null)).toEqual({ type: 'ask' })
  })

  it('routes a bundled id, normalised, without touching IndexedDB', async () => {
    const open = vi.fn(() => { throw new Error('IndexedDB touched') })
    vi.stubGlobal('indexedDB', { open })
    expect(await routePlanStamp({ id: 'nullius' })).toEqual({ type: 'data-set', dataSet: 'nullius' })
    expect(await routePlanStamp({ id: 'kompetenz-seablock/' })).toEqual({ type: 'data-set', dataSet: 'kompetenz-seablock' })
    expect(open).not.toHaveBeenCalled()
  })

  it('routes a stored upload by its exact id', async () => {
    vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2, records: { 'custom:a.json#0000abcd': rec('a.json') } }).factory)
    expect(await routePlanStamp({ id: 'custom:a.json#0000abcd' })).toEqual({ type: 'data-set', dataSet: 'custom:a.json#0000abcd' })
  })

  it('reports an upload that is not stored, also under another file name', async () => {
    vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2, records: { 'custom:b.json#0000abcd': rec('b.json') } }).factory)
    expect(await routePlanStamp({ id: 'custom:a.json#0000abcd' })).toEqual({ type: 'missing-upload', dataSet: 'custom:a.json#0000abcd' })
  })

  it('asks for an unknown, fingerprint-less or malformed id', async () => {
    expect(await routePlanStamp({ id: 'old-set' })).toEqual({ type: 'ask' })
    expect(await routePlanStamp({ id: 'custom:a.json' })).toEqual({ type: 'ask' })
    expect(await routePlanStamp({ id: '??' })).toEqual({ type: 'ask' })
  })

  it('errors when the stored uploads cannot be listed', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no database') } })
    expect(await routePlanStamp({ id: 'custom:a.json#0000abcd' })).toEqual({ type: 'error', message: 'no database' })
  })
})

describe('readDataSet', () => {
  it('reads a bundled set through fetch without touching the store', async () => {
    const before = useGameDataStore.getState().status
    const fetchFn = stubFetch(() => ({ ok: true, body: JSON.stringify(makeMenuGameData()) }))
    const r = await readDataSet(NULLIUS.id)
    expect(r.type).toBe('ok')
    expect(fetchFn).toHaveBeenCalledWith(NULLIUS.url)
    expect(useGameDataStore.getState().status).toBe(before)
  })

  it('reports an HTTP failure', async () => {
    stubFetch(() => ({ ok: false, status: 500 }))
    expect(await readDataSet(NULLIUS.id)).toEqual({ type: 'error', message: 'Could not load the game data (HTTP 500)' })
  })

  it('reads a stored upload and reports a missing one', async () => {
    const json = JSON.stringify(makeMenuGameData())
    const id = uploadSourceId(json, 'mine.json')
    vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2, records: { [id]: rec('mine.json', json) } }).factory)
    const before = useGameDataStore.getState().status
    expect((await readDataSet(id)).type).toBe('ok')
    expect(await readDataSet('custom:gone.json#0000000a')).toEqual({ type: 'missing-upload' })
    expect(useGameDataStore.getState().status).toBe(before)
  })

  it('reports invalid JSON and an unknown id', async () => {
    stubFetch(() => ({ ok: true, body: 'nope' }))
    const r = await readDataSet(NULLIUS.id)
    expect(r).toMatchObject({ type: 'error', message: expect.stringMatching(/^Invalid JSON/) })
    expect(await readDataSet('x')).toEqual({ type: 'error', message: 'Unknown game data "x".' })
    expect(useGameDataStore.getState().status).toEqual({ type: 'empty' })
  })
})

describe('checkPlanAgainstDataSet', () => {
  const planWithGoal = (itemId: string): AppState => {
    const block = makeEmptyBlock('B')
    return { blocks: [{ ...block, products: [{ id: 'p', itemId, extraRate: 1 }] }], activeBlockId: block.id, horizonTechnologyIds: [], defaultMachineOverrides: {} }
  }
  const dataWithItem = (id: string | null): GameData => {
    const data = makeMenuGameData()
    return { ...data, items: id === null ? {} : { [id]: { ...Object.values(data.items)[0], id } } } as GameData
  }

  it('reuses the loaded data when it is the plan\'s set', async () => {
    const fetchFn = stubFetch(() => ({ ok: true, body: '{}' }))
    useGameDataStore.setState({ status: { type: 'loaded', gameData: dataWithItem(null), sourceId: NULLIUS.id } })
    expect(await checkPlanAgainstDataSet(planWithGoal('ghost'), NULLIUS.id)).toEqual({ type: 'ok', unknownIds: ['ghost'] })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('reads the data set again when fresh, or when another set is loaded', async () => {
    const fetchFn = stubFetch(() => ({ ok: true, body: JSON.stringify(makeMenuGameData()) }))
    useGameDataStore.setState({ status: { type: 'loaded', gameData: dataWithItem(null), sourceId: NULLIUS.id } })
    await checkPlanAgainstDataSet(planWithGoal('ghost'), NULLIUS.id, { fresh: true })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await checkPlanAgainstDataSet(planWithGoal('ghost'), SEA.id)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('checks against the plan\'s own set, not the loaded one', async () => {
    // Nullius (loaded) defines the item; Seablock (read) does not.
    useGameDataStore.setState({ status: { type: 'loaded', gameData: dataWithItem('x'), sourceId: NULLIUS.id } })
    stubFetch(() => ({ ok: true, body: JSON.stringify(makeMenuGameData()) }))
    expect(await checkPlanAgainstDataSet(planWithGoal('x'), NULLIUS.id)).toEqual({ type: 'ok', unknownIds: [] })
    expect(await checkPlanAgainstDataSet(planWithGoal('x'), SEA.id)).toEqual({ type: 'ok', unknownIds: ['x'] })
  })

  it('maps a missing upload to a message', async () => {
    vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2, records: {} }).factory)
    expect(await checkPlanAgainstDataSet(planWithGoal('x'), 'custom:gone.json#0000000a'))
      .toEqual({ type: 'error', message: 'That game data file is not stored in this browser.' })
  })
})
