import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NewPlanDialog } from './NewPlanDialog'
import * as persistence from '../store/persistence'
import { clearDataSetInfoCache } from './useDataSetInfos'
import { makeFakeIndexedDb } from '../test/fakeIndexedDb'
import { makeMenuGameData } from '../test/menuGameData'
import { uploadSourceId } from '../store/uploadStore'

beforeEach(() => {
  clearDataSetInfoCache()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 404 }))))
  vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2 }).factory)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('NewPlanDialog', () => {
  it('creates a plan for the picked game and closes', async () => {
    const create = vi.spyOn(persistence, 'createPlanFor').mockResolvedValue({ type: 'opened' })
    const onClose = vi.fn()
    render(<NewPlanDialog onClose={onClose} />)
    expect(screen.getByRole('heading', { name: 'New plan' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Seablock' }))
    expect(create).toHaveBeenCalledWith('kompetenz-seablock')
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('closes when the plan failed to open too: the opening screen says why', async () => {
    vi.spyOn(persistence, 'createPlanFor').mockResolvedValue({ type: 'failed' })
    const onClose = vi.fn()
    render(<NewPlanDialog onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nullius' }))
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('shows a refusal and stays open', async () => {
    vi.spyOn(persistence, 'createPlanFor').mockResolvedValue({ type: 'error', message: 'Unknown game data.' })
    const onClose = vi.fn()
    render(<NewPlanDialog onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nullius' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Unknown game data.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('creates a plan for an uploaded file, loading it again', async () => {
    const create = vi.spyOn(persistence, 'createPlanFor').mockResolvedValue({ type: 'opened' })
    const { baseElement } = render(<NewPlanDialog onClose={vi.fn()} />)
    const body = JSON.stringify(makeMenuGameData())
    await userEvent.upload(baseElement.querySelector('input[type="file"]')!, new File([body], 'mine.json', { type: 'application/json' }))
    await vi.waitFor(() => expect(create).toHaveBeenCalledWith(uploadSourceId(body, 'mine.json'), { reload: true }))
  })

  it('closes with Cancel', async () => {
    const onClose = vi.fn()
    render(<NewPlanDialog onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('does not close again when the load ends after Cancel', async () => {
    let finish!: (r: { type: 'opened' }) => void
    vi.spyOn(persistence, 'createPlanFor').mockReturnValue(new Promise(resolve => { finish = resolve }))
    const onClose = vi.fn()
    render(<NewPlanDialog onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'Nullius' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    cleanup()
    finish({ type: 'opened' })
    await new Promise(r => setTimeout(r, 0))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
