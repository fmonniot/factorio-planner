import { useState } from 'react'
import { RowActionsMenu } from '../RowActionsMenu'
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act, cleanup } from '@testing-library/react'
import { SidePanel } from './SidePanel'
import { useBlockStore, makeEmptyBlock } from '../../../store/blockStore'
import { useUiStore } from '../../../store/uiStore'
import { useSolverStore } from '../../../store/solverStore'
import { useGameDataStore } from '../../../store/gameDataStore'
import { expectTip, tipOf } from '../../../test/byTip'
import { SEPARATE_AREA_ACTION_TIP, SEPARATE_AREA_NOTE } from '../areaHelp'
import type { Block, GameData, GameRecipeNode, SolverResult, SubPlan } from '../../../data/types'

/** Fresh each call: iron plate (from ore) and plastic, one furnace. */
function makeGameData(): GameData {
  const item = (id: string, name: string) => ({ id, name, type: 'item' as const, iconPath: '', hidden: false })
  const recipe = (id: string, name: string, ingredient: string | undefined, product: string) => ({
    id, name, category: 'smelting', craftingTime: 1,
    ingredients: ingredient ? [{ itemId: ingredient, type: 'item' as const, amount: 1 }] : [],
    products: [{ itemId: product, type: 'item' as const, amount: 1 }],
    madeIn: [], allowProductivity: false, hidden: false, mainProduct: product,
  })
  return {
    factorioVersion: '2.0.0', modSet: {},
    items: { ore: item('ore', 'Iron Ore'), plate: item('plate', 'Iron Plate'), gear: item('gear', 'Gear') },
    recipes: {
      'r-plate': recipe('r-plate', 'Iron Plate', 'ore', 'plate'),
      'r-gear': recipe('r-gear', 'Gear', 'plate', 'gear'),
      'r-split': {
        ...recipe('r-split', 'Splitter', 'ore', 'gear'),
        products: [{ itemId: 'gear', type: 'item' as const, amount: 1 }, { itemId: 'plate', type: 'item' as const, amount: 1 }],
      },
    },
    machines: {
      furnace: {
        id: 'furnace', name: 'Furnace', type: 'furnace', craftingSpeed: 1, energyUsageKw: 90, energyType: 'electric', drainKw: 0,
        moduleSlots: 2, allowedEffects: ['speed'], craftingCategories: ['smelting'], iconPath: '', hidden: false,
      },
    },
    modules: {}, beacons: {}, defaultMachines: { smelting: 'furnace' }, itemGroups: {}, itemSubgroups: {}, technologies: {}, startingRecipes: [],
  } as unknown as GameData
}

const row = (id: string, recipeId: string): GameRecipeNode =>
  ({ kind: 'game-recipe', id, recipeId, modules: [], byproductPolicy: {} })

const sub = (id: string, name: string, nodes: SubPlan['nodes'], extra: Partial<SubPlan> = {}): SubPlan =>
  ({ id, name, nodes, subPlans: [], createdAt: '', updatedAt: '', ...extra }) as SubPlan

const solvedRow = (id: string, machines: number, powerKw: number, inputs: Record<string, number> = {}) => ({
  recipeNodeId: id, inputRates: inputs, outputRates: {}, throughput: 1, machineCountExact: machines, machineCountCeil: machines, powerKw, beaconPowerKw: 0,
})

let block: Block
const gd = makeGameData()

function setPlan(rootNodes: SubPlan['nodes'], subPlans: SubPlan[] = []) {
  const b = makeEmptyBlock('Test')
  block = { ...b, rootPlan: { ...b.rootPlan, nodes: rootNodes, subPlans } }
  useBlockStore.setState({ blocks: [block], activeBlockId: block.id, history: {}, horizonTechnologyIds: [] })
}

function renderPanel(result?: SolverResult, over: Partial<{ blockId: string | undefined }> = {}) {
  return render(<SidePanel blockId={'blockId' in over ? over.blockId : block.id} rootPlan={block.rootPlan} result={result} gameData={gd} />)
}

const select = (nodeId: string, blockId = block.id) => useUiStore.setState({ selectedRow: { blockId, nodeId } })
const selected = () => useUiStore.getState().selectedRow

beforeEach(() => {
  useGameDataStore.setState({ status: { type: 'loaded', gameData: gd, sourceId: 'test' } })
  useUiStore.setState({ selectedRow: null, panelHighlight: null, ingredientSlotRequest: null, comesFromPopover: null, rateUnit: 'min' })
  useSolverStore.setState({ lastResults: {}, flows: [] })
})

