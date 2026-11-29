import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceMenu } from './WorkspaceMenu'
import { useGameDataStore } from '../store/gameDataStore'
import { usePlansStore } from '../store/plansStore'
import { useBlockStore, makeEmptyBlock } from '../store/blockStore'
import * as persistence from '../store/persistence'
import { createPlanFor } from '../store/persistence'
import { PLAN_LIST_KEY } from '../store/sourceId'
import { makeMenuGameData } from '../test/menuGameData'

const loaded = () => useGameDataStore.setState({
  status: { type: 'loaded', gameData: makeMenuGameData(), sourceId: 'nullius' },
})

const resetPlans = () => usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })

beforeEach(() => {
  localStorage.clear()
  resetPlans()
  const block = makeEmptyBlock('Factory')
  useBlockStore.setState({ blocks: [block], activeBlockId: block.id, horizonTechnologyIds: [], defaultMachineOverrides: {}, history: {} })
  useGameDataStore.setState({ status: { type: 'empty' } })
})

afterEach(() => { resetPlans(); vi.restoreAllMocks() })

/** Nullius is loaded and its "Plan 1" is open. */
function activate() {
  loaded()
  void createPlanFor('nullius')
}

const trigger = () => screen.getByRole('button', { name: /^(Plan: |All plans)/ })
const openMenu = () => userEvent.click(trigger())
const planNames = () => usePlansStore.getState().plans.map(p => p.name)

