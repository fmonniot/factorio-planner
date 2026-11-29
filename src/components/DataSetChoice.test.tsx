import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DataSetChoice } from './DataSetChoice'
import { clearDataSetInfoCache } from './useDataSetInfos'
import { makeFakeIndexedDb, type FakeIndexedDbOptions } from '../test/fakeIndexedDb'
import { makeMenuGameData } from '../test/menuGameData'
import { uploadSourceId } from '../store/uploadStore'

const INFOS: Record<string, unknown> = {
  nullius: { factorioVersion: '2.0.76', modSet: { base: '2.0.76', nullius: '2.0.4', flib: '0.14.2' }, recipeCount: 2033 },
  'kompetenz-seablock': { factorioVersion: '2.0.77', modSet: { base: '2.0.77', SeaBlock: '0.6.0' }, recipeCount: 1 },
}
const json = (modSet?: Record<string, string>) => JSON.stringify({ ...makeMenuGameData(), ...(modSet ? { modSet } : {}) })
const record = (body: string, filename: string) => ({ json: body, filename, uploadedAt: '2026-01-01T00:00:00.000Z' })
const stubIdb = (opts: FakeIndexedDbOptions = {}) => {
  const fake = makeFakeIndexedDb({ version: 2, ...opts })
  vi.stubGlobal('indexedDB', fake.factory)
  return fake
}

beforeEach(() => {
  clearDataSetInfoCache()
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const id = Object.keys(INFOS).find(k => url.includes(`/${k}/`))
    return Promise.resolve(id ? Response.json(INFOS[id]) : new Response('', { status: 404 }))
  }))
  stubIdb()
})
afterEach(() => vi.unstubAllGlobals())

describe('DataSetChoice', () => {
  it('lists the bundled data sets with their versions', async () => {
    render(<DataSetChoice onPick={vi.fn()} onUploaded={vi.fn()} />)
    expect(await screen.findByText('Factorio 2.0.76 · 2 mods · 2033 recipes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nullius' })).toHaveAccessibleDescription('2.0.4 Factorio 2.0.76 · 2 mods · 2033 recipes')
    expect(screen.getByRole('button', { name: 'Seablock' })).toHaveAccessibleDescription('0.6.0 Factorio 2.0.77 · 1 mod · 1 recipe')
  })

  it('still lists a data set whose info cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 500 }))))
    render(<DataSetChoice onPick={vi.fn()} onUploaded={vi.fn()} />)
    await new Promise(r => setTimeout(r, 0))
    expect(screen.getByRole('button', { name: 'Nullius' })).toHaveAccessibleDescription('')
    expect(screen.getByRole('button', { name: 'Seablock' })).toBeEnabled()
  })

  it('hands the picked data set over', async () => {
    const onPick = vi.fn()
    render(<DataSetChoice onPick={onPick} onUploaded={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Seablock' }))
    expect(onPick).toHaveBeenCalledWith('kompetenz-seablock')
  })

  it('disables every choice when asked to', () => {
    render(<DataSetChoice onPick={vi.fn()} onUploaded={vi.fn()} disabled />)
    for (const name of ['Nullius', 'Seablock', 'Upload game data…']) expect(screen.getByRole('button', { name })).toBeDisabled()
  })

  it('lists the stored uploads, with the fingerprint when two share a name', async () => {
    const a = json(), b = json({ base: '2.0.0', other: '1' })
    stubIdb({ records: {
      [uploadSourceId(a, 'mine.json')]: record(a, 'mine.json'),
      [uploadSourceId(b, 'mine.json')]: record(b, 'mine.json'),
      [uploadSourceId(a, 'solo.json')]: record(a, 'solo.json'),
    } })
    const onPick = vi.fn()
    render(<DataSetChoice onPick={onPick} onUploaded={vi.fn()} />)
    expect(await screen.findByRole('button', { name: 'solo.json' })).toBeInTheDocument()
    const clashing = screen.getAllByRole('button', { name: /^mine\.json \(/ })
    expect(clashing).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'solo.json' }))
    expect(onPick).toHaveBeenCalledWith(uploadSourceId(a, 'solo.json'))
  })

  it('stores a valid upload and hands its id over', async () => {
    const fake = stubIdb()
    const onUploaded = vi.fn()
    const { container } = render(<DataSetChoice onPick={vi.fn()} onUploaded={onUploaded} />)
    const body = json()
    await userEvent.upload(container.querySelector('input[type="file"]')!, new File([body], 'mine.json', { type: 'application/json' }))
    await vi.waitFor(() => expect(onUploaded).toHaveBeenCalledWith(uploadSourceId(body, 'mine.json')))
    expect(fake.records.size).toBe(1)
  })

  it('shows why an invalid file was refused and hands nothing over', async () => {
    const fake = stubIdb()
    const onUploaded = vi.fn()
    const { container } = render(<DataSetChoice onPick={vi.fn()} onUploaded={onUploaded} />)
    await userEvent.upload(container.querySelector('input[type="file"]')!, new File(['nope'], 'bad.json', { type: 'application/json' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Invalid JSON/)
    expect(onUploaded).not.toHaveBeenCalled()
    expect(fake.records.size).toBe(0)
  })

  it('says to close the other tabs when they block the stored uploads', async () => {
    stubIdb({ blocked: true })
    render(<DataSetChoice onPick={vi.fn()} onUploaded={vi.fn()} />)
    expect(await screen.findByText(/Close the other Factorio Planner tabs/)).toBeInTheDocument()
  })
})