describe('SidePanel — selection', () => {
  it('renders nothing while no row is selected', () => {
    setPlan([row('n1', 'r-plate')])
    const { container } = renderPanel()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the sections of a recipe row, in order, without the empty Effects table', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderPanel()
    const panel = screen.getByTestId('side-panel')
    expect(within(panel).getByTestId('panel-title')).toHaveTextContent('Iron Plate')
    expect(within(panel).getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual([
      'Rate', 'Machine', 'Beacons', 'Where inputs come from', 'Where outputs go',
    ])
  })

  it('says in the subtitle whether the row absorbs a byproduct or feeds a row that does', () => {
    setPlan([{ ...row('n1', 'r-plate'), byproductConsumer: true }, row('n2', 'r-gear'), row('n3', 'r-gear')])
    const result: SolverResult = {
      nodes: [solvedRow('n1', 1, 90), { ...solvedRow('n2', 1, 90), feedsAbsorber: true as const }, solvedRow('n3', 1, 90)],
      unsatisfied: [], warnings: [],
    }
    const subtitle = () => within(screen.getByTestId('side-panel'))
    select('n1')
    const { unmount } = renderPanel(result)
    expect(subtitle().getByText('Absorbs byproduct'), 'absorber').toBeInTheDocument()
    unmount()
    select('n2')
    const second = renderPanel(result)
    expect(subtitle().getByText('Feeds an absorbing row'), 'feeder').toBeInTheDocument()
    second.unmount()
    select('n3')
    renderPanel(result)
    expect(within(screen.getByTestId('side-panel')).queryByText('Feeds an absorbing row'), 'ordinary row').toBeNull()
  })

  it('brings Effects on this row back once a module is set', () => {
    setPlan([{ ...row('n1', 'r-plate'), modules: [{ moduleId: 'speed-1', count: 1 }] }])
    select('n1')
    renderPanel()
    expect(within(screen.getByTestId('side-panel')).getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual([
      'Rate', 'Machine', 'Beacons', 'Effects on this row', 'Where inputs come from', 'Where outputs go',
    ])
  })

  it('brings Effects on this row back once a beacon configuration is set', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    const { rerender } = renderPanel()
    expect(screen.queryByTestId('panel-effects')).not.toBeInTheDocument()
    act(() => {
      useBlockStore.getState().updateNodeBeacons('n1', [{ modules: [], beaconCount: 4, modulesPerBeacon: 2, distributionEfficiency: 1.5 }])
    })
    const b = useBlockStore.getState().blocks[0]
    rerender(<SidePanel blockId={b.id} rootPlan={b.rootPlan} result={undefined} gameData={gd} />)
    expect(screen.getByTestId('panel-effects')).toBeInTheDocument()
  })

  it('clears the selection with the close button', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    const { rerender } = renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }))
    expect(selected()).toBeNull()
    rerender(<SidePanel blockId={block.id} rootPlan={block.rootPlan} result={undefined} gameData={gd} />)
    expect(screen.queryByTestId('side-panel')).not.toBeInTheDocument()
  })

  it('ignores and clears a selection of a node that no longer exists', () => {
    setPlan([row('n1', 'r-plate')])
    select('gone')
    renderPanel()
    expect(screen.queryByTestId('side-panel')).not.toBeInTheDocument()
    expect(selected()).toBeNull()
  })

  it('ignores and clears a selection that belongs to another block', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1', 'other-block')
    renderPanel()
    expect(screen.queryByTestId('side-panel')).not.toBeInTheDocument()
    expect(selected()).toBeNull()
  })

  it('keeps the selection while the plan or block is momentarily undefined', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    const { rerender } = renderPanel()
    rerender(<SidePanel blockId={undefined} rootPlan={undefined} result={undefined} gameData={gd} />)
    expect(selected()).toEqual({ blockId: block.id, nodeId: 'n1' })
    rerender(<SidePanel blockId={block.id} rootPlan={block.rootPlan} result={undefined} gameData={gd} />)
    expect(screen.getByTestId('side-panel')).toBeInTheDocument()
  })

  it('swaps to another row when the selection changes', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n1')
    const { rerender } = renderPanel()
    expect(screen.getByTestId('panel-title')).toHaveTextContent('Iron Plate')
    select('n2')
    rerender(<SidePanel blockId={block.id} rootPlan={block.rootPlan} result={undefined} gameData={gd} />)
    expect(screen.getByTestId('panel-title')).toHaveTextContent('Gear')
  })
})

describe('SidePanel — section highlight', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('highlights the requested section for a moment, then clears it', () => {
    setPlan([row('n1', 'r-plate')])
    useUiStore.getState().selectRowSection(block.id, 'n1', 'machine')
    renderPanel()
    expect(screen.getByTestId('panel-machine')).toHaveAttribute('data-highlighted', 'true')
    expect(screen.getByTestId('panel-beacons')).not.toHaveAttribute('data-highlighted')
    act(() => { vi.advanceTimersByTime(3000) })
    expect(screen.getByTestId('panel-machine')).not.toHaveAttribute('data-highlighted')
    expect(useUiStore.getState().panelHighlight).toBeNull()
  })

  it('does not highlight a section for a different row than the one that asked', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    useUiStore.getState().selectRowSection(block.id, 'n1', 'machine')
    useUiStore.getState().selectRow(block.id, 'n2')
    renderPanel()
    expect(screen.getByTestId('panel-machine')).not.toHaveAttribute('data-highlighted')
    // Even if a stale highlight of the first row were still stored.
    useUiStore.setState({ panelHighlight: { seq: 99, blockId: block.id, nodeId: 'n1', section: 'machine' } })
    expect(screen.getByTestId('panel-machine')).not.toHaveAttribute('data-highlighted')
  })

  it('highlights the Beacons section', () => {
    setPlan([row('n1', 'r-plate')])
    useUiStore.getState().selectRowSection(block.id, 'n1', 'beacons')
    renderPanel()
    expect(screen.getByTestId('panel-beacons')).toHaveAttribute('data-highlighted', 'true')
  })
})

