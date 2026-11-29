import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import { RecipeRow } from './RecipeRow'
import { primaryItemPerRun, pinSeedRate } from './pinRate'
import { countSubPlanContents } from './subPlanContents'
import { RecipeDndProvider } from './RecipeDnd'
import { groupRowTint } from './treeGuides'
import { useBlockStore, makeEmptyBlock } from '../../store/blockStore'
import { findSubPlan } from '../../data/subPlanTree'
import { indexRecipeAreas } from './recipeAreas'
import { useUiStore } from '../../store/uiStore'
import { useGameDataStore } from '../../store/gameDataStore'
import type { Block, GameData, SolvedNode, RecipeNode, GameRecipeNode, SubPlanNode, SubPlan } from '../../data/types'
import { expectTip, getAllByTip, queryByTip, tipOf } from '../../test/byTip'

// ---------------------------------------------------------------------------
// Fixtures — single-output
// ---------------------------------------------------------------------------

const ironPlateRecipeNode: RecipeNode = {
  kind: 'game-recipe',
  id: 'node-1',
  recipeId: 'iron-plate',
  modules: [],
  byproductPolicy: {},
}

const solvedNode: SolvedNode = {
  recipeNodeId: 'node-1',
  inputRates: { 'iron-ore': 120 },
  outputRates: { 'iron-plate': 60 },
  throughput: 30,
  machineCountExact: 2,
  machineCountCeil: 2,
  powerKw: 180, beaconPowerKw: 0,
}

// ---------------------------------------------------------------------------
// Fixtures — multi-output (electrolysis: hydrogen + oxygen + heavy-water)
// ---------------------------------------------------------------------------

const electrolysisPlanNode: RecipeNode = {
  kind: 'game-recipe',
  id: 'node-elec',
  recipeId: 'electrolysis',
  modules: [],
  byproductPolicy: {},
  // primaryProduct not set → defaults to recipe.mainProduct = 'hydrogen'
}

const electrolysisSolved: SolvedNode = {
  recipeNodeId: 'node-elec',
  inputRates: { 'water': 100 },
  outputRates: { 'hydrogen': 60, 'oxygen': 30 },
  throughput: 10,
  machineCountExact: 1,
  machineCountCeil: 1,
  powerKw: 50, beaconPowerKw: 0,
}

const steamCrackingPlanNode: RecipeNode = {
  kind: 'game-recipe',
  id: 'node-steam',
  recipeId: 'steam-cracking',
  modules: [],
  byproductPolicy: {},
}

const steamCrackingSolved: SolvedNode = {
  recipeNodeId: 'node-steam',
  inputRates: { water: 60, steam: 60 },
  outputRates: { hydrogen: 12 },
  throughput: 1,
  machineCountExact: 1,
  machineCountCeil: 1,
  powerKw: 0, beaconPowerKw: 0,
}

// ---------------------------------------------------------------------------
// Shared game data (covers both single and multi-output recipes)
// ---------------------------------------------------------------------------

const mockGameData: GameData = {
  factorioVersion: '2.0.0',
  modSet: {},
  items: {
    'iron-plate': { id: 'iron-plate', name: 'Iron Plate', type: 'item', iconPath: '', hidden: false },
    'iron-ore': { id: 'iron-ore', name: 'Iron Ore', type: 'item', iconPath: '', hidden: false },
    'hydrogen': { id: 'hydrogen', name: 'Hydrogen', type: 'fluid', iconPath: '', hidden: false },
    'oxygen': { id: 'oxygen', name: 'Oxygen', type: 'fluid', iconPath: '', hidden: false },
    'water': { id: 'water', name: 'Water', type: 'fluid', iconPath: '', hidden: false },
    'steam': { id: 'steam', name: 'Steam', type: 'fluid', iconPath: '', hidden: false },
  },
  recipes: {
    'iron-plate': {
      id: 'iron-plate',
      name: 'Iron Plate',
      category: 'smelting',
      craftingTime: 3.2,
      ingredients: [{ itemId: 'iron-ore', type: 'item', amount: 1 }],
      products: [{ itemId: 'iron-plate', type: 'item', amount: 1 }],
      madeIn: ['electric-furnace'],
      allowProductivity: true,
      hidden: false,
      mainProduct: 'iron-plate',
    },
    'electrolysis': {
      id: 'electrolysis',
      name: 'Electrolysis',
      category: 'chemistry',
      craftingTime: 2,
      ingredients: [{ itemId: 'water', type: 'fluid', amount: 100 }],
      products: [
        { itemId: 'hydrogen', type: 'fluid', amount: 6 },
        { itemId: 'oxygen', type: 'fluid', amount: 3 },
      ],
      madeIn: ['chemical-plant'],
      allowProductivity: false,
      hidden: false,
      mainProduct: 'hydrogen',
    },
    'steam-cracking': {
      id: 'steam-cracking',
      name: 'Steam Cracking',
      category: 'chemistry',
      craftingTime: 2,
      ingredients: [
        { itemId: 'water', type: 'fluid', amount: 50 },
        { itemId: 'steam', type: 'fluid', amount: 50, minimumTemperature: 125, maximumTemperature: 165 },
      ],
      products: [{ itemId: 'hydrogen', type: 'fluid', amount: 10 }],
      madeIn: ['chemical-plant'],
      allowProductivity: false,
      hidden: false,
      mainProduct: 'hydrogen',
    },
  },
  machines: {
    'electric-furnace': {
      id: 'electric-furnace',
      name: 'Electric Furnace',
      craftingCategories: ['smelting'],
      craftingSpeed: 2,
      energyUsage: 180,
      drain: 6,
      moduleSlots: 2,
      allowedEffects: ['speed', 'productivity', 'consumption'],
      hidden: false,
    },
  },
  modules: {},
  defaultMachines: { smelting: 'electric-furnace' },
  beacons: {},
  technologies: {},
  startingRecipes: [],
} as unknown as GameData

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function rowElement(props: Partial<Parameters<typeof RecipeRow>[0]> = {}) {
  const block = useBlockStore.getState().blocks[0]
  const rootPlan = block?.rootPlan ?? { id: 'r', name: 'Root', goals: [], nodes: [], subPlans: [], createdAt: '', updatedAt: '' }
  return (
    <RecipeDndProvider>
      <table>
        <tbody>
          <RecipeRow
            solvedNode={solvedNode}
            planNode={ironPlateRecipeNode}
            isFirst={false}
            isLast={false}
            depth={0}
            gameData={mockGameData}
            rootPlan={rootPlan}
            parentSubPlanId={rootPlan.id}
            nodeIndex={0}
            {...props}
          />
        </tbody>
      </table>
    </RecipeDndProvider>
  )
}

function renderRow(props: Partial<Parameters<typeof RecipeRow>[0]> = {}) {
  return render(rowElement(props))
}

beforeEach(() => {
  useGameDataStore.setState({ status: { type: 'loaded', gameData: mockGameData, sourceId: 'test' } })
  const block = makeEmptyBlock('Test')
  const rootPlan = { ...block.rootPlan, nodes: [ironPlateRecipeNode] }
  useBlockStore.setState({
    blocks: [{ ...block, rootPlan }],
    activeBlockId: block.id,
    history: {},
    horizonTechnologyIds: [],
    defaultMachineOverrides: {},
  })
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RecipeRow', () => {
  it('renders recipe name via title on icon/placeholder', () => {
    renderRow()
    // Recipe name is on the icon/placeholder title (may also appear in item tile titles)
    expect(getAllByTip('Iron Plate').length).toBeGreaterThan(0)
  })

  it('renders the machine count', () => {
    renderRow()
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('renders product tile', () => {
    renderRow()
    // 60 items/min → "60" in the tile
    expect(screen.getByText(/60/)).toBeInTheDocument()
  })

  it('renders ingredient tile', () => {
    renderRow()
    // 120 items/min → "120"
    expect(screen.getByText(/120/)).toBeInTheDocument()
  })

  it('shows the row power in the Power column', () => {
    renderRow()
    expect(screen.getByTestId('row-power')).toBeInTheDocument()
  })

  it('left-aligns the ingredient chips, 28px in from the cell padding, and keeps Power right-aligned', () => {
    renderRow()
    const cell = screen.getByText(/120/).closest('td')!
    expect(cell.querySelector('div.flex')).not.toHaveClass('justify-end')
    expect(cell.style.paddingLeft).toBe('36px')
    expect(screen.getByTestId('row-power').closest('td')).toHaveClass('text-right')
  })

  it('move-up button is disabled when isFirst=true', () => {
    renderRow({ isFirst: true })
    expect(screen.getByLabelText('Move up')).toBeDisabled()
  })

  it('move-down button is disabled when isLast=true', () => {
    renderRow({ isLast: true })
    expect(screen.getByLabelText('Move down')).toBeDisabled()
  })

  it('clicking move-up calls moveNodeUp in blockStore', () => {
    const node2: RecipeNode = { ...ironPlateRecipeNode, id: 'node-2', recipeId: 'iron-plate' }
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [ironPlateRecipeNode, node2] }
    useBlockStore.setState({
      blocks: [{ ...block, rootPlan }],
      activeBlockId: block.id,
      history: {},
    })
    renderRow({ isFirst: false, planNode: node2 })
    fireEvent.click(screen.getByLabelText('Move up'))
    const nodes = useBlockStore.getState().blocks[0].rootPlan.nodes
    expect(nodes[0].id).toBe('node-2')
    expect(nodes[1].id).toBe('node-1')
  })

  it('clicking a byproduct tile toggles byproductPolicy', () => {
    const nodeWithByproduct: RecipeNode = {
      ...ironPlateRecipeNode,
      byproductPolicy: { 'iron-plate': 'feed-back' },
    }
    const solvedWithByproduct: SolvedNode = {
      ...solvedNode,
      outputRates: { 'iron-plate': 60, 'slag': 10 },
    }
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [nodeWithByproduct] }
    useBlockStore.setState({
      blocks: [{ ...block, rootPlan }],
      activeBlockId: block.id,
      history: {},
    })
    renderRow({ planNode: nodeWithByproduct, solvedNode: solvedWithByproduct })

    // Slag tile is a byproduct (not primaryItemId = iron-plate)
    // The tile renders as a button for byproducts
    const slagButton = screen.getAllByRole('button').find(b => /slag/i.test(b.getAttribute('aria-label') ?? ''))
    expect(slagButton, 'slag byproduct chip button').toBeDefined()
    fireEvent.click(slagButton!)
    const updated = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
    expect(updated.kind).toBe('game-recipe')
    if (updated.kind === 'game-recipe') expect(updated.byproductPolicy['slag']).toBe('discard')
  })

  it('subplan node renders expand/collapse toggle', () => {
    const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: 'sp-123' }
    const onToggle = vi.fn()
    renderRow({ planNode: spNode, solvedNode: undefined, isExpanded: false, onToggleExpand: onToggle })
    // The chevron is a button with a state and a label (not the reorder ▲/▼ buttons)
    const chevron = screen.getByRole('button', { name: 'Expand sp-123' })
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(chevron)
    expect(onToggle).toHaveBeenCalled()
  })

  it('recipe cell holds only the select button (actions live in the right-click menu)', () => {
    renderRow()
    const cell = getAllByTip('Iron Plate')[0].closest('td')!
    const buttons = within(cell).getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'false')
  })

  it('subplan node shows expanded indicator when isExpanded=true', () => {
    const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: 'sp-123' }
    renderRow({ planNode: spNode, solvedNode: undefined, isExpanded: true, onToggleExpand: () => {} })
    const chevrons = screen.getAllByText('▼')
    expect(chevrons.length).toBeGreaterThan(0)
  })

  it('clicking an ingredient tile calls onIngredientClick with the item id and subPlanId', () => {
    const onIngredientClick = vi.fn()
    const block = useBlockStore.getState().blocks[0]
    const rootPlanId = block.rootPlan.id
    renderRow({ onIngredientClick })
    // Title set when onIngredientClick is provided.
    const tile = screen.getByLabelText(/^Iron Ore — Find producer recipe — \S+$/)
    fireEvent.click(tile)
    expect(onIngredientClick).toHaveBeenCalledWith('iron-ore', rootPlanId)
  })

  it('ingredient tile is not a button when onIngredientClick is omitted', () => {
    renderRow()
    // No "Find producer recipe" title — the tile renders as a span.
    expect(queryByTip(/Find producer recipe/)).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// T11 — Primary product selection
// ---------------------------------------------------------------------------

describe('T11 — Primary product selection', () => {
  it('single-output: no "Set as primary" elements', () => {
    renderRow({ planNode: ironPlateRecipeNode, solvedNode })
    expect(queryByTip(/Set as primary/)).not.toBeInTheDocument()
  })

  it('multi-output: primary tile appears in Products column (no badge needed)', () => {
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    // The Products cell renders a tile for Hydrogen (the primary).
    // The Byproducts cell renders a tile for Oxygen with "Set as primary".
    // No ● badge — the column position is the feedback.
    expect(queryByTip('Primary product')).not.toBeInTheDocument()
    expect(screen.getByLabelText(/Set as primary/)).toBeInTheDocument()
  })

  it('multi-output: non-primary tiles have title "Set as primary"', () => {
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    // Oxygen is non-primary → its tile has title "Set as primary"
    expect(screen.getByLabelText(/Set as primary/)).toBeInTheDocument()
  })

  it('clicking "Set as primary" calls updateNodePrimaryProduct', () => {
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })

    const setAsPrimaryBtn = screen.getByLabelText(/Set as primary/)
    fireEvent.click(setAsPrimaryBtn)

    const updated = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
    if (updated.kind === 'game-recipe') {
      expect(updated.primaryProduct).toBe('oxygen')
    }
  })
})

// ---------------------------------------------------------------------------
// T12 — Pin rate UI
// ---------------------------------------------------------------------------

