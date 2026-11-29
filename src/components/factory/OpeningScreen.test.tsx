import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { OpeningScreen } from './OpeningScreen'
import { usePlansStore } from '../../store/plansStore'
import * as persistence from '../../store/persistence'
import { clearDataSetInfoCache } from '../useDataSetInfos'
import { makeFakeIndexedDb } from '../../test/fakeIndexedDb'
import { makeMenuGameData } from '../../test/menuGameData'
import { uploadSourceId } from '../../store/uploadStore'

const T0 = '2026-01-01T00:00:00.000Z'
const body = JSON.stringify(makeMenuGameData())
const UP = uploadSourceId(body, 'mine.json')

beforeEach(() => {
  clearDataSetInfoCache()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 404 }))))
  usePlansStore.setState({
    sourceId: 'nullius',
    activePlanId: 'n1',
    opening: null,
    plans: [
      { id: 'n1', name: 'Iron', dataSet: 'nullius', updatedAt: T0 },
      { id: 's1', name: 'Sea plan', dataSet: 'kompetenz-seablock', updatedAt: T0 },
      { id: 'u1', name: 'Mine', dataSet: UP, updatedAt: T0 },
    ],
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
})

describe('OpeningScreen', () => {
  it('says which game is loading and for which plan', () => {
    render(<OpeningScreen opening={{ type: 'loading', planId: 's1', dataSet: 'kompetenz-seablock' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading Seablock…')
    expect(screen.getByText('Sea plan')).toBeInTheDocument()
    expect(screen.getByTestId('plan-opening')).toBeInTheDocument()
  })

  describe('load error', () => {
    const opening = { type: 'error' as const, planId: 's1', dataSet: 'kompetenz-seablock', message: 'Could not load the game data (HTTP 500)' }

    it('shows the message and retries the plan', async () => {
      const open = vi.spyOn(persistence, 'openPlan').mockResolvedValue({ type: 'opened' })
      render(<OpeningScreen opening={opening} />)
      expect(screen.getByRole('alert')).toHaveTextContent('Could not load the game data (HTTP 500)')
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(open).toHaveBeenCalledWith('s1')
    })

    it('offers the other plans, each with its game', async () => {
      const open = vi.spyOn(persistence, 'openPlan').mockResolvedValue({ type: 'opened' })
      render(<OpeningScreen opening={opening} />)
      expect(screen.queryByRole('button', { name: /Sea plan/ })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Iron/ })).toHaveTextContent('Nullius')
      await userEvent.click(screen.getByRole('button', { name: /Iron/ }))
      expect(open).toHaveBeenCalledWith('n1')
    })
  })

  describe('missing upload', () => {
    const opening = { type: 'missing-upload' as const, planId: 'u1', dataSet: UP }
    const pick = (file: File) => userEvent.upload(document.querySelector('input[type="file"]')!, file)

    it('names the file', () => {
      render(<OpeningScreen opening={opening} />)
      expect(screen.getByText(/needs the game data file "mine\.json"/)).toBeInTheDocument()
    })

    it('stores the exact file and opens the plan again, loading it anew', async () => {
      const fake = makeFakeIndexedDb({ version: 2 })
      vi.stubGlobal('indexedDB', fake.factory)
      const open = vi.spyOn(persistence, 'openPlan').mockResolvedValue({ type: 'opened' })
      render(<OpeningScreen opening={opening} />)
      await pick(new File([body], 'mine.json', { type: 'application/json' }))
      await vi.waitFor(() => expect(open).toHaveBeenCalledWith('u1', { reload: true }))
      expect(fake.records.has(UP)).toBe(true)
    })

    it('refuses a file with another name and stores nothing', async () => {
      const fake = makeFakeIndexedDb({ version: 2 })
      vi.stubGlobal('indexedDB', fake.factory)
      const open = vi.spyOn(persistence, 'openPlan').mockResolvedValue({ type: 'opened' })
      render(<OpeningScreen opening={opening} />)
      await pick(new File([body], 'other.json', { type: 'application/json' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('This plan was made with "mine.json"; the file you picked is called "other.json".')
      expect(fake.records.size).toBe(0)
      expect(open).not.toHaveBeenCalled()
    })

    it('refuses a file with the same name and another mod set', async () => {
      const fake = makeFakeIndexedDb({ version: 2 })
      vi.stubGlobal('indexedDB', fake.factory)
      render(<OpeningScreen opening={opening} />)
      await pick(new File([JSON.stringify({ ...makeMenuGameData(), modSet: { base: '2.0.0', other: '1' } })], 'mine.json', { type: 'application/json' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('"mine.json" has a different mod set than the file this plan was made with.')
      expect(fake.records.size).toBe(0)
    })

    it('shows why an unreadable file is refused', async () => {
      render(<OpeningScreen opening={opening} />)
      await pick(new File(['nope'], 'mine.json', { type: 'application/json' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/^Invalid JSON/)
    })
  })

  it('asks which game a plan with none is for, and stamps the pick', async () => {
    const choose = vi.spyOn(persistence, 'chooseDataSetFor').mockResolvedValue({ type: 'opened' })
    vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2 }).factory)
    render(<OpeningScreen opening={{ type: 'unknown-data-set', planId: 'n1' }} />)
    expect(screen.getByRole('heading', { name: 'Which game is this plan for?' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nullius' }))
    expect(choose).toHaveBeenCalledWith('n1', 'nullius')
  })

  describe('All plans', () => {
    it.each([
      ['a load error', { type: 'error' as const, planId: 'n1', dataSet: 'nullius', message: 'boom' }],
      ['a missing upload', { type: 'missing-upload' as const, planId: 'u1', dataSet: UP }],
      ['a plan with no game', { type: 'unknown-data-set' as const, planId: 'n1' }],
    ])('leaves for the library from %s', async (_name, opening) => {
      const openLibrary = vi.spyOn(persistence, 'openLibrary').mockImplementation(() => {})
      render(<OpeningScreen opening={opening} />)
      await userEvent.click(screen.getByRole('button', { name: 'All plans' }))
      expect(openLibrary).toHaveBeenCalledTimes(1)
    })

    it('is not offered while the plan loads', () => {
      render(<OpeningScreen opening={{ type: 'loading', planId: 'n1', dataSet: 'nullius' }} />)
      expect(screen.queryByRole('button', { name: 'All plans' })).not.toBeInTheDocument()
    })
  })
})