describe('SidePanel — sub-factories', () => {
  const nested = () => {
    const inner = sub('sp-inner', 'Inner', [row('n3', 'r-gear')])
    const outer = sub('sp-outer', 'Plates', [row('n1', 'r-plate'), row('n2', 'r-plate'), { kind: 'subplan', id: 'h-inner', subPlanId: 'sp-inner' }], { subPlans: [inner] })
    setPlan([{ kind: 'subplan', id: 'h-outer', subPlanId: 'sp-outer' }], [outer])
  }
  const result = (): SolverResult => ({
    nodes: [solvedRow('n1', 2, 180), solvedRow('n2', 1, 90), solvedRow('n3', 3, 270)],
    unsatisfied: [], warnings: [],
  })

  it('shows an organising sub-factory read only: level, totals and the rows inside it', () => {
    nested()
    select('h-outer')
    renderPanel(result())
    expect(screen.getByTestId('panel-title')).toHaveTextContent('Plates')
    expect(screen.getByText('Sub-factory · level 1 of 4')).toBeInTheDocument()
    expect(screen.getByTestId('group-recipes')).toHaveTextContent('3')
    expect(screen.getByTestId('group-machines')).toHaveTextContent('6')
    expect(screen.getByTestId('group-power-total')).toHaveTextContent('540.0 kW')
    expect(screen.getAllByTestId('group-child')).toHaveLength(3)
    expect(screen.queryByTestId('panel-area-receives')).not.toBeInTheDocument()
    expect(screen.queryByText(/only organises rows/), 'the button says it').toBeNull()
    expect(screen.queryByText(/solved on its own/)).toBeNull()
    expect(screen.getByTestId('panel-subtitle')).toHaveTextContent('Sub-factory · level 1 of 4')
    expect(tipOf(screen.getByTestId('panel-subtitle')), 'a plain sub-factory has no tooltip').toBe('')
  })

  it('offers Make it a separate area on a plain sub-factory, and the click turns it into an area with focus on its label', () => {
    nested()
    select('h-outer')
    const { rerender } = renderPanel(result())
    const button = screen.getByRole('button', { name: 'Make it a separate area' })
    expect(button).toHaveAttribute('data-testid', 'group-make-area')
    expectTip(button, SEPARATE_AREA_ACTION_TIP)
    fireEvent.click(button)
    expect(useBlockStore.getState().blocks[0].rootPlan.subPlans[0].area).toBe(true)
    const b = useBlockStore.getState().blocks[0]
    rerender(<SidePanel blockId={b.id} rootPlan={b.rootPlan} result={result()} gameData={gd} />)
    expect(screen.getByTestId('panel-subtitle')).toHaveTextContent('Separate area · level 1 of 4')
    expect(screen.getByTestId('panel-area-receives')).toBeInTheDocument()
    expect(screen.queryByTestId('group-make-area')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('separate-area-label'))
    // Undo puts the plain sub-factory and its button back.
    act(() => useBlockStore.getState().undo())
    const u = useBlockStore.getState().blocks[0]
    rerender(<SidePanel blockId={u.id} rootPlan={u.rootPlan} result={result()} gameData={gd} />)
    expect(screen.getByTestId('group-make-area')).toBeInTheDocument()
    expect(screen.queryByTestId('separate-area-label')).toBeNull()
  })

  it('explains a separate area in the tooltip of its label and prints no closing paragraph', () => {
    const area = sub('sp-area', 'Oil', [row('n1', 'r-plate')], { area: true })
    setPlan([{ kind: 'subplan', id: 'h-area', subPlanId: 'sp-area' }], [area])
    select('h-area')
    renderPanel()
    expectTip(screen.getByTestId('separate-area-label'), SEPARATE_AREA_NOTE)
    expect(screen.queryByText(/solved on its own/)).toBeNull()
    expect(screen.queryByTestId('group-make-area')).toBeNull()
  })

  it('titles a section with a tooltip when it has one', () => {
    setPlan([{ ...row('n1', 'r-plate'), modules: [{ moduleId: 'speed-1', count: 1 }] }])
    select('n1')
    renderPanel()
    expect(within(screen.getByTestId('panel-effects')).getByRole('heading', { level: 3 })).toHaveTextContent('Effects on this row')
    expect(screen.getByTestId('panel-effects')).toHaveAccessibleName('Effects on this row')
  })

  it('selects a row or group below it from its button', () => {
    nested()
    select('h-outer')
    renderPanel(result())
    fireEvent.click(screen.getAllByTestId('group-child')[2])
    expect(selected()).toEqual({ blockId: block.id, nodeId: 'h-inner' })
  })

  it('shows a nested group at its level', () => {
    nested()
    select('h-inner')
    renderPanel(result())
    expect(screen.getByText('Sub-factory · level 2 of 4')).toBeInTheDocument()
  })

  it('shows a separate area with its subtitle and what it receives and sends', () => {
    const area = sub('sp-area', 'Oil', [row('n1', 'r-plate')], { area: true })
    setPlan([{ kind: 'subplan', id: 'h-area', subPlanId: 'sp-area' }, row('n2', 'r-gear')], [area])
    select('h-area')
    const res: SolverResult = {
      nodes: [solvedRow('n1', 1, 90), solvedRow('n2', 1, 90)], unsatisfied: [], warnings: [],
      areas: [
        { areaId: block.rootPlan.id, receives: [], sends: [] },
        { areaId: 'sp-area', receives: [{ itemId: 'ore', rate: 60, boundary: true }], sends: [{ itemId: 'plate', rate: 30, boundary: false }] },
      ],
      areaRoutes: [
        { itemId: 'ore', to: 'sp-area', rate: 60 },
        { itemId: 'plate', from: 'sp-area', to: block.rootPlan.id, rate: 30 },
      ],
    }
    renderPanel(res)
    expect(screen.getByTestId('panel-subtitle')).toHaveTextContent('Separate area · level 1 of 4')
    const receives = screen.getByTestId('area-receives')
    expect(receives).toHaveTextContent('Iron Ore')
    expect(receives).toHaveTextContent('from outside the block')
    const sends = screen.getByTestId('area-sends')
    expect(sends).toHaveTextContent('Iron Plate')
    expect(sends).toHaveTextContent('to the rest of the block')
  })

  it('shows at most six entries of Receives and Sends and expands them on "Show all N"', () => {
    const area = sub('sp-area', 'Oil', [row('n1', 'r-plate')], { area: true })
    setPlan([{ kind: 'subplan', id: 'h-area', subPlanId: 'sp-area' }], [area])
    select('h-area')
    const ids = Array.from({ length: 9 }, (_, i) => `item-${i}`)
    const res: SolverResult = {
      nodes: [solvedRow('n1', 1, 90)], unsatisfied: [], warnings: [],
      areas: [
        { areaId: block.rootPlan.id, receives: [], sends: [] },
        { areaId: 'sp-area', receives: ids.map(itemId => ({ itemId, rate: 60, boundary: true })), sends: ids.slice(0, 6).map(itemId => ({ itemId, rate: 30, boundary: true })) },
      ],
      areaRoutes: [],
    }
    renderPanel(res)
    const receives = screen.getByTestId('area-receives')
    expect(within(receives).getAllByRole('listitem')).toHaveLength(6)
    // Exactly six entries need no button.
    expect(within(screen.getByTestId('area-sends')).getAllByRole('listitem')).toHaveLength(6)
    expect(screen.queryByTestId('area-sends-toggle')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show all 9' }))
    expect(within(receives).getAllByRole('listitem')).toHaveLength(9)
    expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(within(receives).getAllByRole('listitem')).toHaveLength(6)
  })

  it('says so when an area has nothing to send or receive', () => {
    const area = sub('sp-area', 'Oil', [row('n1', 'r-plate')], { area: true })
    setPlan([{ kind: 'subplan', id: 'h-area', subPlanId: 'sp-area' }], [area])
    select('h-area')
    renderPanel({ nodes: [], unsatisfied: [], warnings: [], areas: [{ areaId: 'sp-area', receives: [], sends: [] }], areaRoutes: [] })
    expect(screen.getByTestId('area-receives-empty')).toBeInTheDocument()
    expect(screen.getByTestId('area-sends-empty')).toBeInTheDocument()
  })
})

describe('SidePanel — where inputs come from', () => {
  const result = (): SolverResult => ({
    nodes: [{ ...solvedRow('n2', 1, 90, { plate: 120 }), outputRates: { gear: 120 } }, { ...solvedRow('n1', 2, 180, { ore: 120 }), outputRates: { plate: 120 } }],
    unsatisfied: [], warnings: [],
  })
  beforeEach(() => {
    // The lines read the game data from the store, as the app does.
    useGameDataStore.setState({ status: { type: 'loaded', gameData: gd, sourceId: 'test' } })
  })
  /** The lines read the block's latest solve from the solver store, as the app does. */
  const renderWithSolve = (r: SolverResult = result()) => {
    useSolverStore.setState({ lastResults: { [block.id]: r } })
    renderPanel(r)
  }
  const entry = (itemId: string) => screen.getAllByTestId('sourcing-entry').find(e => e.getAttribute('data-item-id') === itemId)!
  const lines = (itemId: string) => within(entry(itemId)).queryAllByTestId('input-line')
  const lineOf = (itemId: string, kind: string) => lines(itemId).find(l => l.getAttribute('data-kind') === kind)!
  const kindsOf = (itemId: string) => lines(itemId).map(l => l.getAttribute('data-kind'))
  const icons = (itemId: string) => within(entry(itemId)).queryAllByTestId('input-rule-icon')
  const setRules = (sourceRules: Block['sourceRules']) => useBlockStore.setState(s => ({ blocks: s.blocks.map(b => ({ ...b, sourceRules })) }))
  const rateOf = (line: HTMLElement) => within(line).getByTestId('input-line-rate')

  it('lists an entry per ingredient with the rate and a line per source, and no sentence or control that sets a rule', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n2')
    renderWithSolve()
    const e = entry('plate')
    expect(e).toHaveTextContent('Iron Plate')
    expect(e).toHaveTextContent('120/m')
    expect(within(e).getByTestId('input-lines')).toHaveAttribute('data-arrow', 'foot')
    expect(kindsOf('plate')).toEqual(['make-here'])
    const line = lineOf('plate', 'make-here')
    expect(within(line).getByTestId('input-line-label')).toHaveTextContent('Iron Plate')
    expect(line).toHaveTextContent('2 × Furnace')
    expect(rateOf(line)).toHaveTextContent(/^120$/)
    expect(line).toHaveAttribute('data-tip', 'Make more here: Iron Plate\n2 × Furnace, 120/m')
    expect(line).toHaveAttribute('data-target', 'row')
    const section = screen.getByTestId('panel-sourcing')
    expect(within(section).queryByRole('radio')).not.toBeInTheDocument()
    expect(within(section).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(section).queryByRole('switch')).not.toBeInTheDocument()
    expect(section).not.toHaveTextContent(/forbid imports|every row that uses the item/i)
  })

  it('shows a rule that is not the default as an icon, and the line it makes', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    setRules({ plate: { makeHere: 'off' } })
    select('n2')
    renderWithSolve()
    const [icon] = icons('plate')
    expect(icon).toHaveAttribute('data-rule', 'byproducts-first')
    expect(icon).toHaveAccessibleName("Don't make more here")
    expect(icon).toHaveAttribute('data-tip', "Don't make more here")
    expect(kindsOf('plate')).toContain('made-here')
    expect(kindsOf('plate')).not.toContain('make-here')
  })

  it('shows no rule icon for the default rule, and none for Leftover off alone', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n2')
    renderWithSolve()
    expect(within(entry('plate')).queryByTestId('input-rule-icons')).not.toBeInTheDocument()
    cleanup()
    setRules({ plate: { leftoverOff: true } })
    renderWithSolve()
    expect(icons('plate')).toHaveLength(0)
  })

  it('shows Receive it first and Import off as two icons, in that order', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    setRules({ plate: { makeHere: 'after-blocks', importOff: true } })
    select('n2')
    renderWithSolve()
    expect(icons('plate').map(i => i.getAttribute('data-rule'))).toEqual(['connections-first', 'import-off'])
  })

  it('Sources… opens the Comes from popover of the item, anchored to the button, and changes nothing itself', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n2')
    renderWithSolve()
    const before = useBlockStore.getState().blocks[0]
    const button = within(entry('plate')).getByTestId('input-sources')
    expect(button).toHaveAccessibleName('Sources of Iron Plate')
    // The button is described by the reading of the lines, not by its tip.
    expectTip(button, 'Sources…', { describe: false })
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    expect(button.querySelector('svg')).not.toBeNull()
    fireEvent.click(button)
    expect(useUiStore.getState().comesFromPopover).toMatchObject({ itemId: 'plate' })
    // The button sits in the panel, so the popover opens beside the panel.
    expect(useUiStore.getState().comesFromPopover?.anchor.avoid).not.toBeNull()
    expect(useUiStore.getState().ingredientSlotRequest).toBeNull()
    expect(useBlockStore.getState().blocks[0]).toBe(before)
  })

  it('reads the lines for screen readers on the button, not on the entry too', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n2')
    renderWithSolve()
    const e = entry('plate')
    const reading = within(e).getByTestId('input-reading')
    expect(reading).toHaveTextContent('Made by more rows here: 120/m.')
    expect(e).not.toHaveAttribute('aria-describedby')
    expect(within(e).getByTestId('input-sources')).toHaveAttribute('aria-describedby', reading.id)
  })

  describe('in a block with areas', () => {
    /** Rows n1 (plate) and n2 (gear) in the area "Line", the plate row of n3 in a second area "Other". */
    function setAreas(rules?: SubPlan['sourceRules']) {
      setPlan([], [
        sub('sp-a', 'Line', [row('n1', 'r-plate'), row('n2', 'r-gear')], { area: true, ...(rules ? { sourceRules: rules } : {}) }),
        sub('sp-b', 'Other', [row('n3', 'r-plate')], { area: true }),
      ])
      select('n2')
      renderWithSolve()
    }

    it("reads the area's own rule: its icons carry the area's name and the reading starts with it", () => {
      setAreas({ plate: { makeHere: 'off' } })
      const [icon] = icons('plate')
      expect(icon).toHaveAccessibleName("Line: Don't make more here")
      expect(icon).toHaveAttribute('data-tip', "Line: Don't make more here")
      expect(within(entry('plate')).getByTestId('input-reading').textContent).toMatch(/^Line: /)
    })

    it("keeps the block's lines and no icons when the area has no rule of its own for the item", () => {
      setAreas({ gear: {} })
      expect(icons('plate')).toHaveLength(0)
      expect(kindsOf('plate')).toEqual(['make-here'])
      expect(within(entry('plate')).getByTestId('input-reading').textContent).not.toMatch(/^Line: /)
    })

    it("Sources… opens the popover on the row's area", () => {
      setAreas()
      fireEvent.click(within(entry('plate')).getByTestId('input-sources'))
      expect(useUiStore.getState().comesFromPopover).toMatchObject({ itemId: 'plate', areaId: 'sp-a' })
    })

    it('passes no area in a block without areas', () => {
      setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
      select('n2')
      renderWithSolve()
      fireEvent.click(within(entry('plate')).getByTestId('input-sources'))
      expect(useUiStore.getState().comesFromPopover).not.toHaveProperty('areaId')
    })
  })

  it('offers Sources… for a product of the block and for an item no row makes', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    useBlockStore.setState(s => ({ blocks: s.blocks.map(b => ({ ...b, products: [{ id: 'p1', itemId: 'plate', extraRate: 10 }] })) }))
    select('n2')
    const { unmount } = render(<SidePanel blockId={block.id} rootPlan={block.rootPlan} result={result()} gameData={gd} />)
    expect(within(entry('plate')).getByTestId('input-sources')).toBeEnabled()
    unmount()
    select('n1')
    renderWithSolve()
    expect(within(entry('ore')).getByTestId('input-sources')).toBeEnabled()
  })

  it('lists what is made here with a count, then what is made more', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear'), row('n3', 'r-split')])
    select('n2')
    renderWithSolve({
      nodes: [
        { ...solvedRow('n2', 1, 90, { plate: 120 }), outputRates: { gear: 120 } },
        { ...solvedRow('n1', 2, 180, { ore: 120 }), outputRates: { plate: 120 } },
        { ...solvedRow('n3', 1, 90, { ore: 50 }), outputRates: { gear: 50, plate: 50 } },
      ],
      unsatisfied: [], warnings: [],
    })
    expect(kindsOf('plate')).toEqual(['made-here', 'make-here'])
    expect(within(lineOf('plate', 'made-here')).getByTestId('input-line-label')).toHaveTextContent('Splitter')
    expect(rateOf(lineOf('plate', 'made-here'))).toHaveTextContent(/^50\.0$/)
    expect(within(lineOf('plate', 'make-here')).getByTestId('input-line-label')).toHaveTextContent('Iron Plate')
    expect(lineOf('plate', 'make-here')).toHaveTextContent('2 × Furnace')
    expect(rateOf(lineOf('plate', 'make-here'))).toHaveTextContent(/^70\.0$/)
    expect(lineOf('plate', 'make-here')).toHaveAttribute('data-target', 'row')
  })

  describe('with a source block', () => {
    /** "Ores" (colour #112233) supplies the ore of the row n1 over a connection; the flow says how much and whether it is limited. */
    function withOres(status: 'ok' | 'limited') {
      setPlan([row('n1', 'r-plate')])
      const ores: Block = { ...makeEmptyBlock('Ores'), id: 'ores', color: '#112233' }
      useBlockStore.setState(s => ({
        blocks: [{ ...s.blocks[0], inputConnections: [{ id: 'c1', fromBlockId: 'ores', itemId: 'ore' }] }, ores],
      }))
      useSolverStore.setState({
        flows: [{ connectionId: 'c1', fromBlockId: 'ores', toBlockId: block.id, itemId: 'ore', available: status === 'limited' ? 100 : 200, capped: false, rate: 100, status, kind: 'take' }] as never,
      })
      select('n1')
      renderWithSolve()
    }

    it('draws a block line with the block colour, its name and its rate', () => {
      withOres('ok')
      const line = lineOf('ore', 'block')
      expect(within(line).getByTestId('input-line-label')).toHaveTextContent('Ores')
      expect(within(line).getByTestId('rail-block-color')).toHaveStyle({ background: '#112233' })
      expect(within(line).queryByTestId('input-limited')).not.toBeInTheDocument()
      expect(line).toHaveAttribute('data-target', 'block')
      expect(line.getAttribute('data-tip')).toMatch(/^Ores: 100\/m \((requested|existing)\)\n/)
    })

    it('marks a limited block line with a ! in the block colour, not amber', () => {
      withOres('limited')
      const line = lineOf('ore', 'block')
      expect(line).toHaveAttribute('data-limited', 'true')
      expect(within(line).getByTestId('input-limited')).toHaveAccessibleName('limited')
      expect(within(line).getByTestId('rail-block-color')).toHaveStyle({ background: '#112233' })
      expect(line.getAttribute('data-tip')!.split('\n')[0]).toContain(', limited')
    })
  })

  it('draws what comes from outside the plan as an import line', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderWithSolve({ ...result(), unsatisfied: [{ itemId: 'ore', rate: 120 }] } as SolverResult)
    expect(kindsOf('ore')).toEqual(['import'])
    const line = lineOf('ore', 'import')
    expect(within(line).getByTestId('input-line-label')).toHaveTextContent('Import')
    expect(line).toHaveAttribute('data-target', 'import')
    expect(rateOf(line)).toHaveTextContent(/^120$/)
    expect(line).toHaveAttribute('data-tip', 'Import: 120/m from outside the plan')
  })

  it('draws what nothing supplies as a missing line when Import is off', () => {
    setPlan([row('n1', 'r-plate')])
    setRules({ ore: { importOff: true } })
    select('n1')
    renderWithSolve({ ...result(), unsatisfied: [{ itemId: 'ore', rate: 120 }] } as SolverResult)
    expect(kindsOf('ore')).toEqual(['missing'])
    const line = lineOf('ore', 'missing')
    expect(within(line).getByTestId('input-line-label')).toHaveTextContent('Missing')
    expect(line).toHaveAttribute('data-target', 'missing')
    expect(line.className).toContain('text-amber-300')
    expect(line).toHaveAttribute('data-tip', 'Missing 120/m\nImport is off and nothing else supplies it.')
    expect(icons('ore').map(i => i.getAttribute('data-rule'))).toEqual(['import-off'])
    expect(icons('ore')[0]).toHaveAccessibleName('Import off')
  })

  it('says nothing is needed, not that nothing supplies it, for an input rate of 0', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n2')
    renderWithSolve({ nodes: [solvedRow('n2', 0, 0, { plate: 0 })], unsatisfied: [], warnings: [] })
    const empty = within(entry('plate')).getByTestId('input-empty')
    expect(empty).toHaveAttribute('data-state', 'idle')
    expect(empty).toHaveTextContent('Nothing needed.')
    expect(within(entry('plate')).getByTestId('input-reading')).toHaveTextContent('Nothing needed.')
  })

  it('says so before a solve, with the button and the icons still there', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    setRules({ plate: { makeHere: 'off' } })
    select('n2')
    renderPanel(undefined)
    const e = entry('plate')
    const empty = within(e).getByTestId('input-empty')
    expect(empty).toHaveAttribute('data-state', 'unsolved')
    expect(empty).toHaveTextContent('Not solved yet.')
    expect(lines('plate')).toHaveLength(0)
    expect(e).not.toHaveTextContent('/m')
    expect(within(e).getByTestId('input-sources')).toBeEnabled()
    expect(icons('plate')).toHaveLength(1)
  })
})