describe('T12 — Pin rate UI', () => {
  function setupElectrolysis(pinnedRate?: number) {
    const node: GameRecipeNode = { ...(electrolysisPlanNode as GameRecipeNode), pinnedRate }
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [node] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
    return node
  }

  it('unpinned row has no pin badge and offers "Pin rate" in the menu', () => {
    setupElectrolysis(undefined)
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    expect(screen.queryByTestId('chip-pin')).not.toBeInTheDocument()
    fireEvent.contextMenu(getAllByTip('Electrolysis')[0])
    expect(screen.getByRole('menuitem', { name: 'Pin rate' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Unpin rate' })).not.toBeInTheDocument()
  })

  it('pinned row shows the pin badge on the product chip, no inline input, and offers "Unpin rate" in the menu', () => {
    const pinned = setupElectrolysis(2)
    renderRow({ planNode: pinned, solvedNode: electrolysisSolved })
    expect(screen.getByTestId('chip-pin')).toBeInTheDocument()
    // The chip's name replaces its content for assistive technology, so it carries the pin state.
    expect(screen.getByTestId('chip-pin').closest('[data-variant]')).toHaveAttribute('aria-label', expect.stringMatching(/\(rate pinned\)$/))
    expect(screen.queryByLabelText('Pinned rate')).not.toBeInTheDocument()
    fireEvent.contextMenu(getAllByTip('Electrolysis')[0])
    expect(screen.getByRole('menuitem', { name: 'Unpin rate' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Pin rate' })).not.toBeInTheDocument()
  })

  it('pinning from the menu uses a value > 0 even when throughput is 0', () => {
    setupElectrolysis(undefined)
    const zeroThroughput: SolvedNode = { ...electrolysisSolved, throughput: 0 }
    renderRow({ planNode: electrolysisPlanNode, solvedNode: zeroThroughput })
    fireEvent.contextMenu(getAllByTip('Electrolysis')[0])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin rate' }))
    const updated = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
    if (updated.kind === 'game-recipe') {
      expect(updated.pinnedRate).toBeDefined()
      expect(updated.pinnedRate!).toBeGreaterThan(0)
    }
  })

  describe('pinSeedRate', () => {
    it('seeds at the solved throughput, at least 1', () => {
      expect(pinSeedRate(undefined)).toBe(1)
      expect(pinSeedRate({ ...electrolysisSolved, throughput: 0.2 })).toBe(1)
      expect(pinSeedRate({ ...electrolysisSolved, throughput: 7 })).toBe(7)
    })
  })

  describe('primaryItemPerRun', () => {
    const elec = mockGameData.recipes['electrolysis']
    it('uses the solved output rate over throughput (productivity included)', () => {
      expect(primaryItemPerRun(elec, 'hydrogen', { ...electrolysisSolved, outputRates: { hydrogen: 66 } })).toBeCloseTo(6.6)
    })
    it('falls back to declared amounts when throughput is 0 or unsolved', () => {
      expect(primaryItemPerRun(elec, 'hydrogen', { ...electrolysisSolved, throughput: 0 })).toBe(6)
      expect(primaryItemPerRun(elec, 'hydrogen', undefined)).toBe(6)
    })
    it('ignores a zero solved output rate and uses declared amounts', () => {
      expect(primaryItemPerRun(elec, 'hydrogen', { ...electrolysisSolved, outputRates: { hydrogen: 0 } })).toBe(6)
    })
    it('falls back to 1 when the item is not a declared product', () => {
      expect(primaryItemPerRun(elec, undefined, undefined)).toBe(1)
    })
  })
})

// ---------------------------------------------------------------------------
// Task 9: v2 surplus intermediate renders as a byproduct tile
// ---------------------------------------------------------------------------

describe('RecipeRow — v2 surplus intermediate renders as byproduct', () => {
  beforeEach(() => {
    const block = makeEmptyBlock('Test')
    const node: RecipeNode = {
      kind: 'game-recipe',
      id: 'node-elec',
      recipeId: 'electrolysis',
      modules: [],
      byproductPolicy: {},
    }
    const rootPlan = { ...block.rootPlan, nodes: [node] }
    useBlockStore.setState({
      blocks: [{ ...block, rootPlan }],
      activeBlockId: block.id,
      history: {},
    })
    useUiStore.setState({ rateUnit: 'min' })
  })

  it('a SolvedNode with a surplus item in outputRates renders a byproduct tile for it', () => {
    // Simulate v2 result: electrolysis produces hydrogen (primary) + steam (surplus intermediate)
    const surplusNode: SolvedNode = {
      recipeNodeId: 'node-elec',
      inputRates: { water: 100 },
      outputRates: { hydrogen: 60, steam: 15 }, // steam is a surplus intermediate
      throughput: 10,
      machineCountExact: 1,
      machineCountCeil: 1,
      powerKw: 50, beaconPowerKw: 0,
    }
    const planNode: RecipeNode = {
      kind: 'game-recipe',
      id: 'node-elec',
      recipeId: 'electrolysis',
      modules: [],
      byproductPolicy: {},
    }
    const gameDataWithSteam = {
      ...mockGameData,
      items: {
        ...mockGameData.items,
        steam: { id: 'steam', name: 'Steam', type: 'fluid' as const, iconPath: '', hidden: false, subgroup: '', order: '' },
      },
    } as typeof mockGameData

    const block = useBlockStore.getState().blocks[0]
    const rootPlan = block?.rootPlan ?? { id: 'r', name: 'Root', goals: [], nodes: [], subPlans: [], createdAt: '', updatedAt: '' }
    render(
      <RecipeDndProvider>
        <table>
          <tbody>
            <RecipeRow
              solvedNode={surplusNode}
              planNode={planNode}
              isFirst={false}
              isLast={false}
              depth={0}
              gameData={gameDataWithSteam}
              rootPlan={rootPlan}
              parentSubPlanId={rootPlan.id}
              nodeIndex={0}
            />
          </tbody>
        </table>
      </RecipeDndProvider>,
    )
    // steam appears as a byproduct tile (non-primary output — button with red-950 class)
    const steamTiles = screen.getAllByLabelText(/Steam/i)
    expect(steamTiles.length).toBeGreaterThan(0)
  })
})

describe('RecipeRow context menu', () => {
  function openMenu() {
    fireEvent.contextMenu(getAllByTip('Iron Plate')[0])
  }
  const nodes = () => useBlockStore.getState().blocks[0].rootPlan.nodes

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('right-clicking the recipe icon opens a menu with the four actions', () => {
    renderRow()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    openMenu()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    const labels = screen.getAllByRole('menuitem').map(i => i.textContent)
    expect(labels).toEqual(['Absorb byproduct', 'Feed absorbing rows', 'Pin rate', 'Wrap in subfactory…', 'Remove recipe'])
  })

  it('Remove recipe removes the node and closes the menu', () => {
    renderRow()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove recipe' }))
    expect(nodes()).toHaveLength(0)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('Pin rate pins the node and the pin badge appears', () => {
    const { unmount } = renderRow()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin rate' }))
    const node = nodes()[0]
    expect(node.kind === 'game-recipe' && node.pinnedRate).toBeGreaterThan(0)
    // Props are static in the harness: re-render with the updated store node.
    unmount()
    renderRow({ planNode: node })
    expect(screen.getByTestId('chip-pin')).toBeInTheDocument()
  })

  it('a pinned node offers Unpin rate', () => {
    const pinned: RecipeNode = { ...ironPlateRecipeNode, pinnedRate: 2 }
    const block = makeEmptyBlock('Test')
    useBlockStore.setState({
      blocks: [{ ...block, rootPlan: { ...block.rootPlan, nodes: [pinned] } }],
      activeBlockId: block.id,
      history: {},
    })
    renderRow({ planNode: pinned })
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin rate' }))
    const node = nodes()[0]
    expect(node.kind === 'game-recipe' && node.pinnedRate).toBeUndefined()
  })

  it('a byproduct consumer shows Stop absorbing byproduct and no pin item', () => {
    const bc: RecipeNode = { ...ironPlateRecipeNode, byproductConsumer: true }
    renderRow({ planNode: bc })
    openMenu()
    expect(screen.getByRole('menuitem', { name: 'Stop absorbing byproduct' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /pin rate/i })).not.toBeInTheDocument()
  })

  it('a byproduct consumer shows the absorbs-byproduct badge with an explanatory title', () => {
    const bc: RecipeNode = { ...ironPlateRecipeNode, byproductConsumer: true }
    renderRow({ planNode: bc })
    const badge = screen.getByRole('img', { name: 'Absorbs byproduct' })
    expectTip(badge, 'Absorbs byproduct\nRuns only to consume surplus from other recipes and never imports what it absorbs.')
    expect(tipOf(badge)).not.toContain('Right-click')
  })

  it('a default row has no absorbs-byproduct badge', () => {
    renderRow()
    expect(screen.queryByRole('img', { name: 'Absorbs byproduct' })).toBeNull()
  })

  it('a row that feeds an absorber shows the feeder badge with an explanatory title and no absorbs-byproduct badge', () => {
    renderRow({ solvedNode: { ...solvedNode, feedsAbsorber: true } })
    const badge = screen.getByRole('img', { name: 'Feeds an absorbing row' })
    expectTip(badge, 'Feeds an absorbing row\nRuns only to supply a row that absorbs a byproduct, or a row marked to feed one, and only as much as that row does.')
    expect(tipOf(badge)).not.toContain('Right-click')
    expect(screen.queryByRole('img', { name: 'Absorbs byproduct' }), 'no absorber badge').toBeNull()
  })

  it('a default row has no feeder badge', () => {
    renderRow()
    expect(screen.queryByRole('img', { name: 'Feeds an absorbing row' })).toBeNull()
  })

  it('a byproduct consumer with a stray feeder mark shows only the absorber badge', () => {
    const bc: RecipeNode = { ...ironPlateRecipeNode, byproductConsumer: true }
    renderRow({ planNode: bc, solvedNode: { ...solvedNode, feedsAbsorber: true } })
    expect(screen.getByRole('img', { name: 'Absorbs byproduct' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Feeds an absorbing row' })).toBeNull()
  })

  it('Absorb byproduct marks the node as a byproduct consumer', () => {
    renderRow()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Absorb byproduct' }))
    const node = nodes()[0]
    expect(node.kind === 'game-recipe' && node.byproductConsumer).toBe(true)
  })

  it('Feed absorbing rows marks the node as a feeder of absorbing rows', () => {
    renderRow()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Feed absorbing rows' }))
    const node = nodes()[0]
    expect(node.kind === 'game-recipe' && node.absorberFeeder).toBe(true)
  })

  it('a marked row shows Stop feeding absorbing rows and no pin item', () => {
    const marked: RecipeNode = { ...ironPlateRecipeNode, absorberFeeder: true }
    renderRow({ planNode: marked })
    openMenu()
    expect(screen.getByRole('menuitem', { name: 'Stop feeding absorbing rows' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /pin rate/i })).not.toBeInTheDocument()
  })

  it('a pinned marked row can be unpinned, and a marked absorber row can still stop feeding', () => {
    const { unmount } = renderRow({ planNode: { ...ironPlateRecipeNode, absorberFeeder: true, pinnedRate: 5 } })
    openMenu()
    expect(screen.getByRole('menuitem', { name: 'Unpin rate' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Stop feeding absorbing rows' })).toBeInTheDocument()
    unmount()
    renderRow({ planNode: { ...ironPlateRecipeNode, absorberFeeder: true, byproductConsumer: true } })
    openMenu()
    expect(screen.getByRole('menuitem', { name: 'Stop feeding absorbing rows' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /pin rate/i })).not.toBeInTheDocument()
  })

  it('an absorber row and a pinned row have no Feed absorbing rows item', () => {
    const bc: RecipeNode = { ...ironPlateRecipeNode, byproductConsumer: true }
    const { unmount } = renderRow({ planNode: bc })
    openMenu()
    expect(screen.queryByRole('menuitem', { name: 'Feed absorbing rows' })).not.toBeInTheDocument()
    unmount()
    renderRow({ planNode: { ...ironPlateRecipeNode, pinnedRate: 5 } })
    openMenu()
    expect(screen.queryByRole('menuitem', { name: 'Feed absorbing rows' })).not.toBeInTheDocument()
  })

  it('a marked row that feeds an absorber has its own badge title; an unmarked feeder keeps the usual one', () => {
    const marked: RecipeNode = { ...ironPlateRecipeNode, absorberFeeder: true }
    const { unmount } = renderRow({ planNode: marked, solvedNode: { ...solvedNode, feedsAbsorber: true } })
    expectTip(
      screen.getByRole('img', { name: 'Feeds an absorbing row' }),
      'Feeds absorbing rows\nBesides what other rows use, it runs for the rows that absorb a byproduct, as much as they need.',
    )
    expect(tipOf(screen.getByRole('img', { name: 'Feeds an absorbing row' }))).not.toContain('Right-click')
    unmount()
    renderRow({ solvedNode: { ...solvedNode, feedsAbsorber: true } })
    expect(tipOf(screen.getByRole('img', { name: 'Feeds an absorbing row' }))).toMatch(/Runs only to supply/)
    expectTip(screen.getByRole('img', { name: 'Feeds an absorbing row' }), tipOf(screen.getByRole('img', { name: 'Feeds an absorbing row' })))
  })

  it('Wrap in subfactory asks for a name in a dialog and wraps the node', () => {
    renderRow()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Wrap in subfactory…' }))
    const input = screen.getByRole('textbox', { name: 'Subfactory name' })
    expect(input).toHaveValue('Iron Plate')
    expect(nodes()[0].kind).toBe('game-recipe')
    fireEvent.change(input, { target: { value: 'My group' } })
    fireEvent.click(screen.getByRole('button', { name: 'Wrap' }))
    expect(nodes()[0].kind).toBe('subplan')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('cancelling the Wrap dialog leaves the node alone', () => {
    renderRow()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Wrap in subfactory…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(nodes()[0].kind).toBe('game-recipe')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('Escape closes the menu', () => {
    renderRow()
    openMenu()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('mousedown outside closes the menu', () => {
    renderRow()
    openMenu()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('right-clicking inside the open menu keeps it in place', () => {
    renderRow()
    fireEvent.contextMenu(getAllByTip('Iron Plate')[0], { clientX: 10, clientY: 20 })
    const menu = screen.getByRole('menu')
    const { left, top } = menu.style
    fireEvent.contextMenu(screen.getAllByRole('menuitem')[0], { clientX: 300, clientY: 400 })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(screen.getByRole('menu').style.left).toBe(left)
    expect(screen.getByRole('menu').style.top).toBe(top)
  })

  it('mousedown inside the menu does not close it', () => {
    renderRow()
    openMenu()
    fireEvent.mouseDown(screen.getAllByRole('menuitem')[0])
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('scrolling closes the menu', () => {
    renderRow()
    openMenu()
    fireEvent.scroll(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('window blur closes the menu', () => {
    renderRow()
    openMenu()
    fireEvent.blur(window)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('shifts the menu back inside the viewport', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 160, height: 120, x: 0, y: 0, top: 0, left: 0, right: 160, bottom: 120,
      toJSON: () => ({}),
    })
    vi.stubGlobal('innerWidth', 500)
    vi.stubGlobal('innerHeight', 300)
    renderRow()
    fireEvent.contextMenu(getAllByTip('Iron Plate')[0], { clientX: 480, clientY: 290 })
    const menu = screen.getByRole('menu')
    expect(menu.style.left).toBe('340px')
    expect(menu.style.top).toBe('180px')
  })

  it('right-clicking a non-recipe cell does not open the menu', () => {
    renderRow()
    fireEvent.contextMenu(screen.getByTestId('row-power'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Research horizon: machine and module cells
// ---------------------------------------------------------------------------

function makeHorizonGameData(): GameData {
  const base = structuredClone(mockGameData)
  const machine = (id: string, name: string, craftingSpeed: number) => ({
    ...base.machines['electric-furnace'], id, name, craftingSpeed,
  })
  const placer = (id: string) => ({ id, name: id, type: 'item', iconPath: '', hidden: false, placeResult: id })
  const maker = (id: string, itemId: string) => ({
    ...base.recipes['iron-plate'], id, name: id, ingredients: [],
    products: [{ itemId, type: 'item', amount: 1 }], mainProduct: itemId,
  })
  return {
    ...base,
    items: { ...base.items, 'furnace-1': placer('furnace-1'), 'electric-furnace': placer('electric-furnace'), 'speed-1': placer('speed-1') } as unknown as GameData['items'],
    recipes: { ...base.recipes, 'r-f1': maker('r-f1', 'furnace-1'), 'r-ef': maker('r-ef', 'electric-furnace'), 'r-speed': maker('r-speed', 'speed-1') } as unknown as GameData['recipes'],
    machines: {
      'furnace-1': machine('furnace-1', 'Furnace 1', 1),
      'electric-furnace': machine('electric-furnace', 'Electric Furnace', 2),
    } as unknown as GameData['machines'],
    modules: {
      'speed-1': { id: 'speed-1', name: 'Speed 1', category: 'speed', tier: 1, effects: { speed: 0.2 }, limitation: [], limitationBlacklist: [], iconPath: '' },
    },
    technologies: {
      base: { id: 'base', name: 'Base', prerequisites: [], unlockedRecipes: ['iron-plate', 'r-f1'], iconPath: '' },
      none: { id: 'none', name: 'None', prerequisites: [], unlockedRecipes: ['iron-plate'], iconPath: '' },
      late: { id: 'late', name: 'Late', prerequisites: ['base'], unlockedRecipes: ['r-ef', 'r-speed'], iconPath: '' },
    },
  }
}

describe('RecipeRow — research horizon', () => {
  it('uses the horizon default machine without flagging it', () => {
    useBlockStore.setState({ horizonTechnologyIds: ['base'] })
    renderRow({ gameData: makeHorizonGameData() })
    expect(screen.getByLabelText('Furnace 1')).not.toHaveAttribute('data-beyond-horizon')
  })

  it('uses the plan override as the default machine', () => {
    useBlockStore.setState({ defaultMachineOverrides: { smelting: 'furnace-1' } })
    renderRow({ gameData: makeHorizonGameData() })
    expect(screen.getByLabelText('Furnace 1')).toBeInTheDocument()
  })

  it('flags an explicit machine outside the horizon', () => {
    useBlockStore.setState({ horizonTechnologyIds: ['base'] })
    renderRow({
      gameData: makeHorizonGameData(),
      planNode: { ...ironPlateRecipeNode, machineId: 'electric-furnace' } as RecipeNode,
    })
    const cell = screen.getByLabelText(/ \(beyond research horizon\)$/)
    expect(cell).toHaveAttribute('data-beyond-horizon', 'true')
    expect(cell).toHaveAttribute('aria-label', 'Electric Furnace (beyond research horizon)')
  })

  describe('no machine within the horizon', () => {
    function noMachineData(): GameData {
      const d = makeHorizonGameData()
      d.technologies.base.unlockedRecipes = ['iron-plate']
      d.technologies.late.unlockedRecipes = ['r-f1', 'r-ef', 'r-speed']
      return d
    }
    beforeEach(() => useBlockStore.setState({ horizonTechnologyIds: ['base'] }))

    it('flags the machine cell as having no machine', () => {
      renderRow({ gameData: noMachineData(), solvedNode: { ...solvedNode, machineCountCeil: 0 } })
      // The disabled beacon "+" carries the same tooltip but keeps its own accessible name; the machine cell is the flagged one.
      const cell = screen.getByLabelText('No machine within research horizon')
      expect(cell).toHaveAttribute('data-beyond-horizon', 'true')
      expect(screen.getByLabelText('Add beacon')).toBeDisabled()
    })

    it('shows configured modules even though there are no slots', () => {
      renderRow({
        gameData: noMachineData(),
        planNode: { ...ironPlateRecipeNode, modules: [{ moduleId: 'speed-1', count: 1 }] } as RecipeNode,
      })
      expect(screen.getByLabelText('Modules without a machine')).toHaveTextContent('1/0')
    })

    it('shows no module cell without modules', () => {
      renderRow({ gameData: noMachineData() })
      expect(screen.queryByLabelText('Modules without a machine')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(/^Edit modules/)).not.toBeInTheDocument()
    })
  })
})

// ---------------------------------------------------------------------------
// Byproduct right-click — add a consumer recipe
// ---------------------------------------------------------------------------

describe('RecipeRow byproduct context menu', () => {
  beforeEach(() => {
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
  })
  const oxygenTile = () => screen.getByLabelText(/^Oxygen — Set as primary/)

  it('right-clicking a byproduct tile offers "Add consumer recipe…" and reports the item and sub-plan', () => {
    const onAddConsumer = vi.fn()
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, onAddConsumer })
    fireEvent.contextMenu(oxygenTile())

    expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Add consumer recipe…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add consumer recipe…' }))

    const rootId = useBlockStore.getState().blocks[0].rootPlan.id
    expect(onAddConsumer).toHaveBeenCalledWith('oxygen', rootId)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('left-click still sets the primary product', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, onAddConsumer: vi.fn() })
    fireEvent.click(oxygenTile())
    const updated = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
    expect(updated.kind === 'game-recipe' && updated.primaryProduct).toBe('oxygen')
  })

  it('opens no menu without onAddConsumer', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    fireEvent.contextMenu(oxygenTile())
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('closes the open menu when onAddConsumer goes away', () => {
    const props = { planNode: electrolysisPlanNode, solvedNode: electrolysisSolved }
    const { rerender } = renderRow({ ...props, onAddConsumer: vi.fn() })
    fireEvent.contextMenu(oxygenTile())
    expect(screen.getByRole('menuitem', { name: 'Add consumer recipe…' })).toBeInTheDocument()
    rerender(rowElement(props))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('chip titles never end in a separator or whitespace and never hint a click, with or without onAddConsumer', () => {
    for (const onAddConsumer of [undefined, vi.fn()]) {
      const { unmount } = renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, onAddConsumer })
      const title = oxygenTile().getAttribute('aria-label')!
      expect(title).toBe(title.trim())
      expect(title).not.toMatch(/[;—,]$/)
      expect(title.toLowerCase(), 'no hint, with or without the menu').not.toMatch(/click/)
      unmount()
    }
  })

  it('has no divider and no sourcing radios', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, onAddConsumer: vi.fn() })
    fireEvent.contextMenu(oxygenTile())
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitemradio')).not.toBeInTheDocument()
  })

  it('never has the recipe-cell menu and the byproduct menu open together', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, onAddConsumer: vi.fn() })
    fireEvent.contextMenu(oxygenTile())
    fireEvent.contextMenu(getAllByTip('Electrolysis')[0])
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(
      ['Absorb byproduct', 'Feed absorbing rows', 'Pin rate', 'Wrap in subfactory…', 'Remove recipe'],
    )
    fireEvent.contextMenu(oxygenTile())
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Add consumer recipe…'])
  })
})

describe('RecipeRow item chips: the Comes from menu', () => {
  beforeEach(() => {
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
  })

  beforeEach(() => {
    useUiStore.setState({ comesFromPopover: null })
  })

  it('right-clicking an ingredient chip opens a menu whose one entry opens the Comes from popover of its item', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    fireEvent.contextMenu(screen.getByLabelText(/^Water/))
    const items = screen.getAllByRole('menuitem')
    expect(items.map(i => i.textContent)).toEqual(['Comes from…'])
    expect(useUiStore.getState().comesFromPopover).toBeNull()
    fireEvent.click(items[0])
    expect(useUiStore.getState().comesFromPopover).toMatchObject({ itemId: 'water' })
    // The menu closes after the choice.
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('right-clicking a product chip opens no menu', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    fireEvent.contextMenu(screen.getByLabelText(/^Hydrogen/))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('the ingredient menu does not open the row menu, and the browser menu stays out', () => {
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
    const notPrevented = fireEvent.contextMenu(screen.getByLabelText(/^Water/))
    expect(notPrevented).toBe(false)
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(screen.queryByRole('menuitem', { name: /Duplicate|Remove/ })).not.toBeInTheDocument()
  })

})

describe('RecipeRow source rule marker', () => {
  // Combustion uses the hydrogen and the oxygen that electrolysis makes.
  const combustionPlanNode: RecipeNode = { kind: 'game-recipe', id: 'node-comb', recipeId: 'combustion', modules: [], byproductPolicy: {} }
  const combustionSolved: SolvedNode = {
    recipeNodeId: 'node-comb',
    inputRates: { hydrogen: 60, oxygen: 30 },
    outputRates: { steam: 60 },
    throughput: 10,
    machineCountExact: 1,
    machineCountCeil: 1,
    powerKw: 0, beaconPowerKw: 0,
  }
  const gameData = {
    ...mockGameData,
    recipes: {
      ...mockGameData.recipes,
      combustion: {
        ...mockGameData.recipes['steam-cracking'],
        id: 'combustion',
        name: 'Combustion',
        ingredients: [{ itemId: 'hydrogen', type: 'fluid', amount: 6 }, { itemId: 'oxygen', type: 'fluid', amount: 3 }],
        products: [{ itemId: 'steam', type: 'fluid', amount: 6 }],
        mainProduct: 'steam',
      },
    },
  } as GameData

  /** A block with the two rows and the given rules. */
  function setBlock(rules: Partial<Pick<Block, 'sourceRules'>>) {
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode, combustionPlanNode] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan, ...rules }], activeBlockId: block.id, history: {} })
  }
  const renderCombustion = (props: Partial<Parameters<typeof RecipeRow>[0]> = {}) =>
    renderRow({ planNode: combustionPlanNode, solvedNode: combustionSolved, gameData, ...props })
  const markers = () => screen.queryAllByTestId('source-rule-marker')

  beforeEach(() => {
    useUiStore.setState({ ingredientSlotRequest: null, selectedRow: null })
  })

  it('marks the ingredient chip of an item whose rule has an effect, and only that chip', () => {
    setBlock({ sourceRules: { oxygen: { makeHere: 'off' as const } } })
    renderCombustion()
    expect(markers().map(m => m.getAttribute('data-item-id'))).toEqual(['oxygen'])
    const marker = markers()[0]
    // Beside the oxygen chip, in its frame, not inside the chip.
    const chip = screen.getByLabelText(/^Oxygen/)
    expect(chip).toHaveAttribute('data-variant', 'ingredient')
    expect(chip.parentElement).toHaveAttribute('data-chip-frame')
    expect(chip.parentElement).toContainElement(marker)
    expect(chip).not.toContainElement(marker)
    // A dot: no letter, and none of the old attributes.
    expect(marker).toHaveTextContent('')
    expect(screen.queryByTestId('item-tile-sourcing')).toBeNull()
    expect(document.querySelector('[data-sourcing]')).toBeNull()
  })

  it('names the marker with the rule of the item, reads the model once hovered, and leaves the chip title without a suffix', () => {
    setBlock({ sourceRules: { oxygen: { makeHere: 'off' as const } } })
    renderCombustion()
    expect(screen.getByRole('img', { name: "Don't make more here" })).toBe(markers()[0])
    // The reading comes from the Sources model, which reads the game data of the store.
    const before = useGameDataStore.getState().status
    useGameDataStore.setState({ status: { type: 'loaded', gameData, sourceId: 'test' } })
    fireEvent.pointerOver(markers()[0])
    expect(markers()[0].getAttribute('aria-label')).toMatch(/^Don't make more here\n./)
    useGameDataStore.setState({ status: before })
    expect(markers()[0]).not.toHaveAttribute('title')
    expect(screen.getByLabelText(/^Oxygen/).getAttribute('aria-label')).toMatch(/^Oxygen — \S+$/)
    expect(document.querySelector('[aria-label*="first)"]')).toBeNull()
  })

  it('marks no product or byproduct chip of that item', () => {
    setBlock({ sourceRules: { oxygen: { makeHere: 'off' as const }, 'hydrogen': { importOff: true as const } } })
    // Electrolysis makes both: hydrogen is its product, oxygen its byproduct.
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, gameData })
    expect(screen.getByLabelText(/^Oxygen/)).toHaveAttribute('data-variant', 'byproduct')
    expect(markers()).toHaveLength(0)
    cleanup()
    // Combustion uses both: each ingredient chip has one.
    renderCombustion()
    expect(markers().map(m => m.getAttribute('data-item-id'))).toEqual(['hydrogen', 'oxygen'])
  })

  it('marks nothing for a rule with no effect or for the default', () => {
    setBlock({})
    renderCombustion()
    expect(markers()).toHaveLength(0)
    cleanup()
    // Receive it first without a connection; a lock on an item no row makes.
    setBlock({ sourceRules: { oxygen: { makeHere: 'after-blocks' as const }, 'water': { importOff: true as const } } })
    renderCombustion()
    expect(markers()).toHaveLength(0)
    cleanup()
    renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved, gameData })
    expect(markers()).toHaveLength(0)
  })

  describe('in a block with areas', () => {
    afterEach(() => useUiStore.setState({ comesFromPopover: null }))
    const NOW = '2026-01-01T00:00:00.000Z'
    const combustionB: RecipeNode = { kind: 'game-recipe', id: 'node-comb-b', recipeId: 'combustion', modules: [], byproductPolicy: {} }
    // Line L also holds an electrolysis row: an area's rule counts only for an item one of its own rows makes.
    const elecL: RecipeNode = { kind: 'game-recipe', id: 'node-elec-l', recipeId: 'electrolysis', modules: [], byproductPolicy: {} }
    const lPlan: SubPlan = { id: 'L', name: 'Line L', nodes: [combustionPlanNode, elecL], subPlans: [], area: true as const, createdAt: NOW, updatedAt: NOW, sourceRules: { oxygen: { makeHere: 'off' as const } } }
    const bPlan: SubPlan = { id: 'B', name: 'Line B', nodes: [combustionB], subPlans: [], area: true as const, createdAt: NOW, updatedAt: NOW }

    function setAreas(rules: Partial<Pick<Block, 'sourceRules'>> = {}) {
      const block = makeEmptyBlock('Test')
      const rootPlan = { ...block.rootPlan, nodes: [electrolysisPlanNode], subPlans: [lPlan, bPlan] }
      useBlockStore.setState({ blocks: [{ ...block, rootPlan, ...rules }], activeBlockId: block.id, history: {} })
      return rootPlan
    }
    const rowIn = (planNode: RecipeNode, rootPlan: SubPlan) =>
      renderRow({
        planNode,
        solvedNode: { ...combustionSolved, recipeNodeId: planNode.id },
        gameData,
        areaView: { index: indexRecipeAreas(rootPlan), solvedMap: new Map(), solvedAreas: undefined },
      })

    it("marks the chip of a row in an area that has its own rule, with the area's sentence, and not a row of another area", () => {
      const root = setAreas()
      rowIn(combustionPlanNode, root)
      expect(markers().map(m => m.getAttribute('data-item-id'))).toEqual(['oxygen'])
      expect(markers()[0]).toHaveAccessibleName("Line L: Don't make more here")
      cleanup()
      rowIn(combustionB, root)
      expect(markers()).toHaveLength(0)
    })

    it("marks a row of another area with the block's rule, whose sentence has no area name", () => {
      const root = setAreas({ sourceRules: { oxygen: { makeHere: 'off' as const } } })
      rowIn(combustionB, root)
      expect(markers()).toHaveLength(1)
      expect(markers()[0]).toHaveAccessibleName("Don't make more here")
      cleanup()
      // L has a rule of its own for oxygen, which replaces the block's: still a marker, now L's.
      rowIn(combustionPlanNode, root)
      expect(markers()[0]).toHaveAccessibleName(/^Line L: /)
    })

    it('marks the rows of an area that only switches another area off, with its sentence', () => {
      const root = setAreas()
      useBlockStore.setState(s => ({
        blocks: s.blocks.map(b => ({ ...b, rootPlan: { ...b.rootPlan, subPlans: b.rootPlan.subPlans.map(sp => sp.id === 'L' ? { ...sp, sourceRules: { oxygen: { areasOff: ['B'] } } } : sp.id === 'B' ? { ...sp, nodes: [combustionB, { ...elecL, id: 'node-elec-b' }] } : sp) } })),
      }))
      rowIn(combustionPlanNode, useBlockStore.getState().blocks[0].rootPlan)
      expect(markers().map(m => m.getAttribute('data-item-id'))).toEqual(['oxygen'])
      expect(markers()[0]).toHaveAccessibleName('Line L: takes nothing from Line B')
      cleanup()
      rowIn(combustionB, root)
      expect(markers()).toHaveLength(0)
    })

    it("marks the rows of an area whose keyless rule overrides the block's Import off, with the area's sentence", () => {
      const root = setAreas({ sourceRules: { hydrogen: { importOff: true as const } } })
      useBlockStore.setState(s => ({
        blocks: s.blocks.map(b => ({ ...b, rootPlan: { ...b.rootPlan, subPlans: b.rootPlan.subPlans.map(sp => sp.id === 'L' ? { ...sp, sourceRules: { hydrogen: {} } } : sp) } })),
      }))
      rowIn(combustionB, root)
      expect(markers().map(m => m.getAttribute('data-item-id'))).toEqual(['hydrogen'])
      cleanup()
      // L's keyless rule replaces the block's rule for hydrogen (the area imports again): it is L's own rule, so L's rows carry it.
      rowIn(combustionPlanNode, useBlockStore.getState().blocks[0].rootPlan)
      expect(markers().map(m => m.getAttribute('data-item-id'))).toEqual(['hydrogen'])
      expect(markers()[0]).toHaveAccessibleName(/^Line L: /)
    })

    it("opens the Comes from popover on the row's area from the chip's menu", () => {
      const root = setAreas()
      rowIn(combustionB, root)
      fireEvent.contextMenu(screen.getByLabelText(/^Oxygen/))
      const item = screen.getByRole('menuitem')
      expect(item).toHaveAttribute('data-tip', "Choose where this item comes from, for the block or for this row's area")
      fireEvent.click(item)
      expect(useUiStore.getState().comesFromPopover).toMatchObject({ itemId: 'oxygen', areaId: 'B' })
    })

    it('opens it with no area in a block without areas', () => {
      setBlock({})
      renderCombustion()
      fireEvent.contextMenu(screen.getByLabelText(/^Oxygen/))
      fireEvent.click(screen.getByRole('menuitem'))
      expect(useUiStore.getState().comesFromPopover).not.toHaveProperty('areaId')
    })
  })

  it('a click on the marker opens nothing: it is an image, and the chip keeps its own click', () => {
    setBlock({ sourceRules: { oxygen: { makeHere: 'off' as const } } })
    const onIngredientClick = vi.fn()
    renderCombustion({ onIngredientClick })
    expect(markers()[0].tagName).not.toBe('BUTTON')
    fireEvent.click(markers()[0])
    expect(useUiStore.getState().ingredientSlotRequest).toBeNull()
    expect(useUiStore.getState().comesFromPopover).toBeNull()
    expect(onIngredientClick).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText(/^Oxygen/))
    expect(onIngredientClick).toHaveBeenCalledWith('oxygen', expect.anything())
  })
})

describe('RecipeRow sub-factory actions', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function makeSubPlan(id: string, name: string, nodes: (GameRecipeNode | SubPlanNode)[] = [], subPlans: SubPlan[] = []): SubPlan {
    return { id, name, nodes, subPlans, createdAt: '', updatedAt: '' }
  }

  function recipeNode(id: string): GameRecipeNode {
    return { kind: 'game-recipe', id, recipeId: 'iron-plate', modules: [], byproductPolicy: {} }
  }

  function setupSubfactory(child: SubPlan) {
    const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: child.id }
    const block = makeEmptyBlock('Test')
    const rootPlan = { ...block.rootPlan, nodes: [spNode], subPlans: [child] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }], activeBlockId: block.id, history: {} })
    renderRow({ planNode: spNode, solvedNode: undefined })
  }

  const openMenu = () => fireEvent.contextMenu(screen.getByText('My Subfactory').closest('td')!)
  const rootPlan = () => useBlockStore.getState().blocks[0].rootPlan

  it('right-click then "Remove subfactory" deletes an empty sub-factory without confirming', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    expect(queryByTip('Remove subplan')).not.toBeInTheDocument()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove subfactory' }))
    expect(rootPlan().nodes).toHaveLength(0)
    expect(rootPlan().subPlans).toHaveLength(0)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('the menu offers "Rename subfactory…" and "Remove subfactory"', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    expect(screen.getAllByRole('menuitem').map(el => el.textContent)).toEqual(['Rename subfactory…', 'Remove subfactory'])
  })

  it('offers "Separate area" as a checkbox and toggles it through the store', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    const item = screen.getByRole('menuitemcheckbox', { name: 'Separate area' })
    expect(item).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(item)
    expect(rootPlan().subPlans[0].area).toBe(true)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('describes "Separate area" with one sentence', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    expect(tipOf(screen.getByRole('menuitemcheckbox', { name: 'Separate area' }))).toBe(
      'Its rows serve it first, and the summary lists what it receives and sends.',
    )
  })

  it('checks "Separate area" and shows the marker only when the flag is on', () => {
    setupSubfactory({ ...makeSubPlan('sp-123', 'My Subfactory'), area: true })
    expect(screen.getByTestId('area-marker')).toBeInTheDocument()
    openMenu()
    const item = screen.getByRole('menuitemcheckbox', { name: 'Separate area' })
    expect(item).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(item)
    expect('area' in rootPlan().subPlans[0]).toBe(false)
  })

  it('shows the recursive machine count and power of the sub-factory on its row', () => {
    const nested = makeSubPlan('sp-inner', 'Inner', [recipeNode('r3')])
    const innerNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-inner', subPlanId: 'sp-inner' }
    const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: 'sp-123' }
    const child = makeSubPlan('sp-123', 'My Subfactory', [recipeNode('r1'), innerNode], [nested])
    const block = makeEmptyBlock('Test')
    const root = { ...block.rootPlan, nodes: [spNode], subPlans: [child] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
    const solved = (id: string, machineCountCeil: number, powerKw: number) => [id, { ...solvedNode, recipeNodeId: id, machineCountCeil, powerKw }] as const
    renderRow({
      planNode: spNode,
      solvedNode: undefined,
      depth: 2,
      areaView: { index: indexRecipeAreas(root), solvedMap: new Map([solved('r1', 2, 300), solved('r3', 3, 200)]), solvedAreas: undefined },
    })
    expect(screen.getByTestId('group-summary')).toHaveTextContent('2 recipes · 5 machines')
    expect(screen.getByTestId('group-power')).toHaveTextContent('500.0kW')
    expect(screen.getByText('My Subfactory').closest('td')).toHaveAttribute('data-guide-levels', '2')
  })

  it('labels the chevron button with the state and the name', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    const chevron = screen.getByRole('button', { name: 'Expand My Subfactory' })
    expect(chevron).toHaveAttribute('aria-expanded', 'false')
  })

  it('stops growing the indent past the nesting limit', () => {
    const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: 'sp-123' }
    renderRow({ planNode: spNode, solvedNode: undefined, depth: 7 })
    expect(screen.getByText('sp-123').closest('td')).toHaveAttribute('data-guide-levels', '4')
  })

  it('disables "Wrap in subfactory…" with a reason when the row is already four groups deep', () => {
    const leaf: GameRecipeNode = { kind: 'game-recipe', id: 'leaf', recipeId: 'iron-plate', modules: [], byproductPolicy: {} }
    let inner = makeSubPlan('g4', 'g4', [leaf])
    for (let i = 3; i >= 1; i--) {
      inner = makeSubPlan(`g${i}`, `g${i}`, [{ kind: 'subplan', id: `h${i + 1}`, subPlanId: `g${i + 1}` }], [inner])
    }
    const block = makeEmptyBlock('Test')
    const root = { ...block.rootPlan, nodes: [{ kind: 'subplan', id: 'h1', subPlanId: 'g1' } as SubPlanNode], subPlans: [inner] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
    renderRow({ planNode: leaf, rootPlan: root, parentSubPlanId: 'g4', depth: 4 })
    fireEvent.contextMenu(getAllByTip('Iron Plate')[0])
    const wrap = screen.getByRole('menuitem', { name: 'Wrap in subfactory…' })
    expect(wrap).toBeDisabled()
    expect(wrap.closest('[data-tip]')).toHaveAttribute('data-tip', 'Cannot nest deeper than 4 levels')
  })

  it('shows no area marker for an organising sub-factory', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    expect(screen.queryByTestId('area-marker')).not.toBeInTheDocument()
  })

  describe('icon, count and band', () => {
    const unsolved = (id: string, machines: number): [string, SolvedNode] => [id, { ...solvedNode, recipeNodeId: id, machineCountCeil: machines, powerKw: 0 }]

    function renderGroup(child: SubPlan, opts: { isExpanded?: boolean; machines?: [string, number][] } = {}) {
      const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: child.id }
      const block = makeEmptyBlock('Test')
      const root = { ...block.rootPlan, nodes: [spNode], subPlans: [child] }
      useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
      useUiStore.setState({ selectedRow: null })
      renderRow({
        planNode: spNode,
        solvedNode: undefined,
        rootPlan: root,
        isExpanded: opts.isExpanded,
        areaView: { index: indexRecipeAreas(root), solvedMap: new Map((opts.machines ?? []).map(([id, n]) => unsolved(id, n))), solvedAreas: undefined },
      })
      return document.querySelector('tr[data-node-id="sp-node-1"]') as HTMLTableRowElement
    }

    it('puts a folder icon named Sub-factory before the name of a plain group, and an areas icon named Separate area before an area, with no Area tag', () => {
      renderGroup(makeSubPlan('sp-123', 'My Subfactory'))
      const folder = screen.getByRole('img', { name: 'Sub-factory' })
      expect(folder).toHaveAttribute('data-tip', '')
      expect(folder.querySelector('title')).toBeNull()
      expect(folder).toHaveClass('w-3', 'h-3', 'text-gray-400')
      expect(folder.compareDocumentPosition(screen.getByRole('button', { name: 'My Subfactory' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(screen.queryByRole('img', { name: 'Separate area' })).not.toBeInTheDocument()
      cleanup()
      renderGroup({ ...makeSubPlan('sp-123', 'My Subfactory'), area: true })
      expect(screen.getByRole('img', { name: 'Separate area' })).toHaveClass('w-3', 'h-3', 'text-gray-400')
      expect(screen.queryByRole('img', { name: 'Sub-factory' })).not.toBeInTheDocument()
      expect(screen.queryByText('Area')).not.toBeInTheDocument()
    })

    it('reads "N machines" when it equals the recipe count, else both counts', () => {
      renderGroup(makeSubPlan('sp-123', 'My Subfactory', [recipeNode('r1'), recipeNode('r2')]), { machines: [['r1', 1], ['r2', 1]] })
      expect(screen.getByTestId('group-summary')).toHaveTextContent(/^2 machines$/)
      cleanup()
      renderGroup(makeSubPlan('sp-123', 'My Subfactory', [recipeNode('r1'), recipeNode('r2')]), { machines: [['r1', 3], ['r2', 1]] })
      expect(screen.getByTestId('group-summary')).toHaveTextContent(/^2 recipes · 4 machines$/)
      cleanup()
      renderGroup(makeSubPlan('sp-123', 'My Subfactory', [recipeNode('r1')]), { machines: [['r1', 1]] })
      expect(screen.getByTestId('group-summary')).toHaveTextContent(/^1 machine$/)
    })

    it('bands only an open group: faint teal background, a hairline in every cell and a teal icon', () => {
      const row = renderGroup({ ...makeSubPlan('sp-123', 'My Subfactory'), area: true }, { isExpanded: true })
      expect(row).toHaveClass('bg-teal-400/5')
      expect(row).not.toHaveClass('bg-gray-800/30')
      for (const td of row.querySelectorAll(':scope > td')) expect(td.className).toContain('rgba(45,212,191,0.28)')
      expect(screen.getByRole('img', { name: 'Separate area' })).toHaveClass('text-teal-400')
      expect(screen.getByRole('img', { name: 'Separate area' })).not.toHaveClass('text-gray-400')
    })

    it('leaves a collapsed group with its gray tint, no hairline and a gray icon', () => {
      const row = renderGroup(makeSubPlan('sp-123', 'My Subfactory'), { isExpanded: false })
      expect(row).toHaveClass('bg-gray-800/30')
      expect(row).not.toHaveClass('bg-teal-400/5')
      for (const td of row.querySelectorAll(':scope > td')) expect(td.className).not.toContain('rgba(45,212,191,0.28)')
      expect(screen.getByRole('img', { name: 'Sub-factory' })).toHaveClass('text-gray-400')
    })

    it('draws no hairline on a selected open group, which keeps the selection tint, and keeps the teal icon', () => {
      const child = makeSubPlan('sp-123', 'My Subfactory')
      renderGroup(child, { isExpanded: true })
      cleanup()
      useUiStore.setState({ selectedRow: { blockId: useBlockStore.getState().blocks[0].id, nodeId: 'sp-node-1' } })
      const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: child.id }
      const root = useBlockStore.getState().blocks[0].rootPlan
      renderRow({ planNode: spNode, solvedNode: undefined, rootPlan: root, isExpanded: true })
      const row = document.querySelector('tr[data-node-id="sp-node-1"]')!
      expect(row).toHaveAttribute('data-selected', 'true')
      expect(row).toHaveClass('bg-[rgba(20,184,166,0.22)]')
      expect(row).not.toHaveClass('bg-teal-400/5')
      for (const td of row.querySelectorAll(':scope > td')) expect(td.className).not.toContain('rgba(45,212,191,0.28)')
      expect(screen.getByRole('img', { name: 'Sub-factory' })).toHaveClass('text-teal-400')
    })
  })

  it('"Rename subfactory…" opens a dialog with the current name and applies the trimmed answer', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename subfactory…' }))
    const input = screen.getByRole('textbox', { name: 'Subfactory name' })
    expect(input).toHaveValue('My Subfactory')
    fireEvent.change(input, { target: { value: '  Copper line  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    expect(rootPlan().subPlans[0].name).toBe('Copper line')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('clicks and right-clicks inside a row dialog do not reach the row', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename subfactory…' }))
    const selected = useUiStore.getState().selectedRow
    fireEvent.click(screen.getByRole('heading', { name: 'Rename subfactory' }))
    fireEvent.contextMenu(screen.getByRole('textbox', { name: 'Subfactory name' }))
    expect(useUiStore.getState().selectedRow).toBe(selected)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('cancelling the rename dialog keeps the name, and a blank name cannot be submitted', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename subfactory…' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Subfactory name' }), { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(rootPlan().subPlans[0].name).toBe('My Subfactory')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renames a nested sub-factory without touching its parent', () => {
    const inner = makeSubPlan('inner', 'Inner')
    const innerNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-inner', subPlanId: 'inner' }
    const outer = makeSubPlan('outer', 'My Subfactory', [innerNode], [inner])
    const spNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-1', subPlanId: 'outer' }
    const block = makeEmptyBlock('Test')
    const root = { ...block.rootPlan, nodes: [spNode], subPlans: [outer] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
    renderRow({ planNode: innerNode, solvedNode: undefined })
    fireEvent.contextMenu(screen.getByText('Inner').closest('td')!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename subfactory…' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Subfactory name' }), { target: { value: 'Renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    expect(rootPlan().subPlans[0].name).toBe('My Subfactory')
    expect(rootPlan().subPlans[0].subPlans[0].name).toBe('Renamed')
  })

  it('asks for confirmation when the sub-factory has contents, and respects the answer', () => {
    const nested = makeSubPlan('sp-inner', 'Inner', [recipeNode('r3')])
    const innerNode: SubPlanNode = { kind: 'subplan', id: 'sp-node-inner', subPlanId: 'sp-inner' }
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory', [recipeNode('r1'), innerNode], [nested]))

    // The badge counts recipes recursively, like the confirmation does.
    expect(screen.getByTestId('group-summary')).toHaveTextContent('2 recipes')

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove subfactory' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Remove subfactory "My Subfactory" and its 2 recipes and 1 nested subfactory?')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(rootPlan().subPlans).toHaveLength(1)
    expect(rootPlan().nodes).toHaveLength(1)

    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove subfactory' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(rootPlan().subPlans).toHaveLength(0)
    expect(rootPlan().nodes).toHaveLength(0)
  })

  it('Escape closes the menu and keeps the sub-factory', () => {
    setupSubfactory(makeSubPlan('sp-123', 'My Subfactory'))
    openMenu()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(rootPlan().subPlans).toHaveLength(1)
  })

  it('countSubPlanContents counts recipes and nested sub-factories at every depth', () => {
    const deepest = makeSubPlan('c', 'C', [recipeNode('r4')])
    const mid = makeSubPlan('b', 'B', [recipeNode('r2'), recipeNode('r3'), { kind: 'subplan', id: 'n-c', subPlanId: 'c' }], [deepest])
    const top = makeSubPlan('a', 'A', [recipeNode('r1'), { kind: 'subplan', id: 'n-b', subPlanId: 'b' }], [mid])
    expect(countSubPlanContents(top)).toEqual({ recipes: 4, subfactories: 2 })
    expect(countSubPlanContents(makeSubPlan('e', 'E'))).toEqual({ recipes: 0, subfactories: 0 })
  })

  describe('ingredient temperature', () => {
    const steamProps = { solvedNode: steamCrackingSolved, planNode: steamCrackingPlanNode }
    const tileByTitle = (prefix: string) =>
      screen.getByLabelText((t) => t.startsWith(prefix))

    it('shows the temperature range on the steam tile only', () => {
      renderRow(steamProps)
      expect(within(tileByTitle('Steam (')).getByTestId('item-tile-temperature')).toHaveTextContent('125–165°C')
      expect(within(tileByTitle('Water')).queryByTestId('item-tile-temperature'), 'water has no bounds').toBeNull()
    })

    it('puts the temperature in the tile title when ingredients are clickable', () => {
      renderRow({ ...steamProps, onIngredientClick: vi.fn() })
      expect(screen.getByLabelText(/^Steam \(125–165°C\) — Find producer recipe — \S+$/)).toBeInTheDocument()
      expect(screen.getByLabelText(/^Water — Find producer recipe — \S+$/)).toBeInTheDocument()
    })

    it('puts the temperature in the tile title without onIngredientClick', () => {
      renderRow(steamProps)
      expect(screen.getByLabelText(/^Steam \(125–165°C\) — \S+$/)).toBeInTheDocument()
    })

    it('renders no temperature badge for recipes without bounds', () => {
      renderRow()
      expect(screen.queryByTestId('item-tile-temperature')).toBeNull()
    })
  })

  describe('product temperature', () => {
    const boilerData = (): GameData => ({
      ...mockGameData,
      recipes: {
        ...mockGameData.recipes,
        'boiler-steam': {
          id: 'boiler-steam', name: 'Boiler', category: 'crafting', craftingTime: 1, ingredients: [],
          products: [{ itemId: 'steam', type: 'fluid', amount: 60, temperature: 165 }],
          madeIn: [], allowProductivity: false, hidden: false, mainProduct: 'steam',
        },
        'cogeneration': {
          id: 'cogeneration', name: 'Cogeneration', category: 'crafting', craftingTime: 1, ingredients: [],
          products: [
            { itemId: 'hydrogen', type: 'fluid', amount: 6 },
            { itemId: 'steam', type: 'fluid', amount: 3, temperature: 165 },
          ],
          madeIn: [], allowProductivity: false, hidden: false, mainProduct: 'hydrogen',
        },
      },
    }) as unknown as GameData
    const node = (id: string, recipeId: string): RecipeNode => ({ kind: 'game-recipe', id, recipeId, modules: [], byproductPolicy: {} })
    const solved = (id: string, outputRates: SolvedNode['outputRates']): SolvedNode => ({
      recipeNodeId: id, inputRates: {}, outputRates, throughput: 1, machineCountExact: 1, machineCountCeil: 1, powerKw: 0, beaconPowerKw: 0,
    })

    it('shows the explicit temperature on the product tile', () => {
      renderRow({ gameData: boilerData(), planNode: node('n-b', 'boiler-steam'), solvedNode: solved('n-b', { steam: 60 }) })
      const tile = screen.getByLabelText(/^Steam \(165°C\) — \S+$/)
      expect(within(tile).getByTestId('item-tile-temperature')).toHaveTextContent('165°C')
    })

    it('shows it on a byproduct tile and keeps the click hint in its title', () => {
      renderRow({ gameData: boilerData(), planNode: node('n-c', 'cogeneration'), solvedNode: solved('n-c', { hydrogen: 360, steam: 180 }) })
      const tile = screen.getByLabelText(/^Steam \(165°C\) — Set as primary/)
      expect(within(tile).getByTestId('item-tile-temperature')).toHaveTextContent('165°C')
    })

    it('shows no temperature for a product without an explicit one', () => {
      renderRow({ planNode: electrolysisPlanNode, solvedNode: electrolysisSolved })
      expect(screen.queryByTestId('item-tile-temperature')).toBeNull()
    })
  })
})

// ---------------------------------------------------------------------------
// Areas
// ---------------------------------------------------------------------------

describe('RecipeRow in a block with areas', () => {
  const MULTI_TITLE = 'Electrolysis: 15 buildings (13.6 exact) in 3 areas: 5 here, 5 Plastics, 5 Rocket fuel'
  const elec = (id: string): GameRecipeNode => ({ kind: 'game-recipe', id, recipeId: 'electrolysis', modules: [], byproductPolicy: {} })
  const iron = (id: string): GameRecipeNode => ({ kind: 'game-recipe', id, recipeId: 'iron-plate', modules: [], byproductPolicy: {} })
  const sp = (id: string, name: string, nodes: (GameRecipeNode | SubPlanNode)[], subPlans: SubPlan[] = [], area = true): SubPlan =>
    ({ id, name, nodes, subPlans, ...(area ? { area: true } : {}), createdAt: '', updatedAt: '' })
  const handleOf = (id: string, subPlanId: string): SubPlanNode => ({ kind: 'subplan', id, subPlanId })

  /** Root with electrolysis and areas P (electrolysis), F (electrolysis), C (iron in an organising group). */
  function areaBlock(areas = true): SubPlan {
    const g = sp('G', 'Group', [iron('c-c')], [], false)
    return {
      ...makeEmptyBlock('Test').rootPlan,
      id: 'root',
      nodes: [elec('e-root'), handleOf('h-P', 'P'), handleOf('h-F', 'F'), handleOf('h-C', 'C')],
      subPlans: [
        sp('P', 'Plastics', [elec('e-p')], [], areas),
        sp('F', 'Rocket fuel', [elec('e-f')], [], areas),
        sp('C', 'Chlorides', [handleOf('h-G', 'G')], [g], areas),
      ],
    }
  }

  const solvedOf = (id: string, extra: Partial<SolvedNode> = {}): SolvedNode =>
    ({ ...electrolysisSolved, recipeNodeId: id, machineCountCeil: 5, machineCountExact: id === 'e-root' ? 4.6 : id === 'e-p' ? 4.2 : 4.8, ...extra })

  function solvedMap(consumers = true) {
    return new Map<string, SolvedNode>([
      ['e-root', solvedOf('e-root')],
      ['e-p', solvedOf('e-p')],
      ['e-f', solvedOf('e-f')],
      ...(consumers ? [['c-c', { ...solvedNode, recipeNodeId: 'c-c', inputRates: { hydrogen: 45 } }] as const] : []),
    ])
  }

  function renderAreaRow(nodeId: string, extra: Partial<Parameters<typeof RecipeRow>[0]> = {}, opts: { areas?: boolean; consumers?: boolean; unsolved?: boolean } = {}) {
    const root = areaBlock(opts.areas ?? true)
    const block = makeEmptyBlock('Test')
    useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
    const map = opts.unsolved ? new Map<string, SolvedNode>() : solvedMap(opts.consumers ?? true)
    const planNode = [root, ...root.subPlans, ...root.subPlans.flatMap(s => s.subPlans)]
      .flatMap(p => p.nodes).find(n => n.id === nodeId)!
    return renderRow({
      planNode,
      solvedNode: map.get(nodeId),
      rootPlan: root,
      parentSubPlanId: root.id,
      areaView: { index: indexRecipeAreas(root), solvedMap: map, solvedAreas: undefined },
      ...extra,
    })
  }

  const openMenu = () => fireEvent.contextMenu(getAllByTip('Electrolysis')[0])
  const labels = () => screen.getAllByRole('menuitem').map(i => i.textContent)
  const planOf = (id: string) => findSubPlan(useBlockStore.getState().blocks[0].rootPlan, id)!

  beforeEach(() => {
    useUiStore.setState({ rateUnit: 'min', revealRowRequest: null })
  })

  it('shows the area count on a recipe built in several areas, with the split as tooltip', () => {
    renderAreaRow('e-root')
    const badge = screen.getByTestId('multi-area-badge')
    expect(badge.textContent).toBe('3')
    expectTip(badge, MULTI_TITLE)
    expect(screen.getByRole('img', { name: 'Built in 3 areas' })).toBe(badge)
  })

  it('lists Build also in… and Go to row in… in the row menu', () => {
    renderAreaRow('e-root')
    openMenu()
    expect(labels()).toEqual(
      ['Absorb byproduct', 'Feed absorbing rows', 'Pin rate', 'Wrap in subfactory…', 'Build also in…', 'Go to row in…', 'Remove recipe'],
    )
  })

  it('Build also in… offers the areas that use the product and adds a row to the one chosen', () => {
    renderAreaRow('e-root')
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Build also in…' }))
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(labels()).toEqual(['Chlorides · uses 45.0/m'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chlorides · uses 45.0/m' }))

    const nodes = planOf('C').nodes
    expect(nodes).toHaveLength(2)
    const added = nodes[1]
    expect(added.kind === 'game-recipe' && added.recipeId).toBe('electrolysis')
    expect(useUiStore.getState().revealRowRequest?.nodeId).toBe(added.id)
  })

  it('closes the area menu when a byproduct chip menu opens, and the reverse', () => {
    renderAreaRow('e-root', { onAddConsumer: vi.fn() })
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Build also in…' }))
    expect(labels()).toEqual(['Chlorides · uses 45.0/m'])
    fireEvent.contextMenu(screen.getByLabelText(/^Oxygen — Set as primary/))
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(labels()).toEqual(['Add consumer recipe…'])
    openMenu()
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(labels()).not.toContain('Add consumer recipe…')
    expect(labels()).toContain('Build also in…')
  })

  it('shows the consumption in the current rate unit', () => {
    useUiStore.setState({ rateUnit: 'sec' })
    renderAreaRow('e-root')
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Build also in…' }))
    expect(labels()).toEqual(['Chlorides · uses 0.75/s'])
  })

  it('disables Build also in… when no other area uses the product', () => {
    renderAreaRow('e-root', {}, { consumers: false })
    openMenu()
    const item = screen.getByRole('menuitem', { name: 'Build also in…' })
    expect(item).toBeDisabled()
    expect(item.closest('[data-tip]')).toHaveAttribute('data-tip', 'No other area uses Hydrogen without a row of this recipe')
  })

  it('says it is waiting for the solve, not that no area qualifies, before the block is solved', () => {
    renderAreaRow('e-root', {}, { unsolved: true })
    openMenu()
    const item = screen.getByRole('menuitem', { name: 'Build also in…' })
    expect(item).toBeDisabled()
    expect(item.closest('[data-tip]')).toHaveAttribute('data-tip', 'Waiting for the solve')
  })

  it('hides Go to row in… when no other row can be revealed', () => {
    // Area P has a row of the recipe but no handle in the table: counted by the badge, not revealable.
    const root: SubPlan = {
      ...makeEmptyBlock('Test').rootPlan,
      id: 'root',
      nodes: [elec('e-root')],
      subPlans: [sp('P', 'Plastics', [elec('e-p')], [], true)],
    }
    const block = makeEmptyBlock('Test')
    useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
    const map = solvedMap()
    renderRow({
      planNode: root.nodes.find(n => n.id === 'e-root')!,
      solvedNode: map.get('e-root'),
      rootPlan: root,
      parentSubPlanId: root.id,
      areaView: { index: indexRecipeAreas(root), solvedMap: map, solvedAreas: undefined },
    })
    expect(screen.getByTestId('multi-area-badge').textContent).toBe('2')
    openMenu()
    expect(labels()).not.toContain('Go to row in…')
  })

  it('Go to row in… lists the recipe\'s rows in the other areas and asks to reveal the one chosen', () => {
    renderAreaRow('e-root')
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Go to row in…' }))
    expect(labels()).toEqual(['Plastics · 5 buildings', 'Rocket fuel · 5 buildings'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rocket fuel · 5 buildings' }))
    expect(useUiStore.getState().revealRowRequest?.nodeId).toBe('e-f')
  })

  it('has no badge and no area menu items when no sub-factory is an area', () => {
    renderAreaRow('e-root', {}, { areas: false })
    expect(screen.queryByTestId('multi-area-badge')).not.toBeInTheDocument()
    openMenu()
    expect(labels()).toEqual(['Absorb byproduct', 'Feed absorbing rows', 'Pin rate', 'Wrap in subfactory…', 'Remove recipe'])
  })

  it('explains in a block with areas what the primary product decides, with no right-click hint', () => {
    renderAreaRow('e-root', { onAddConsumer: vi.fn() })
    expect(screen.getByLabelText(/^Oxygen — Set as primary/).getAttribute('aria-label')).toBe(
      'Oxygen — Set as primary; the primary product decides what this row builds for its area — 30.0/m',
    )
    expect(queryByTip(/click/i)).toBeNull()
  })

  it('keeps the plain primary-product tooltip without areas', () => {
    renderAreaRow('e-root', {}, { areas: false })
    expect(screen.getByLabelText(/^Oxygen — Set as primary — \S+$/)).toBeInTheDocument()
  })

  describe('Duplicate to… on a sub-factory row', () => {
    const openGroupMenu = (name: string) => fireEvent.contextMenu(screen.getByText(name).closest('td')!)

    it('offers Duplicate to… among the sub-factory actions', () => {
      renderAreaRow('h-P', { solvedNode: undefined })
      openGroupMenu('Plastics')
      expect(labels()).toEqual(['Rename subfactory…', 'Duplicate to…', 'Remove subfactory'])
      expect(screen.getByRole('menuitemcheckbox', { name: 'Separate area' })).toBeInTheDocument()
    })

    it('opens the list of areas, disabling the sub-factory itself, and copies into the one chosen', () => {
      renderAreaRow('h-P', { solvedNode: undefined })
      openGroupMenu('Plastics')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate to…' }))
      expect(screen.getAllByRole('menu')).toHaveLength(1)
      expect(labels()).toEqual(['Top level', 'Plastics', 'Rocket fuel', 'Chlorides'])
      const self = screen.getByRole('menuitem', { name: 'Plastics' })
      expect(self).toBeDisabled()
      expect(self.closest('[data-tip]')).toHaveAttribute('data-tip', 'Cannot copy a subfactory into itself')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rocket fuel' }))

      const target = planOf('F')
      expect(target.subPlans[0].name).toBe('Plastics (copy)')
      expect(target.subPlans[0].area).toBe(true)
      expect(useUiStore.getState().revealRowRequest?.nodeId).toBe(target.nodes[1].id)
    })

    it('disables an area that already has a row of one of the recipes', () => {
      renderAreaRow('h-G', { solvedNode: undefined, parentSubPlanId: 'C' })
      openGroupMenu('Group')
      fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate to…' }))
      const chlorides = screen.getByRole('menuitem', { name: 'Chlorides' })
      expect(chlorides).toBeDisabled()
      expect(chlorides.closest('[data-tip]')).toHaveAttribute('data-tip', 'Already has a row of Iron Plate')
    })

    it('disables the entry when every area already has a row of one of the recipes', () => {
      const g = sp('G', 'Group', [iron('g-i')], [], false)
      const p = sp('P', 'Plastics', [iron('p-i')])
      const root: SubPlan = {
        ...makeEmptyBlock('Test').rootPlan,
        id: 'root',
        nodes: [handleOf('h-G', 'G'), handleOf('h-P', 'P')],
        subPlans: [g, p],
      }
      const block = makeEmptyBlock('Test')
      useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
      renderRow({
        planNode: root.nodes[0],
        solvedNode: undefined,
        rootPlan: root,
        parentSubPlanId: root.id,
        areaView: { index: indexRecipeAreas(root), solvedMap: new Map(), solvedAreas: undefined },
      })
      openGroupMenu('Group')
      const item = screen.getByRole('menuitem', { name: 'Duplicate to…' })
      expect(item).toBeDisabled()
      expect(item.closest('[data-tip]')).toHaveAttribute('data-tip', 'Every area already has a row of one of its recipes')
    })

    it('uses a neutral tooltip when some areas are disabled only for being inside the source', () => {
      const t = sp('T', 'Inner', [elec('t-e')])
      const s = sp('S', 'Group', [iron('s-i'), handleOf('h-T', 'T')], [t], false)
      const root: SubPlan = {
        ...makeEmptyBlock('Test').rootPlan,
        id: 'root',
        nodes: [handleOf('h-S', 'S')],
        subPlans: [s],
      }
      const block = makeEmptyBlock('Test')
      useBlockStore.setState({ blocks: [{ ...block, rootPlan: root }], activeBlockId: block.id, history: {} })
      renderRow({
        planNode: root.nodes[0],
        solvedNode: undefined,
        rootPlan: root,
        parentSubPlanId: root.id,
        areaView: { index: indexRecipeAreas(root), solvedMap: new Map(), solvedAreas: undefined },
      })
      openGroupMenu('Group')
      const item = screen.getByRole('menuitem', { name: 'Duplicate to…' })
      expect(item).toBeDisabled()
      expect(item.closest('[data-tip]')).toHaveAttribute('data-tip', 'No area can take a copy of this subfactory')
    })
  })

  describe('collapsed area rows', () => {
    const flow = (itemId: string, rate: number, boundary = false) => ({ itemId, rate, boundary })
    const areaOf = (receives: ReturnType<typeof flow>[], sends: ReturnType<typeof flow>[]) => ({ areaId: 'P', receives, sends })
    function renderAreaHandle(solvedArea: ReturnType<typeof areaOf>, extra: Partial<Parameters<typeof RecipeRow>[0]> = {}) {
      return renderAreaRow('h-P', {
        solvedNode: undefined,
        areaView: { index: indexRecipeAreas(areaBlock()), solvedMap: solvedMap(), solvedAreas: [solvedArea] },
        ...extra,
      })
    }

    it('shows what the area receives and sends as display-only chips', () => {
      renderAreaHandle(areaOf([flow('water', 60, true)], [flow('hydrogen', 30)]))
      const inCell = screen.getByTestId('area-chips-in')
      const outCell = screen.getByTestId('area-chips-out')
      const received = inCell.querySelector('[data-item-id="water"][data-direction="receives"]')!
      expect(received.tagName).toBe('SPAN')
      expect(outCell.querySelector('[data-item-id="hydrogen"][data-direction="sends"]')).not.toBeNull()
      expect(within(inCell).queryAllByRole('button')).toHaveLength(0)
      expect(within(outCell).queryAllByRole('button')).toHaveLength(0)
    })

    it('names the other end of each chip from the routes, and keeps the boundary text without them', () => {
      const areaView = (areaRoutes?: { itemId: string; from?: string; to?: string; rate: number }[]) => ({
        index: indexRecipeAreas(areaBlock()),
        solvedMap: solvedMap(),
        solvedAreas: [areaOf([flow('water', 60, true)], [flow('hydrogen', 30)])],
        areaRoutes,
      })
      const { unmount } = renderAreaRow('h-P', {
        solvedNode: undefined,
        areaView: areaView([
          { itemId: 'water', to: 'P', rate: 60 },
          { itemId: 'hydrogen', from: 'P', to: 'root', rate: 30 },
        ]),
      })
      expect(screen.getByTestId('area-chips-in').querySelector('[data-item-id="water"]')!.getAttribute('aria-label')).toContain('from outside the block')
      expect(screen.getByTestId('area-chips-out').querySelector('[data-item-id="hydrogen"]')!.getAttribute('aria-label')).toContain('to the rest of the block')
      unmount()
      renderAreaRow('h-P', { solvedNode: undefined, areaView: areaView() })
      expect(screen.getByTestId('area-chips-in').querySelector('[data-item-id="water"]')!.getAttribute('aria-label')).toBe('Water: 60.0/m — from outside the block')
    })

    it('puts the name across three columns, sends under Products and Byproducts and receives under Ingredients', () => {
      renderAreaHandle(areaOf([flow('water', 60, true)], [flow('hydrogen', 30)]))
      const row = screen.getByTestId('area-chips-out').closest('tr')!
      const cells = row.querySelectorAll(':scope > td')
      expect(cells).toHaveLength(5)
      expect(cells[1]).toHaveAttribute('colspan', '3')
      expect(cells[2]).toHaveAttribute('colspan', '2')
      expect(cells[2]).toContainElement(screen.getByTestId('area-chips-out'))
      expect(cells[3]).toContainElement(screen.getByTestId('area-chips-in'))
      expect(cells[4]).toHaveClass('text-right')
    })

    it('labels the chip groups Receives and Sends', () => {
      renderAreaHandle(areaOf([flow('water', 60)], [flow('hydrogen', 30)]))
      expect(screen.getByRole('group', { name: 'Receives' })).toBe(screen.getByTestId('area-chips-in'))
      expect(screen.getByRole('group', { name: 'Sends' })).toBe(screen.getByTestId('area-chips-out'))
    })

    it('opens the row menu from a chip and from the cell around the chips', () => {
      renderAreaHandle(areaOf([flow('water', 60)], [flow('hydrogen', 30)]))
      const chip = screen.getByTestId('area-chips-in').querySelector('[data-item-id="water"]')!
      fireEvent.contextMenu(chip)
      expect(screen.getByRole('menuitem', { name: 'Remove subfactory' })).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })
      const cells = screen.getByTestId('area-chips-out').closest('tr')!.querySelectorAll(':scope > td')
      fireEvent.contextMenu(cells[2])
      expect(screen.getByRole('menuitem', { name: 'Remove subfactory' })).toBeInTheDocument()
    })

    it('keeps showing the chips on an expanded area', () => {
      renderAreaHandle(areaOf([flow('water', 60)], [flow('hydrogen', 30)]), { isExpanded: true })
      expect(screen.getByTestId('area-chips-in').querySelector('[data-item-id="water"]')).not.toBeNull()
      expect(screen.getByTestId('area-chips-out').querySelector('[data-item-id="hydrogen"]')).not.toBeNull()
    })

    it('shows no chips on an organising sub-factory', () => {
      const root = areaBlock(false)
      renderAreaRow('h-P', {
        solvedNode: undefined,
        areaView: { index: indexRecipeAreas(root), solvedMap: solvedMap(), solvedAreas: [areaOf([flow('water', 60)], [])] },
      }, { areas: false })
      expect(screen.queryByTestId('area-chips-in')).not.toBeInTheDocument()
      expect(screen.queryByTestId('area-chips-out')).not.toBeInTheDocument()
    })

    it('caps receives at sixteen chips and lists the rest in a +N', () => {
      const ids = Array.from({ length: 18 }, (_, i) => `r${i}`)
      renderAreaHandle(areaOf(ids.map((id, i) => flow(id, 100 - i)), []))
      const chips = screen.getByTestId('area-chips-in')
      expect(chips.querySelectorAll('[data-direction="receives"]')).toHaveLength(16)
      const more = screen.getByTestId('area-chips-more')
      expect(more.textContent).toBe('+2')
      expect(more.tagName).toBe('BUTTON')
      expect(more).not.toHaveAttribute('title')
      fireEvent.focus(more)
      const popup = screen.getByRole('tooltip')
      expect(popup.querySelector('[data-item-id="r16"]')).not.toBeNull()
      expect(popup.querySelector('[data-item-id="r17"]')).not.toBeNull()
      expect(popup.querySelector('[data-item-id="r15"]')).toBeNull()
    })

    it('caps sends at eight chips and lists the rest in the same way', () => {
      const ids = Array.from({ length: 9 }, (_, i) => `s${i}`)
      renderAreaHandle(areaOf([], ids.map((id, i) => flow(id, 60 - i))))
      expect(screen.getByTestId('area-chips-out').querySelectorAll('[data-direction="sends"]')).toHaveLength(8)
      const more = screen.getByTestId('area-chips-more')
      expect(more.textContent).toBe('+1')
      fireEvent.focus(more)
      const popup = screen.getByRole('tooltip')
      expect(popup.getAttribute('data-direction')).toBe('sends')
      expect(popup.querySelectorAll('[data-testid="area-chips-line"]')).toHaveLength(1)
      expect(popup.querySelector('[data-item-id="s8"]')).not.toBeNull()
    })

    describe('on one line', () => {
      const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
      // A box `widthPx` wide: the chips line is measured against it (happy-dom has no layout).
      function withLineWidth(widthPx: number) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => widthPx })
      }
      afterEach(() => { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth })

      it('shows the chips that fit on the line, one fewer than fits, and the rest behind the +N', () => {
        withLineWidth(5 * 38 - 6) // five chips per line
        renderAreaHandle(areaOf(ids('r', 8).map(id => flow(id, 60)), ids('s', 7).map(id => flow(id, 60))))
        const sends = screen.getByTestId('area-chips-out')
        const receives = screen.getByTestId('area-chips-in')
        expect(sends.querySelectorAll('[data-direction="sends"]')).toHaveLength(4)
        expect(receives.querySelectorAll('[data-direction="receives"]')).toHaveLength(4)
        expect(within(sends).getByTestId('area-chips-more')).toHaveTextContent('+3')
        expect(within(receives).getByTestId('area-chips-more')).toHaveTextContent('+4')
        expect(sends).toHaveClass('flex-nowrap')
        expect(receives).toHaveClass('flex-nowrap')
      })

      it('shows every chip, and no +N, when they all fit', () => {
        withLineWidth(5 * 38 - 6)
        renderAreaHandle(areaOf(ids('r', 5).map(id => flow(id, 60)), ids('s', 2).map(id => flow(id, 60))))
        expect(screen.getByTestId('area-chips-in').querySelectorAll('[data-direction="receives"]')).toHaveLength(5)
        expect(screen.getByTestId('area-chips-out').querySelectorAll('[data-direction="sends"]')).toHaveLength(2)
        expect(screen.queryByTestId('area-chips-more')).not.toBeInTheDocument()
      })

      it('lists in the popup every item the line does not show, "Also sends" and "Also receives" as before', () => {
        withLineWidth(3 * 38 - 6)
        renderAreaHandle(areaOf([], ids('s', 5).map(id => flow(id, 60))))
        const more = screen.getByTestId('area-chips-more')
        expect(more).toHaveAttribute('aria-label', '3 more sent items')
        fireEvent.focus(more)
        const popup = screen.getByRole('tooltip')
        expect(popup).toHaveTextContent('Also sends')
        expect(Array.from(popup.querySelectorAll('[data-testid="area-chips-line"]')).map(e => e.getAttribute('data-item-id'))).toEqual(['s2', 's3', 's4'])
      })

      it('keeps the caps of eight and sixteen on a wide line', () => {
        withLineWidth(40 * 38)
        renderAreaHandle(areaOf(ids('r', 18).map(id => flow(id, 60)), ids('s', 9).map(id => flow(id, 60))))
        expect(screen.getByTestId('area-chips-in').querySelectorAll('[data-direction="receives"]')).toHaveLength(16)
        expect(screen.getByTestId('area-chips-out').querySelectorAll('[data-direction="sends"]')).toHaveLength(8)
      })

      it('left-aligns both groups, and lets the sent chips use the 28px the received ones are indented by', () => {
        renderAreaHandle(areaOf([flow('water', 60)], [flow('hydrogen', 30)]))
        const out = screen.getByTestId('area-chips-out')
        const into = screen.getByTestId('area-chips-in')
        expect(out).toHaveClass('justify-start')
        expect(into).toHaveClass('justify-start')
        expect(out.style.marginRight).toBe('-28px')
        expect(into.closest('td')!.style.paddingLeft).toBe('36px')
      })
    })
  })

  it('flags a highlighted row and gives every row its node id', () => {
    const { container } = renderAreaRow('e-root', { isHighlighted: true })
    const tr = container.querySelector('tr')!
    expect(tr).toHaveAttribute('data-highlighted', 'true')
    expect(tr).toHaveAttribute('data-node-id', 'e-root')
  })

  it('does not flag a row that is not highlighted', () => {
    const { container } = renderAreaRow('e-root')
    expect(container.querySelector('tr')).not.toHaveAttribute('data-highlighted')
  })
})

describe('RecipeRow — burner fuel', () => {
  const smeltNode: GameRecipeNode = {
    kind: 'game-recipe', id: 'node-f', recipeId: 'iron-plate', modules: [], byproductPolicy: {},
  }
  const burning: SolvedNode = {
    ...solvedNode, recipeNodeId: 'node-f', inputRates: { 'iron-ore': 120, coal: 2.7 }, powerKw: 0, fuelItemId: 'coal',
  }

  it('marks the fuel among the ingredients and shows no electricity tile', () => {
    renderRow({ planNode: smeltNode, solvedNode: burning, onIngredientClick: () => {} })
    const fuel = document.querySelector('[data-fuel="true"]')
    expect(fuel).not.toBeNull()
    expect(fuel).toHaveAttribute('data-variant', 'ingredient')
    expect(fuel).toHaveAttribute('aria-label', expect.stringMatching(/^Fuel: coal — Find producer recipe — \S+$/))
    expect(document.querySelectorAll('[data-fuel]')).toHaveLength(1)
    expect(screen.queryByTestId('row-power')).toBeNull()
  })

  it('splits the Power tooltip from the solver\'s beacon power, and shows only the beacons for a burner row', () => {
    renderRow({ planNode: smeltNode, solvedNode: { ...solvedNode, powerKw: 180, beaconPowerKw: 60 } })
    expect(screen.getByTestId('row-power')).toHaveAttribute('data-tip', 'Machines 120.0kW · Beacons 60.0kW')
  })

  it('shows only the beacon figure when the machine part is zero', () => {
    renderRow({ planNode: smeltNode, solvedNode: { ...solvedNode, powerKw: 60, beaconPowerKw: 60 } })
    expect(screen.getByTestId('row-power')).toHaveAttribute('data-tip', 'Beacons 60.0kW')
  })

  it('has no Power tooltip without beacon power', () => {
    renderRow({ planNode: smeltNode, solvedNode })
    expect(screen.getByTestId('row-power')).not.toHaveAttribute('data-tip')
  })

  it('has no fuel marker for a row without fuel', () => {
    renderRow({ planNode: smeltNode, solvedNode })
    expect(document.querySelector('[data-fuel]')).toBeNull()
    expect(screen.getByTestId('row-power')).toBeInTheDocument()
  })
})

describe('RecipeRow — selection', () => {
  const selected = () => useUiStore.getState().selectedRow
  const blockId = () => useBlockStore.getState().blocks[0].id

  beforeEach(() => {
    useUiStore.setState({ selectedRow: null })
  })

  it('selects the row when a non-control part of it is clicked, and marks it', () => {
    renderRow()
    const row = document.querySelector('tr[data-node-id="node-1"]')!
    expect(row).not.toHaveAttribute('data-selected')
    fireEvent.click(screen.getByTestId('row-power'))
    expect(selected()).toEqual({ blockId: blockId(), nodeId: 'node-1' })
    expect(row).toHaveAttribute('data-selected', 'true')
  })

  it('selects the row from the recipe icon and name button', () => {
    renderRow()
    fireEvent.click(screen.getByRole('button', { name: /Iron Plate/ }))
    expect(selected()?.nodeId).toBe('node-1')
    expect(screen.getByRole('button', { name: /Iron Plate/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens the machine picker from the machine chip without selecting the row', () => {
    renderRow()
    fireEvent.click(screen.getByTestId('machine-count').closest('button')!)
    expect(screen.getByTestId('picker')).toBeInTheDocument()
    expect(selected()).toBeNull()
  })

  it('selects the row and highlights the Beacons section from a filled beacon chip', () => {
    renderRow({ planNode: { ...ironPlateRecipeNode, beaconConfigs: [{ modules: [{ moduleId: 'speed-3', count: 2 }], beaconCount: 4, modulesPerBeacon: 2, distributionEfficiency: 0.5 }] } })
    fireEvent.click(screen.getByLabelText('Edit beacon'))
    expect(selected()?.nodeId).toBe('node-1')
    expect(useUiStore.getState().panelHighlight?.section).toBe('beacons')
  })

  it('shows a +1 badge on the beacon chip for a second configuration', () => {
    const cfg = { modules: [{ moduleId: 'speed-3', count: 2 }], beaconCount: 4, modulesPerBeacon: 2, distributionEfficiency: 0.5 }
    renderRow({ planNode: { ...ironPlateRecipeNode, beaconConfigs: [cfg, { ...cfg, beaconCount: 2 }] } })
    expect(screen.getByTestId('chip-more')).toHaveTextContent('+1')
  })

  it('does not select the row when a control inside it is clicked', () => {
    renderRow({ isFirst: false, onIngredientClick: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }))
    expect(selected()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Iron Ore/ }))
    expect(selected()).toBeNull()
  })

  it('selects a group row anywhere but its chevron', () => {
    const planNode: SubPlanNode = { kind: 'subplan', id: 'sp-node', subPlanId: 'sp-1' }
    const block = useBlockStore.getState().blocks[0]
    const sub: SubPlan = { id: 'sp-1', name: 'Group', nodes: [], subPlans: [], createdAt: '', updatedAt: '' } as unknown as SubPlan
    const rootPlan = { ...block.rootPlan, nodes: [planNode], subPlans: [sub] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }] })
    renderRow({ planNode, rootPlan, solvedNode: undefined, parentSubPlanId: rootPlan.id })
    fireEvent.click(screen.getByRole('button', { name: 'Expand Group' }))
    expect(selected()).toBeNull()
    fireEvent.click(screen.getByTestId('group-summary'))
    expect(selected()).toEqual({ blockId: blockId(), nodeId: 'sp-node' })
    expect(document.querySelector('tr[data-node-id="sp-node"]')).toHaveAttribute('data-selected', 'true')
  })

  it('selects a group from its name button, a real button with aria-pressed', () => {
    const planNode: SubPlanNode = { kind: 'subplan', id: 'sp-node', subPlanId: 'sp-1' }
    const block = useBlockStore.getState().blocks[0]
    const sub: SubPlan = { id: 'sp-1', name: 'Group', nodes: [], subPlans: [], createdAt: '', updatedAt: '' } as unknown as SubPlan
    const rootPlan = { ...block.rootPlan, nodes: [planNode], subPlans: [sub] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }] })
    renderRow({ planNode, rootPlan, solvedNode: undefined, parentSubPlanId: rootPlan.id })
    const name = screen.getByRole('button', { name: 'Group' })
    expect(name).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(name)
    expect(selected()).toEqual({ blockId: blockId(), nodeId: 'sp-node' })
    expect(screen.getByRole('button', { name: 'Group' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('draws a selected recipe row with the strong tint, an outline, no hover tint and a white bold name', () => {
    renderRow()
    const row = document.querySelector('tr[data-node-id="node-1"]')!
    expect(row.className).toContain('hover:bg-gray-800/40')
    expect(row.className).not.toContain('outline')
    fireEvent.click(screen.getByTestId('row-power'))
    expect(row.className).toContain('bg-[rgba(20,184,166,0.22)]')
    expect(row.className).toContain('outline-[rgba(45,212,191,0.65)]')
    expect(row.className).not.toContain('hover:bg-gray-800/40')
    expect(screen.getByTestId('recipe-name').className).toMatch(/text-white.*font-bold/)
    expect(row.querySelector('td')).toHaveStyle({ boxShadow: 'inset 3px 0 0 #2dd4bf' })
  })

  it('draws a selected group row the same way, in place of its depth tint', () => {
    const planNode: SubPlanNode = { kind: 'subplan', id: 'sp-node', subPlanId: 'sp-1' }
    const block = useBlockStore.getState().blocks[0]
    const sub: SubPlan = { id: 'sp-1', name: 'Group', nodes: [], subPlans: [], createdAt: '', updatedAt: '' } as unknown as SubPlan
    const rootPlan = { ...block.rootPlan, nodes: [planNode], subPlans: [sub] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }] })
    renderRow({ planNode, rootPlan, solvedNode: undefined, parentSubPlanId: rootPlan.id })
    const row = document.querySelector('tr[data-node-id="sp-node"]')!
    const tint = groupRowTint(0)
    expect(row.className).toContain(tint)
    fireEvent.click(screen.getByRole('button', { name: 'Group' }))
    expect(row.className).not.toContain(tint)
    expect(row.className).toContain('bg-[rgba(20,184,166,0.22)]')
    expect(row.className).toContain('outline-[rgba(45,212,191,0.65)]')
    expect(screen.getByRole('button', { name: 'Group' }).className).toMatch(/text-white.*font-bold/)
  })

  it('lets the flash of a revealed row replace the selection tint and outline instead of stacking with them', () => {
    renderRow({ isHighlighted: true })
    fireEvent.click(screen.getByTestId('row-power'))
    const row = document.querySelector('tr[data-node-id="node-1"]')!
    expect(row).toHaveAttribute('data-selected', 'true')
    expect(row.className).toContain('bg-teal-900/40')
    expect(row.className).toContain('outline-teal-400')
    expect(row.className).not.toContain('bg-[rgba(20,184,166,0.22)]')
    expect(row.className).not.toContain('outline-[rgba(45,212,191,0.65)]')
  })

  it('lets the drop-into-group cue replace the selection outline of a selected group row', () => {
    const planNode: SubPlanNode = { kind: 'subplan', id: 'sp-node', subPlanId: 'sp-1' }
    const block = useBlockStore.getState().blocks[0]
    const sub: SubPlan = { id: 'sp-1', name: 'Group', nodes: [], subPlans: [], createdAt: '', updatedAt: '' } as unknown as SubPlan
    const rootPlan = { ...block.rootPlan, nodes: [ironPlateRecipeNode, planNode], subPlans: [sub] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }] })
    const common = { isFirst: false, isLast: false, depth: 0, gameData: mockGameData, rootPlan, parentSubPlanId: rootPlan.id }
    render(
      <RecipeDndProvider>
        <table>
          <tbody>
            <RecipeRow {...common} solvedNode={solvedNode} planNode={ironPlateRecipeNode} nodeIndex={0} />
            <RecipeRow {...common} solvedNode={undefined} planNode={planNode} nodeIndex={1} />
          </tbody>
        </table>
      </RecipeDndProvider>,
    )
    const groupRow = document.querySelector('tr[data-node-id="sp-node"]')!
    fireEvent.click(screen.getByRole('button', { name: 'Group' }))
    expect(groupRow.className).toContain('outline-[rgba(45,212,191,0.65)]')

    const dataTransfer = { effectAllowed: 'none', dropEffect: 'none' }
    fireEvent.dragStart(document.querySelector('tr[data-node-id="node-1"]')!, { dataTransfer })
    fireEvent.dragOver(groupRow, { dataTransfer })
    expect(groupRow.className).toContain('outline-blue-500')
    expect(groupRow.className).not.toContain('outline-[rgba(45,212,191,0.65)]')
    expect(groupRow.className).not.toContain('-outline-offset-1')
    expect(groupRow.className).toContain('bg-[rgba(20,184,166,0.22)]')
  })
})

describe('RecipeRow on a narrow screen', () => {
  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
  const rates = (list: string[]) => Object.fromEntries(list.map(id => [id, 60]))

  // Below 768px: the media query "(min-width: 768px)" does not match.
  function narrowScreen(narrow = true) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: !narrow, media: query, addEventListener: () => {}, removeEventListener: () => {},
    }))
  }
  // A box `widthPx` wide: the chips of a column are counted against it (happy-dom has no layout).
  function withLineWidth(widthPx: number) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => widthPx })
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  })

  const busy: SolvedNode = { ...solvedNode, inputRates: rates(ids('i', 7)), outputRates: { 'iron-plate': 60, ...rates(ids('b', 5)) } }
  const tr = () => document.querySelector('tr[data-node-id="node-1"]') as HTMLTableRowElement
  const dialog = (name: string) => screen.queryByRole('dialog', { name })

  it('has no Machine and Beacons cells, and holds those chips under the recipe name, in a row of one fixed height', () => {
    narrowScreen()
    renderRow()
    expect(tr().cells).toHaveLength(6)
    expect(tr()).toHaveClass('h-[73px]')
    const stack = within(tr().cells[1]).getByTestId('row-machine-stack')
    expect(within(stack).getByTestId('machine-chip')).toBeInTheDocument()
    expect(within(stack).getByLabelText('Add beacon')).toBeInTheDocument()
  })

  it('keeps all eight cells, and the usual row height, from 768px', () => {
    narrowScreen(false)
    renderRow()
    expect(tr().cells).toHaveLength(8)
    expect(tr()).not.toHaveClass('h-[73px]')
    expect(screen.queryByTestId('row-machine-stack')).not.toBeInTheDocument()
  })

  it('shows one fewer chip than two lines hold, and a +N that opens the rest as a list next to it', () => {
    narrowScreen()
    withLineWidth(2 * 38 - 6) // two chips per line
    renderRow({ solvedNode: busy })
    const byproducts = tr().cells[3]
    const ingredients = tr().cells[4]
    // 5 byproducts and 7 ingredients do not fit in 2 lines of 2: 3 chips and the +N.
    expect(byproducts.querySelectorAll('[data-variant="byproduct"]')).toHaveLength(3)
    expect(ingredients.querySelectorAll('[data-variant="ingredient"]')).toHaveLength(3)
    const more = within(ingredients).getByRole('button', { name: '4 more ingredients' })
    expect(more).toHaveTextContent('+4')
    expect(within(byproducts).getByRole('button', { name: '2 more byproducts' })).toHaveTextContent('+2')

    expect(dialog('More ingredients')).toBeNull()
    fireEvent.click(more)
    const list = screen.getByRole('dialog', { name: 'More ingredients' })
    expect(Array.from(list.querySelectorAll('[data-variant="ingredient"]'))).toHaveLength(4)
    expect(list).toHaveTextContent('i3')
    expect(list).toHaveTextContent('i6')
    expect(more).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(within(list).getByRole('button', { name: 'Close' }))
    expect(dialog('More ingredients')).toBeNull()
    fireEvent.click(more)
    expect(dialog('More ingredients')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(dialog('More ingredients')).toBeNull()
  })

  describe('the hidden chips in the list keep the actions the visible ones have', () => {
    beforeEach(() => { useUiStore.setState({ selectedRow: null }) })
    function open(name: 'More ingredients' | 'More byproducts', props: Partial<Parameters<typeof RecipeRow>[0]> = {}) {
      narrowScreen()
      withLineWidth(2 * 38 - 6)
      renderRow({ solvedNode: busy, ...props })
      const more = screen.getByRole('button', { name: name === 'More ingredients' ? '4 more ingredients' : '2 more byproducts' })
      fireEvent.click(more)
      return { more, list: screen.getByRole('dialog', { name }) }
    }

    it('finds the producer of a hidden ingredient, names the exact rate, and closes the list', () => {
      const onIngredientClick = vi.fn()
      const { list } = open('More ingredients', { onIngredientClick })
      const rootId = useBlockStore.getState().blocks[0].rootPlan.id
      const chip = within(list).getByLabelText(/^i3 — Find producer recipe — 60/)
      fireEvent.click(chip)
      expect(onIngredientClick).toHaveBeenCalledWith('i3', rootId)
      expect(dialog('More ingredients')).toBeNull()
      // Pressing a chip is not a press on the row.
      expect(useUiStore.getState().selectedRow).toBeNull()
    })

    it('toggles the policy of a hidden byproduct (a single-output recipe) and closes the list', () => {
      const { list } = open('More byproducts')
      fireEvent.click(within(list).getByLabelText(/^b4 — feed-back/))
      expect(useBlockStore.getState().blocks[0].rootPlan.nodes[0]).toMatchObject({ byproductPolicy: { b4: 'discard' } })
      expect(dialog('More byproducts')).toBeNull()
    })

    it('opens the byproduct menu from a hidden byproduct, closing the list that would lie over it', () => {
      const onAddConsumer = vi.fn()
      const { list } = open('More byproducts', { onAddConsumer })
      const rootId = useBlockStore.getState().blocks[0].rootPlan.id
      fireEvent.contextMenu(within(list).getByLabelText(/^b4 — feed-back/))
      expect(dialog('More byproducts')).toBeNull()
      fireEvent.click(screen.getByRole('menuitem', { name: 'Add consumer recipe…' }))
      expect(onAddConsumer).toHaveBeenCalledWith('b4', rootId)
    })

    it('opens the Comes from menu from a hidden ingredient, closing the list that would lie over it, and not the row menu', () => {
      const { list } = open('More ingredients', { onIngredientClick: vi.fn() })
      fireEvent.contextMenu(within(list).getByLabelText(/^i3 — Find producer recipe/))
      expect(dialog('More ingredients')).toBeNull()
      expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Comes from…'])
    })

    it('marks the fuel among the hidden ingredients', () => {
      narrowScreen()
      withLineWidth(2 * 38 - 6)
      renderRow({ solvedNode: { ...busy, fuelItemId: 'i5' } })
      fireEvent.click(screen.getByRole('button', { name: '4 more ingredients' }))
      const list = screen.getByRole('dialog', { name: 'More ingredients' })
      expect(within(list).getByLabelText(/^Fuel: i5/).closest('[data-fuel="true"]')).not.toBeNull()
    })
  })

  describe('focus', () => {
    function open() {
      narrowScreen()
      withLineWidth(2 * 38 - 6)
      renderRow({ solvedNode: busy })
      const more = screen.getByRole('button', { name: '4 more ingredients' })
      fireEvent.click(more)
      return { more, list: screen.getByRole('dialog', { name: 'More ingredients' }) }
    }

    it('moves into the dialog when it opens, and the button names it', () => {
      const { more, list } = open()
      expect(list).toHaveFocus()
      expect(more).toHaveAttribute('aria-controls', list.id)
      expect(list.id).not.toBe('')
    })

    it('goes back to the button when Escape, Close or the button itself closes the dialog', () => {
      const { more, list } = open()
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(dialog('More ingredients')).toBeNull()
      expect(more).toHaveFocus()
      expect(more).not.toHaveAttribute('aria-controls')

      fireEvent.click(more)
      fireEvent.click(within(screen.getByRole('dialog', { name: 'More ingredients' })).getByRole('button', { name: 'Close' }))
      expect(dialog('More ingredients')).toBeNull()
      expect(more).toHaveFocus()
      expect(list.isConnected).toBe(false)
    })

    it('closes when focus moves to something else, and leaves it there', () => {
      const { list } = open()
      const elsewhere = document.createElement('button')
      document.body.appendChild(elsewhere)
      // What a Tab past the dialog does: focusout from it, with the element that gets focus as the related target.
      fireEvent.focusOut(list, { relatedTarget: elsewhere })
      expect(dialog('More ingredients')).toBeNull()
      expect(document.activeElement).not.toBe(list)
      elsewhere.remove()
      expect(list.isConnected).toBe(false)
    })

    it('stays open while focus moves inside it', () => {
      const { list } = open()
      fireEvent.focusOut(list, { relatedTarget: within(list).getByRole('button', { name: 'Close' }) })
      expect(dialog('More ingredients')).not.toBeNull()
      // And a focusout that names no target (the window, a press on the page) leaves the other dismissals to decide.
      fireEvent.focusOut(list, { relatedTarget: null })
      expect(dialog('More ingredients')).not.toBeNull()
    })
  })

  it('shows every chip, and no +N, when two lines hold them all', () => {
    narrowScreen()
    withLineWidth(2 * 38 - 6)
    renderRow({ solvedNode: { ...busy, inputRates: rates(ids('i', 4)), outputRates: { 'iron-plate': 60, ...rates(ids('b', 2)) } } })
    expect(tr().cells[4].querySelectorAll('[data-variant="ingredient"]')).toHaveLength(4)
    expect(tr().cells[3].querySelectorAll('[data-variant="byproduct"]')).toHaveLength(2)
    expect(screen.queryByTestId('recipe-chips-more')).not.toBeInTheDocument()
  })

  it('measures the chip columns only on a narrow screen', () => {
    const observed = vi.fn()
    vi.stubGlobal('ResizeObserver', class { constructor() { observed() } observe() {} disconnect() {} })
    narrowScreen(false)
    renderRow({ solvedNode: busy })
    expect(observed).not.toHaveBeenCalled()
    cleanup()
    narrowScreen()
    renderRow({ solvedNode: busy })
    expect(observed).toHaveBeenCalled()
  })

  it('draws every chip, with no +N, from 768px', () => {
    narrowScreen(false)
    withLineWidth(2 * 38 - 6)
    renderRow({ solvedNode: busy })
    expect(tr().cells[6].querySelectorAll('[data-variant="ingredient"]')).toHaveLength(7)
    expect(screen.queryByTestId('recipe-chips-more')).not.toBeInTheDocument()
  })

  it('has one chip in Products, the row\'s primary product', () => {
    narrowScreen()
    renderRow({ solvedNode: busy })
    expect(tr().cells[2].querySelectorAll('[data-variant="product"]')).toHaveLength(1)
  })

  it('gives a group row a name cell of one column, and its summary a line under the name', () => {
    narrowScreen()
    const planNode: SubPlanNode = { kind: 'subplan', id: 'sp-node', subPlanId: 'sp-1' }
    const block = useBlockStore.getState().blocks[0]
    const sub = { id: 'sp-1', name: 'Group', nodes: [], subPlans: [], createdAt: '', updatedAt: '' } as unknown as SubPlan
    const rootPlan = { ...block.rootPlan, nodes: [planNode], subPlans: [sub] }
    useBlockStore.setState({ blocks: [{ ...block, rootPlan }] })
    renderRow({ planNode, rootPlan, solvedNode: undefined, parentSubPlanId: rootPlan.id })
    const row = document.querySelector('tr[data-node-id="sp-node"]') as HTMLTableRowElement
    expect(row.cells[1]).toHaveAttribute('colspan', '1')
    expect(screen.getByTestId('group-summary')).toHaveClass('basis-full')
  })
})
