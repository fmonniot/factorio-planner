import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlanLibrary } from './PlanLibrary'
import { usePlansStore } from '../../store/plansStore'
import { useGameDataStore } from '../../store/gameDataStore'
import { makeEmptyBlock } from '../../store/blockStore'
import { planKey, PLAN_LIST_KEY } from '../../store/sourceId'
import * as persistence from '../../store/persistence'
import * as planFiles from '../planFiles'
import { clearDataSetInfoCache } from '../useDataSetInfos'
import type { PlanEntry } from '../../data/types'

const recent = () => new Date(Date.now() - 5 * 60_000).toISOString()
const entry = (id: string, name: string, dataSet: string | null): PlanEntry => ({ id, name, dataSet, updatedAt: recent() })

function seed(plans: PlanEntry[], bodies: Record<string, number> = {}) {
  localStorage.setItem(PLAN_LIST_KEY, JSON.stringify({ lastPlanId: null, plans }))
  for (const p of plans) {
    const blocks = Array.from({ length: bodies[p.id] ?? 1 }, (_, i) => makeEmptyBlock(`${p.name} block ${i + 1}`))
    localStorage.setItem(planKey(p.id), JSON.stringify({ blocks, activeBlockId: blocks[0].id }))
  }
  usePlansStore.setState({ plans })
}

const row = (name: string) => screen.getByRole('button', { name: `Open ${name}` }).closest('[data-testid="plan-row"]') as HTMLElement

beforeEach(() => {
  clearDataSetInfoCache()
  localStorage.clear()
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
  useGameDataStore.setState({ status: { type: 'empty' } })
})
afterEach(() => {
  vi.restoreAllMocks()
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
})