describe('SidePanel — where outputs go', () => {
  const result = (): SolverResult => ({
    nodes: [{ ...solvedRow('n2', 1, 90, { plate: 120 }), outputRates: { gear: 120 } }, { ...solvedRow('n1', 2, 180, { ore: 120 }), outputRates: { plate: 120 } }],
    unsatisfied: [], warnings: [],
  })
  const renderWithSolve = (r: SolverResult = result()) => {
    useSolverStore.setState({ lastResults: { [block.id]: r } })
    renderPanel(r)
  }
  const entries = () => screen.getAllByTestId('output-entry')
  const entry = (itemId: string) => entries().find(e => e.getAttribute('data-item-id') === itemId)!
  const lines = (itemId: string) => within(entry(itemId)).queryAllByTestId('output-line')
  const lineOf = (itemId: string, kind: string) => lines(itemId).find(l => l.getAttribute('data-kind') === kind)!
  const kindsOf = (itemId: string) => lines(itemId).map(l => l.getAttribute('data-kind'))

  it('lists an entry per output with a line per consumer, and no sentence or control', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n1')
    renderWithSolve()
    const e = entry('plate')
    expect(e).toHaveTextContent('Iron Plate')
    expect(within(e).getByTestId('output-rate')).toHaveTextContent('120/m')
    expect(lines('plate')).toHaveLength(1)
    const line = lineOf('plate', 'row')
    expect(within(line).getByTestId('output-line-label')).toHaveTextContent('Gear')
    expect(within(line).getByTestId('output-line-rate')).toHaveTextContent(/^120$/)
    expect(line).toHaveAttribute('data-tip', 'Gear takes 120/m')
    expect(line).toHaveAttribute('data-target', 'row')
    expect(within(e).queryByTestId('output-sentence')).not.toBeInTheDocument()
    expect(within(e).getByTestId('output-lines')).toHaveAttribute('data-arrow', 'head')
    expect(within(screen.getByTestId('panel-outputs')).queryByRole('button')).not.toBeInTheDocument()
  })

  it('has a left over line when no row or block uses the output', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n2')
    renderWithSolve()
    expect(kindsOf('gear')).toEqual(['left'])
    expect(lineOf('gear', 'left')).toHaveAttribute('data-tip', '120/m left over in this block')
  })

  it('lists the item the row is built for first and tags the byproduct', () => {
    setPlan([row('n4', 'r-split')])
    select('n4')
    renderWithSolve({
      nodes: [{ ...solvedRow('n4', 1, 90, { ore: 40 }), outputRates: { plate: 40, gear: 40 } }], unsatisfied: [], warnings: [],
    })
    expect(entries().map(e => e.getAttribute('data-item-id'))).toEqual(['gear', 'plate'])
    expect(entry('plate')).toHaveAttribute('data-byproduct', 'true')
    expect(entry('gear')).not.toHaveAttribute('data-byproduct')
    expect(entry('plate')).toHaveTextContent('Byproduct')
    expect(entry('gear')).toHaveTextContent('Product')
  })

  it('says a discarded output is not counted and lists no line', () => {
    setPlan([{ ...row('n1', 'r-plate'), byproductPolicy: { plate: 'discard' } }, row('n2', 'r-gear')])
    select('n1')
    renderWithSolve()
    const notCounted = within(screen.getByTestId('panel-outputs')).getByTestId('output-not-counted')
    expect(notCounted).toHaveTextContent('not counted')
    expect(notCounted.getAttribute('data-tip')).toMatch(/^Discarded:/)
    expect(lines('plate')).toHaveLength(0)
    expect(within(entry('plate')).queryByTestId('output-empty')).not.toBeInTheDocument()
  })

  it('says an output the row does not make at the moment is not produced', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n1')
    renderWithSolve({ nodes: [{ ...solvedRow('n1', 0, 0, {}), outputRates: { plate: 0 } }], unsatisfied: [], warnings: [] })
    const empty = within(entry('plate')).getByTestId('output-empty')
    expect(empty).toHaveAttribute('data-state', 'notProduced')
    expect(empty).toHaveTextContent('Not produced')
  })

  it('lists a block line for each block that receives the output, in the block colour', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    const other = { ...makeEmptyBlock('Gears'), color: '#112233' }
    useBlockStore.setState(s => ({ blocks: [...s.blocks, other] }))
    useSolverStore.setState({
      flows: [{ connectionId: 'c1', fromBlockId: block.id, toBlockId: other.id, itemId: 'gear', available: 30, capped: false, rate: 30, status: 'ok', kind: 'take' }],
    })
    select('n2')
    renderWithSolve()
    const line = lineOf('gear', 'block')
    expect(within(line).getByTestId('output-line-label')).toHaveTextContent('Gears')
    expect(within(line).getByTestId('output-line-rate')).toHaveTextContent(/^30\.0$/)
    expect(line).toHaveAttribute('data-tip', 'Sent to Gears: 30.0/m')
    expect(within(line).getByTestId('rail-block-color')).toHaveStyle({ background: '#112233' })
  })

  it('marks a row that absorbs the byproduct', () => {
    setPlan([row('n1', 'r-plate'), { ...row('n2', 'r-gear'), byproductConsumer: true }])
    select('n1')
    renderWithSolve()
    const line = lineOf('plate', 'row')
    expect(line).toHaveAttribute('data-absorber', 'true')
    expect(within(line).getByTestId('output-absorber-tag')).toBeInTheDocument()
  })

  it('shows the area of a row that sits in another area only', () => {
    setPlan([], [
      sub('sp-a', 'Line', [row('n1', 'r-plate'), row('n2', 'r-gear')], { area: true }),
      sub('sp-b', 'Other', [row('n3', 'r-gear')], { area: true }),
    ])
    select('n1')
    const r: SolverResult = {
      nodes: [
        { ...solvedRow('n1', 2, 180, { ore: 120 }), outputRates: { plate: 120 } },
        { ...solvedRow('n2', 1, 90, { plate: 60 }), outputRates: { gear: 60 } },
        { ...solvedRow('n3', 1, 90, { plate: 60 }), outputRates: { gear: 60 } },
      ],
      unsatisfied: [], warnings: [],
    }
    renderWithSolve(r)
    const [same, other] = lines('plate')
    expect(same).not.toHaveTextContent('Other')
    expect(other).toHaveTextContent('Other')
    expect(other).toHaveAttribute('data-tip', 'Gear in Other takes 60.0/m')
    expect(same).toHaveAttribute('data-target', 'row')
    expect(other).toHaveAttribute('data-target', 'area')
  })

  it('has no line, no rate and the unsolved state before there is a solve', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderPanel(undefined)
    expect(entry('plate')).toHaveTextContent('Iron Plate')
    expect(entry('plate')).not.toHaveTextContent('/m')
    const empty = within(entry('plate')).getByTestId('output-empty')
    expect(empty).toHaveAttribute('data-state', 'unsolved')
    expect(empty).toHaveTextContent('Not solved yet.')
  })

  it('has a block product line for what a product keeps for its goal', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    block = { ...block, products: [{ id: 'p1', itemId: 'plate', extraRate: 10 }] } as Block
    useBlockStore.setState({ blocks: [block], activeBlockId: block.id })
    select('n1')
    renderWithSolve({
      nodes: [{ ...solvedRow('n1', 2, 180, { ore: 120 }), outputRates: { plate: 120 } }, { ...solvedRow('n2', 1, 90, { plate: 60 }), outputRates: { gear: 60 } }],
      unsatisfied: [], warnings: [],
    })
    expect(kindsOf('plate')).toEqual(['row', 'product'])
    const line = lineOf('plate', 'product')
    expect(within(line).getByTestId('output-line-label')).toHaveTextContent('Block product')
    expect(within(line).getByTestId('output-line-rate')).toHaveTextContent(/^60\.0$/)
    expect(line).toHaveAttribute('data-tip', 'A product of this block: 60.0/m left for its goal')
  })

  it('tags an output other rows also make, with its tooltip', () => {
    setPlan([row('n1', 'r-plate'), row('n3', 'r-plate'), row('n2', 'r-gear')])
    select('n1')
    renderWithSolve({
      nodes: [
        { ...solvedRow('n1', 1, 90, { ore: 60 }), outputRates: { plate: 60 } },
        { ...solvedRow('n3', 1, 90, { ore: 60 }), outputRates: { plate: 60 } },
        { ...solvedRow('n2', 1, 90, { plate: 120 }), outputRates: { gear: 120 } },
      ],
      unsatisfied: [], warnings: [],
    })
    const tag = within(entry('plate')).getByTestId('output-shared-tag')
    expect(tag).toHaveTextContent('block ×2')
    expect(tag).toHaveAttribute('data-count', '2')
    expect(tag.getAttribute('data-tip')).toMatch(/^These are the block's rates:/)
    expect(within(entry('plate')).queryByTestId('output-shared-tag')).toBeInTheDocument()
  })

  it('has no shared tag for an output only this row makes', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n1')
    renderWithSolve()
    expect(within(entry('plate')).queryByTestId('output-shared-tag')).not.toBeInTheDocument()
  })

  it('describes the lines in a hidden reading the entry points to', () => {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select('n1')
    renderWithSolve()
    const id = entry('plate').getAttribute('aria-describedby')!
    const reading = document.getElementById(id)!
    expect(reading).toHaveAttribute('data-testid', 'output-reading')
    expect(reading).toHaveClass('sr-only')
    expect(reading).toHaveTextContent('Gear 120/m.')
  })
})