describe('Plans section of the workspace menu', () => {
  it('has no Plans section before a plan exists, but New plan is offered nowhere either', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.queryByRole('group', { name: 'Plans' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'New plan' })).not.toBeInTheDocument()
  })

  it('keeps the trigger enabled and disables the other tiles while the plan opens, New stays enabled', async () => {
    activate()
    usePlansStore.setState({ opening: { type: 'loading', planId: usePlansStore.getState().plans[0].id, dataSet: 'nullius' } })
    render(<WorkspaceMenu />)
    const loadingTrigger = screen.getByRole('button', { name: 'Plan: Plan 1, loading' })
    expect(loadingTrigger).toBeEnabled()
    await userEvent.click(loadingTrigger)
    for (const name of ['Rename plan', 'Duplicate plan', 'Delete plan']) {
      expect(screen.getByRole('menuitem', { name }), name).toBeDisabled()
    }
    expect(screen.getByRole('menuitem', { name: 'New plan' })).toBeEnabled()
    expect(screen.getByRole('menuitemradio', { name: 'Plan 1' })).toBeEnabled()
  })

  it('names its trigger after the active plan', () => {
    activate()
    render(<WorkspaceMenu />)
    expect(screen.getByRole('button', { name: 'Plan: Plan 1' })).toBeEnabled()
  })

  it('lists the plans, then the plan actions', async () => {
    activate()
    render(<WorkspaceMenu />)
    await openMenu()
    const names = Array.from(screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')).map(el => el.getAttribute('aria-label') ?? el.textContent?.replace('✓', '').trim())
    expect(names.slice(0, 6)).toEqual(['Plan 1', 'All plans', 'New plan', 'Rename plan', 'Duplicate plan', 'Delete plan'])
    expect(screen.getByRole('menuitemradio', { name: 'Plan 1' })).toHaveAttribute('aria-checked', 'true')
  })

  it('opens another plan when a radio item is picked', async () => {
    activate()
    render(<WorkspaceMenu />)
    await persistence.createPlanFor('nullius')
    await openMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Plan 1' }))
    expect(screen.getByRole('button', { name: 'Plan: Plan 1' })).toBeInTheDocument()
  })

  it('calls openPlan for the clicked plan, and shows the message of a refused one', async () => {
    activate()
    vi.spyOn(persistence, 'openPlan').mockResolvedValue({ type: 'error', message: 'A plan is opening; try again in a moment.' })
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Plan 1' }))
    expect(persistence.openPlan).toHaveBeenCalledWith(usePlansStore.getState().plans[0].id)
    expect(await screen.findByText('A plan is opening; try again in a moment.')).toBeInTheDocument()
  })

  it('checks the plan being opened, and keeps New enabled while the others are disabled', async () => {
    activate()
    await createPlanFor('nullius')
    const [first, second] = usePlansStore.getState().plans
    usePlansStore.setState({ opening: { type: 'loading', planId: first.id, dataSet: 'nullius' } })
    render(<WorkspaceMenu />)
    expect(screen.getByRole('button', { name: 'Plan: Plan 1, loading' })).toBeInTheDocument()
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: first.name })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menuitemradio', { name: second.name })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('menuitem', { name: 'New plan' })).toBeEnabled()
    for (const name of ['Rename plan', 'Duplicate plan', 'Delete plan']) expect(screen.getByRole('menuitem', { name })).toBeDisabled()
  })

  describe('with plans of another data set stored', () => {
    const seablock = (id: string, name: string) => ({ id, name, dataSet: 'kompetenz-seablock', updatedAt: '2026-01-01T00:00:00.000Z' })
    beforeEach(() => {
      localStorage.setItem(PLAN_LIST_KEY, JSON.stringify({ lastPlanId: null, plans: [seablock('s1', 'Sea one'), seablock('s2', 'Sea two')] }))
      usePlansStore.setState({ plans: [seablock('s1', 'Sea one'), seablock('s2', 'Sea two')] })
    })

    it('lists them all, each with its game as the description', async () => {
      activate()
      render(<WorkspaceMenu />)
      await openMenu()
      const radios = within(screen.getByRole('group', { name: 'Plans' })).getAllByRole('menuitemradio')
      expect(radios.map(el => el.getAttribute('aria-label'))).toEqual(['Sea one', 'Sea two', 'Plan 3'])
      expect(radios.map(el => el.getAttribute('aria-describedby') && document.getElementById(el.getAttribute('aria-describedby')!)?.textContent)).toEqual(['Seablock', 'Seablock', 'Nullius'])
      expect(radios[2]).toHaveAttribute('aria-checked', 'true')
    })

    it('mentions the plan library only when the open plan is the only plan', async () => {
      activate()
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitem', { name: 'Delete plan' }))
      expect(screen.queryByText(/plan library/)).not.toBeInTheDocument()
    })
  })

  it('opens the New plan dialog instead of creating a plan', async () => {
    activate()
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'New plan' }))
    expect(screen.getByRole('heading', { name: 'New plan' })).toBeInTheDocument()
    expect(planNames()).toEqual(['Plan 1'])
  })

  describe('rename', () => {
    async function openRename() {
      activate()
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitem', { name: 'Rename plan' }))
      return screen.getByRole('textbox', { name: 'Plan name' })
    }

    it('submits with Enter', async () => {
      const input = await openRename()
      await userEvent.clear(input)
      await userEvent.type(input, 'Late game{Enter}')
      expect(planNames()).toEqual(['Late game'])
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('cancels with Escape', async () => {
      const input = await openRename()
      await userEvent.type(input, 'x{Escape}')
      expect(planNames()).toEqual(['Plan 1'])
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('disables Rename for a blank name', async () => {
      const input = await openRename()
      await userEvent.clear(input)
      expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled()
    })
  })

  describe('delete', () => {
    it('asks first, and Cancel keeps the plan', async () => {
      activate()
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitem', { name: 'Delete plan' }))
      expect(screen.getByRole('heading', { name: 'Delete plan "Plan 1"?' })).toBeInTheDocument()
      expect(screen.getByText(/Its 1 block will be lost\./)).toBeInTheDocument()
      expect(screen.getByText(/You will be back at the plan library\./)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(planNames()).toEqual(['Plan 1'])
    })

    it('deletes after confirmation', async () => {
      activate()
      await createPlanFor('nullius')
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitem', { name: 'Delete plan' }))
      await userEvent.click(screen.getByRole('button', { name: 'Delete plan' }))
      expect(planNames()).toEqual(['Plan 1'])
    })
  })

  it('shows the message when an action is refused', async () => {
    activate()
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rename plan' }))
    const input = screen.getByRole('textbox', { name: 'Plan name' })
    await userEvent.clear(input)
    await userEvent.type(input, 'New name')
    // Another plan starts opening under the open dialog.
    usePlansStore.setState({ opening: { type: 'loading', planId: usePlansStore.getState().plans[0].id, dataSet: 'nullius' } })
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    expect(screen.getByText('A plan is opening; try again in a moment.')).toBeInTheDocument()
    expect(planNames()).toEqual(['Plan 1'])
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('A plan is opening; try again in a moment.')).not.toBeInTheDocument()
  })

  it('closes a delete dialog whose plan is gone instead of following another plan', async () => {
    activate()
    await createPlanFor('nullius')
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete plan' }))
    expect(screen.getByRole('heading', { name: 'Delete plan "Plan 2"?' })).toBeInTheDocument()
    // Another tab deleted it.
    act(() => usePlansStore.setState({ plans: usePlansStore.getState().plans.filter(p => p.name !== 'Plan 2') }))
    expect(screen.queryByRole('heading', { name: /^Delete plan/ })).not.toBeInTheDocument()
  })

  describe('in the plan library', () => {
    function enterLibrary() {
      activate()
      persistence.openLibrary()
    }

    it('lists the plans with none checked, and offers no All plans item or plan tiles', async () => {
      enterLibrary()
      render(<WorkspaceMenu />)
      await openMenu()
      const radios = within(screen.getByRole('group', { name: 'Plans' })).getAllByRole('menuitemradio')
      expect(radios).toHaveLength(1)
      expect(radios[0]).toHaveAttribute('aria-checked', 'false')
      for (const name of ['All plans', 'New plan', 'Rename plan', 'Duplicate plan', 'Delete plan']) {
        expect(screen.queryByRole('menuitem', { name }), name).not.toBeInTheDocument()
      }
    })

    it('opens a plan from the radio group', async () => {
      enterLibrary()
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitemradio', { name: 'Plan 1' }))
      expect(usePlansStore.getState().activePlanId).not.toBeNull()
    })
  })

  it('goes to the library from the All plans item', async () => {
    activate()
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'All plans' }))
    expect(usePlansStore.getState().activePlanId).toBeNull()
    expect(screen.getByRole('button', { name: 'All plans' })).toBeInTheDocument()
  })
})