describe('PlanLibrary', () => {
  it('explains what a plan is when the list is empty, with only New plan and Import plan…', () => {
    render(<PlanLibrary />)
    expect(screen.getByTestId('plan-library-empty')).toHaveTextContent(/A plan is one factory for one game/)
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['New plan', 'Import plan…'])
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('lists each plan in order with its game, a version for a bundled game, and its last edit', async () => {
    seed([entry('a', 'Iron', 'nullius'), entry('b', 'Sea', 'kompetenz-seablock'), entry('c', 'Lost', null)])
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.includes('nullius')
      ? new Response(JSON.stringify({ factorioVersion: '2.0.9', modSet: { nullius: '1.2.3' }, recipeCount: 5 }), { status: 200 })
      : new Response('', { status: 404 }))))
    render(<PlanLibrary />)
    const items = within(screen.getByRole('list', { name: 'Plans' })).getAllByRole('listitem')
    expect(items.map(li => li.querySelector('[data-testid="plan-row-data-set"]')?.textContent)).toEqual(['Nullius', 'Seablock', 'Unknown game'])
    expect(within(items[0]).getByRole('button', { name: 'Open Iron' })).toHaveTextContent('Iron')
    expect(within(items[0]).getByTestId('plan-row-edited')).toHaveTextContent('Edited 5 min ago')
    expect(await within(items[0]).findByText('1.2.3')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('opens a plan from its row, and shows an error when it is gone', async () => {
    seed([entry('a', 'Iron', 'nullius')])
    const open = vi.spyOn(persistence, 'openPlan').mockResolvedValue({ type: 'error', message: 'That plan no longer exists.' })
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Open Iron' }))
    expect(open).toHaveBeenCalledWith('a')
    expect(await screen.findByText('That plan no longer exists.')).toBeInTheDocument()
  })

  it('opens the New plan dialog', async () => {
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'New plan' }))
    expect(screen.getByRole('heading', { name: 'New plan' })).toBeInTheDocument()
  })

  it('asks for a file from Import plan…', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Import plan…' }))
    expect(click).toHaveBeenCalled()
    expect(document.querySelector('[data-plan-import-input]')).not.toBeNull()
    document.querySelectorAll('[data-plan-import-input]').forEach(el => el.remove())
  })

  it('renames a plan from its row, the field pre-filled', async () => {
    seed([entry('a', 'Iron', 'nullius')])
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Rename Iron' }))
    const input = screen.getByRole('textbox', { name: 'Plan name' })
    expect(input).toHaveValue('Iron')
    await userEvent.clear(input)
    await userEvent.type(input, 'Steel{Enter}')
    expect(usePlansStore.getState().plans[0].name).toBe('Steel')
    expect(screen.getByRole('button', { name: 'Open Steel' })).toBeInTheDocument()
  })

  it('duplicates a plan right after it, staying in the library', async () => {
    seed([entry('a', 'Iron', 'nullius'), entry('b', 'Sea', 'kompetenz-seablock')])
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate Iron' }))
    const names = within(screen.getByRole('list', { name: 'Plans' })).getAllByRole('listitem').map(li => li.querySelector('button')?.getAttribute('aria-label'))
    expect(names).toEqual(['Open Iron', 'Open Iron (copy)', 'Open Sea'])
    expect(usePlansStore.getState().activePlanId).toBeNull()
  })

  it('deletes after confirming, saying how many blocks go and never mentioning the library', async () => {
    seed([entry('a', 'Iron', 'nullius')], { a: 3 })
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Iron' }))
    expect(screen.getByText(/Its 3 blocks will be lost\./)).toBeInTheDocument()
    expect(screen.queryByText(/plan library/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete plan' }))
    expect(usePlansStore.getState().plans).toEqual([])
    expect(screen.getByTestId('plan-library-empty')).toBeInTheDocument()
  })

  it('mentions the library when the open plan is the only plan', async () => {
    seed([entry('a', 'Iron', 'nullius')])
    usePlansStore.setState({ activePlanId: 'a', sourceId: 'nullius' })
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Iron' }))
    expect(screen.getByText(/You will be back at the plan library\./)).toBeInTheDocument()
  })

  it('exports a stored plan with the stamp of its game', async () => {
    seed([entry('b', 'Sea', 'kompetenz-seablock')])
    const download = vi.spyOn(planFiles, 'savePlanFile').mockResolvedValue({ type: 'ok' })
    render(<PlanLibrary />)
    await userEvent.click(within(row('Sea')).getByRole('button', { name: 'Export Sea' }))
    expect(download).toHaveBeenCalledTimes(1)
    const [json, fileName] = download.mock.calls[0]
    expect(JSON.parse(json)).toMatchObject({ dataSet: { id: 'kompetenz-seablock', name: 'Seablock' }, blocks: [expect.anything()] })
    expect(fileName).toMatch(/^factorio-plan-sea-\d{4}-\d{2}-\d{2}\.json$/)
  })

  it('shows the error when a plan cannot be exported', async () => {
    seed([entry('b', 'Sea', 'kompetenz-seablock')])
    localStorage.setItem(planKey('b'), '{nope')
    const download = vi.spyOn(planFiles, 'savePlanFile').mockResolvedValue({ type: 'ok' })
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Export Sea' }))
    expect(download).not.toHaveBeenCalled()
    expect(await screen.findByText("This plan's content cannot be read.")).toBeInTheDocument()
  })

  it('shows the error when the file cannot be saved', async () => {
    seed([entry('b', 'Sea', 'kompetenz-seablock')])
    vi.spyOn(planFiles, 'savePlanFile').mockResolvedValue({ type: 'error', message: 'Could not write /x: Permission denied' })
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Export Sea' }))
    expect(await screen.findByText('Could not write /x: Permission denied')).toBeInTheDocument()
  })

  it('closes a rename dialog whose plan another tab deleted', async () => {
    seed([entry('a', 'Iron', 'nullius'), entry('b', 'Sea', 'kompetenz-seablock')])
    render(<PlanLibrary />)
    await userEvent.click(screen.getByRole('button', { name: 'Rename Iron' }))
    expect(screen.getByRole('textbox', { name: 'Plan name' })).toBeInTheDocument()
    act(() => usePlansStore.setState({ plans: usePlansStore.getState().plans.filter(p => p.id !== 'a') }))
    expect(screen.queryByRole('textbox', { name: 'Plan name' })).not.toBeInTheDocument()
  })
})