describe('SidePanel — backdrop', () => {
  function Harness() {
    const [menu, setMenu] = useState(true)
    return (
      <>
        <SidePanel blockId={block.id} rootPlan={block.rootPlan} result={undefined} gameData={gd} />
        {menu && <RowActionsMenu x={10} y={10} actions={[{ label: 'Do it', onSelect: () => {} }]} onClose={() => setMenu(false)} />}
      </>
    )
  }
  const press = (el: Element, detail = 1) => {
    fireEvent.mouseDown(el)
    fireEvent.click(el, { detail })
  }

  it('closes the drawer when nothing else is open', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderPanel()
    press(screen.getByTestId('side-panel-backdrop'))
    expect(selected()).toBeNull()
  })

  it('only closes a row menu (which dismisses itself on mousedown) opened over the drawer, then closes the drawer on the next press', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    render(<Harness />)
    const backdrop = screen.getByTestId('side-panel-backdrop')
    press(backdrop)
    expect(screen.queryByText('Do it')).toBeNull()
    expect(selected()).not.toBeNull()
    press(backdrop)
    expect(selected()).toBeNull()
  })

  it('a keyboard click on the backdrop closes the drawer even after a swallowed press', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    render(<Harness />)
    const backdrop = screen.getByTestId('side-panel-backdrop')
    fireEvent.mouseDown(backdrop) // a press that never completes as a click on the backdrop (a drag ending elsewhere)
    fireEvent.click(backdrop, { detail: 0 })
    expect(selected()).toBeNull()
  })
})

describe('SidePanel — drawer focus', () => {
  const realMatchMedia = window.matchMedia
  function mockDrawer(matches: boolean) {
    window.matchMedia = ((query: string) => ({
      matches, media: query, addEventListener: () => {}, removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  }
  afterEach(() => { window.matchMedia = realMatchMedia })

  it('is a modal dialog that holds focus while it is a drawer', () => {
    mockDrawer(true)
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderPanel()
    const panel = screen.getByRole('dialog', { name: 'Row details' })
    expect(panel).toHaveAttribute('aria-modal', 'true')
    expect(panel).toHaveFocus()
  })

  it('is a plain region, not modal and not focused, when docked', () => {
    mockDrawer(false)
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderPanel()
    const panel = screen.getByTestId('side-panel')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(panel).not.toHaveAttribute('aria-modal')
    expect(panel).not.toHaveAttribute('tabindex')
    expect(panel).not.toHaveFocus()
  })

  it('returns focus to the element that had it when the drawer closes', () => {
    mockDrawer(true)
    setPlan([row('n1', 'r-plate')])
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    select('n1')
    renderPanel()
    expect(screen.getByTestId('side-panel')).toHaveFocus()
    act(() => useUiStore.getState().clearSelectedRow())
    expect(opener).toHaveFocus()
    opener.remove()
  })
})

describe('SidePanel — Research needed', () => {
  function withTechs() {
    const data = makeGameData()
    data.items['pack'] = { id: 'pack', name: 'Red Pack', type: 'item', iconPath: '', hidden: false } as GameData['items'][string]
    data.technologies = {
      smelting: {
        id: 'smelting', name: 'Smelting', prerequisites: [], unlockedRecipes: ['r-plate'], iconPath: '',
        cost: { ingredients: [{ itemId: 'pack', amount: 1 }], count: 10, time: 5 },
      },
    } as unknown as GameData['technologies']
    data.startingRecipes = ['r-gear']
    return data
  }
  function open(data: GameData, nodeId: string) {
    setPlan([row('n1', 'r-plate'), row('n2', 'r-gear')])
    select(nodeId)
    render(<SidePanel blockId={block.id} rootPlan={block.rootPlan} result={undefined} gameData={data} />)
    return screen.getByTestId('panel-research')
  }

  it('lists the unlocking technology with its pack types and no counts or time', () => {
    const section = open(withTechs(), 'n1')
    const rows = within(section).getAllByTestId('research-tech')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Smelting')
    expect(within(rows[0]).getByLabelText('Red Pack ×1')).toBeInTheDocument()
    expect(rows[0].textContent).not.toContain('×10')
    expect(rows[0].textContent).not.toContain('5s')
  })

  it('reads "Available from the start" for a starting recipe', () => {
    expect(open(withTechs(), 'n2')).toHaveTextContent('Available from the start')
  })

  it('says so when no technology unlocks the recipe, and shows a trigger for a trigger technology', () => {
    const data = withTechs()
    data.technologies.smelting.unlockedRecipes = []
    expect(open(data, 'n1')).toHaveTextContent('No technology unlocks this recipe')
  })

  it('shows the trigger of a research-trigger technology', () => {
    const data = withTechs()
    data.technologies.smelting.cost = null
    data.technologies.smelting.trigger = { type: 'craft-item', item: 'plate', count: 10 } as never
    const rows = within(open(data, 'n1')).getAllByTestId('research-tech')
    expect(rows[0]).toHaveTextContent('Smelting')
    expect(within(rows[0]).getByTestId('tech-cost')).toBeInTheDocument()
  })

  it('is absent without technology data', () => {
    setPlan([row('n1', 'r-plate')])
    select('n1')
    renderPanel()
    expect(screen.queryByTestId('panel-research')).toBeNull()
  })
})
