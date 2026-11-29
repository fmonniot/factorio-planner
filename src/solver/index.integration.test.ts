import { readFileSync, readdirSync } from 'node:fs'
import { sourceRulesOf } from '../test/sourceRulesOf'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { solve, solveAll, flattenBlock, netBalance } from './index'
import { loadGameDataFromJson, parseAppState } from '../data/loader'
import { flowKey, sumByItem } from '../data/flowKey'
import { availableMachinesFor } from '../data/defaultMachines'
import { recipeFallbackKey, type Horizon } from '../data/horizon'
import { rowMachine } from './effects'
import type { Block, BlockConnection, GameRecipeNode, Product, SolverGoal, RecipeNode, SolverResult } from '../data/types'

// Real-data counterpart to synthetic.test.ts: runs the solver on the committed
// Nullius export (public/data/nullius/game-data.json) and asserts invariants (finite,
// non-negative flows, positive machine counts, mass balance, a machine for every category).
// synthetic.test.ts stays on synthetic fixtures so a re-export cannot break it; this file reads the
// real export, so a re-export that renames or re-balances recipes may break it. That is intended.
// Further describes run multi-block plans (loops of requests) and a byproducts-first block on the bundled Seablock export.

const GAME_DATA_PATH = resolve(import.meta.dirname, '../../public/data/nullius/game-data.json')
const gameData = loadGameDataFromJson(readFileSync(GAME_DATA_PATH, 'utf-8'))
const seablock = loadGameDataFromJson(
  readFileSync(resolve(import.meta.dirname, '../../public/data/kompetenz-seablock/game-data.json'), 'utf-8'),
)

const EPS = 1e-9
const FLOW_EPS = 1e-6
// Matches the solver's own GOAL_SHORTFALL_TOLERANCE: below it a shortfall is not reported.
const GOAL_EPS = 1e-4

function planNode(recipeId: string): GameRecipeNode {
  return { kind: 'game-recipe', id: recipeId, recipeId, modules: [], byproductPolicy: {} }
}

function makePlan(goals: Array<[string, number]>, recipeIds: string[]) {
  const plan: { goals: SolverGoal[]; nodes: RecipeNode[] } = {
    goals: goals.map(([itemId, rate], i) => ({ id: `g${i}`, itemId, rate })),
    nodes: recipeIds.map(planNode),
  }
  return plan
}

function nodeOf(result: SolverResult, recipeId: string) {
  const n = result.nodes.find(x => x.recipeNodeId === recipeId)
  if (!n) throw new Error(`no solved node for ${recipeId}`)
  return n
}

function unsatisfiedRate(result: SolverResult, itemId: string): number | undefined {
  return result.unsatisfied.find(u => u.itemId === itemId)?.rate
}

function expectNonNegativeFinite(value: number, label: string) {
  expect(Number.isFinite(value), `${label} is finite`).toBe(true)
  expect(value, `${label} is non-negative`).toBeGreaterThanOrEqual(-EPS)
}

/** Invariants that must hold for any solve on the real data. */
function expectSane(result: SolverResult, plan: ReturnType<typeof makePlan>, label = '') {
  const at = label ? ` (${label})` : ''
  expect(result.nodes.length, `solved nodes${at}`).toBeGreaterThan(0)

  for (const goal of plan.goals) {
    // Delivered net of internal consumption, plus whatever the solver reports as a shortfall.
    const delivered = (sumByItem(netBalance(result.nodes, result.conversions)).get(goal.itemId) ?? 0)
      + result.unsatisfied.filter(u => u.itemId === goal.itemId).reduce((t, u) => t + u.rate, 0)
    expect(delivered, `goal ${goal.itemId} reaches ${goal.rate}/min${at}`).toBeGreaterThanOrEqual(goal.rate - GOAL_EPS)
    expect(
      result.warnings.some(w => w.type === 'no-recipe' && w.itemId === goal.itemId),
      `no no-recipe warning for goal ${goal.itemId}${at}`,
    ).toBe(false)
  }

  for (const node of result.nodes) {
    const id = `${node.recipeNodeId}${at}`
    for (const [item, rate] of Object.entries(node.inputRates)) expectNonNegativeFinite(rate, `${id} input ${item}`)
    for (const [item, rate] of Object.entries(node.outputRates)) expectNonNegativeFinite(rate, `${id} output ${item}`)
    expectNonNegativeFinite(node.throughput, `${id} throughput`)
    expectNonNegativeFinite(node.machineCountExact, `${id} machineCountExact`)
    expectNonNegativeFinite(node.powerKw, `${id} powerKw`)
    expect(node.throughput, `${id} throughput is positive`).toBeGreaterThan(0)
    expect(node.machineCountExact, `${id} machineCountExact is positive`).toBeGreaterThan(0)
    expect(Number.isInteger(node.machineCountCeil), `${id} machineCountCeil is an integer`).toBe(true)
    expect(node.machineCountCeil, `${id} machineCountCeil covers machineCountExact`).toBeGreaterThanOrEqual(
      node.machineCountExact - EPS,
    )
  }

  for (const u of result.unsatisfied) expectNonNegativeFinite(u.rate, `unsatisfied ${u.itemId}${at}`)

  // Mass balance: whatever the nodes consume beyond what they produce is listed as an import.
  const net = netBalance(result.nodes, result.conversions)
  // An item can appear twice in `unsatisfied` (goal shortfall and slack), so sum the entries; a split fluid's are per flow key.
  const imported = new Map<string, number>()
  for (const u of result.unsatisfied) {
    const key = flowKey(u.itemId, u.temp)
    imported.set(key, (imported.get(key) ?? 0) + u.rate)
  }
  for (const [item, balance] of net) {
    const covered = balance + (imported.get(item) ?? 0)
    expect(covered, `mass balance of ${item}${at}`).toBeGreaterThanOrEqual(-FLOW_EPS)
    // Imports must not exceed the deficit (surplus items are exempt: they import nothing extra).
    if (balance < 0) expect(covered, `import of ${item} does not exceed its deficit${at}`).toBeLessThanOrEqual(FLOW_EPS)
  }
}

describe('solver on the real Nullius data', () => {
  it('solves the iron gear chain with pinned craft rates', () => {
    // Values derive from the recipe amounts in the export, so they may need updating on a re-export.
    const plan = makePlan([['nullius-iron-gear', 60]], [
      'nullius-iron-gear',
      'nullius-iron-plate',
      'nullius-iron-rod',
      'nullius-iron-ingot',
    ])
    const r = solve(plan, gameData)
    expectSane(r, plan)
    expect(nodeOf(r, 'nullius-iron-gear').throughput).toBeCloseTo(30, 3)
    expect(nodeOf(r, 'nullius-iron-plate').throughput).toBeCloseTo(20, 3)
    expect(nodeOf(r, 'nullius-iron-rod').throughput).toBeCloseTo(6, 3)
    expect(nodeOf(r, 'nullius-iron-ingot').throughput).toBeCloseTo(52, 3)
    expect(unsatisfiedRate(r, 'iron-ore')).toBeCloseTo(260, 3)
    expect(r.warnings).toEqual([])
  })

  it('reports slack when a pinned intermediate producer cannot meet demand', () => {
    // Gear needs 20 plates/min for 60 gears/min, but the plate node is pinned to 5 crafts/min.
    const plan = makePlan([['nullius-iron-gear', 60]], [
      'nullius-iron-gear',
      'nullius-iron-plate',
      'nullius-iron-rod',
      'nullius-iron-ingot',
    ])
    const plate = plan.nodes.find(n => n.id === 'nullius-iron-plate')
    if (plate?.kind !== 'game-recipe') throw new Error('plate node missing')
    plate.pinnedRate = 5
    const r = solve(plan, gameData)
    expectSane(r, plan)
    expect(nodeOf(r, 'nullius-iron-plate').throughput).toBeCloseTo(5, 3)
    const slack = unsatisfiedRate(r, 'nullius-iron-plate')
    expect(slack, 'plate slack is reported as an import').toBeGreaterThan(0)
    // Slack comes right after goal shortfalls and before raw consumption.
    const ids = r.unsatisfied.map(u => u.itemId)
    expect(ids.indexOf('nullius-iron-plate')).toBeLessThan(ids.indexOf('iron-ore'))
  })

  it('uses the real crafting speed of the default machine', () => {
    const plan = makePlan([['nullius-iron-gear', 60]], [
      'nullius-iron-gear',
      'nullius-iron-plate',
      'nullius-iron-rod',
      'nullius-iron-ingot',
    ])
    const r = solve(plan, gameData)
    for (const recipeId of ['nullius-iron-plate', 'nullius-iron-ingot']) {
      const recipe = gameData.recipes[recipeId]
      const machine = gameData.machines[gameData.defaultMachines[recipe.category]]
      expect(machine, `default machine for ${recipe.category}`).toBeDefined()
      expect(machine.craftingSpeed, `${machine.id} is faster than speed 1`).toBeGreaterThan(1)
      // Mirrors the solver's formula on purpose: this proves the real default machine is used.
      const node = nodeOf(r, recipeId)
      expect(node.machineCountExact, recipeId).toBeCloseTo(
        (node.throughput * recipe.craftingTime) / 60 / machine.craftingSpeed,
        6,
      )
    }
  })

  it('solves a fluid recipe', () => {
    const recipe = gameData.recipes['nullius-hydrogen-chloride']
    expect(recipe?.hidden).toBe(false)
    const plan = makePlan([['nullius-hydrogen-chloride', 60]], ['nullius-hydrogen-chloride'])
    const r = solve(plan, gameData)
    expectSane(r, plan)
    expect(nodeOf(r, 'nullius-hydrogen-chloride').outputRates['nullius-hydrogen-chloride']).toBeCloseTo(60, 3)
  })

  // Categories whose non-hidden recipes have no machine in the export. Their recipes cannot be
  // built by a machine, so the sweep skips them. The test below keeps this list exact.
  const CATEGORIES_WITHOUT_MACHINE = new Set<string>([
    'ee-testing-tool',
    'hand-crafting',
  ])

  const visibleRecipes = Object.values(gameData.recipes).filter(r => !r.hidden)

  // Recipes excluded from the sweep for a legitimate data reason: recipe id -> reason. The
  // Nullius "dump" recipes (outfalls and chimneys) have a single probability-0 placeholder
  // product, so no goal item can be produced by them. Only these two categories may be skipped.
  const NULL_PRODUCT_CATEGORIES = ['nullius-gas-void', 'nullius-liquid-void']
  const SKIPPED_RECIPES = new Map<string, string>(
    visibleRecipes
      .filter(r => r.products.every(p => (p.probability ?? 1) === 0))
      .map(r => [r.id, 'every product has probability 0']),
  )
  const machinedCategories = new Set(Object.values(gameData.machines).flatMap(m => m.craftingCategories))

  it('lists exactly the categories without a machine', () => {
    const unmachined = new Set(visibleRecipes.map(r => r.category).filter(c => !machinedCategories.has(c)))
    expect([...unmachined].sort()).toEqual([...CATEGORIES_WITHOUT_MACHINE].sort())
  })

  it('only skips the void recipes in the sweep', () => {
    // Pinning the count closes the circularity of computing the skip list from the data it guards.
    expect(SKIPPED_RECIPES.size, 'skipped void recipes').toBe(41)
    const skippedCategories = new Set([...SKIPPED_RECIPES.keys()].map(id => gameData.recipes[id].category))
    expect([...skippedCategories].sort()).toEqual(NULL_PRODUCT_CATEGORIES)
  })

  it('solves every machined recipe on its own', { timeout: 60_000 }, () => {
    const sweep = visibleRecipes.filter(
      r => machinedCategories.has(r.category) && !SKIPPED_RECIPES.has(r.id) && r.products.length > 0,
    )
    expect(sweep.length, 'recipes swept').toBeGreaterThan(1900)
    // Only products[0] is driven as the goal; other products of multi-output recipes are
    // exercised as byproducts, not as goals (known limitation of the sweep).
    for (const recipe of sweep) {
      const plan = makePlan([[recipe.products[0].itemId, 60]], [recipe.id])
      expectSane(solve(plan, gameData), plan, recipe.id)
    }
  })

  it('builds steam electrolysis in the root and in a separate area, each serving its own side', () => {
    const now = new Date().toISOString()
    const compression = {
      id: 'compression',
      name: 'Compression',
      nodes: [
        { ...planNode('nullius-steam-electrolysis'), id: 'electrolysis-compression' },
        planNode('nullius-compressed-hydrogen'),
      ],
      subPlans: [],
      area: true,
      createdAt: now,
      updatedAt: now,
    }
    const block: Block = {
      id: 'b',
      name: 'Hydrogen',
      color: '#60a5fa',
      products: [
        { id: 'p1', itemId: 'nullius-hydrogen', extraRate: 800 },
        { id: 'p2', itemId: 'nullius-compressed-hydrogen', extraRate: 240 },
      ],
      sourceRules: {},
      inputConnections: [],
      rootPlan: {
        id: 'root',
        name: 'Hydrogen',
        nodes: [planNode('nullius-steam-electrolysis'), { kind: 'subplan', id: 'h', subPlanId: compression.id }],
        subPlans: [compression],
        createdAt: now,
        updatedAt: now,
      },
    }
    const plan = flattenBlock(block)
    const r = solve(plan, gameData)
    expectSane(r, plan)
    expect(nodeOf(r, 'nullius-steam-electrolysis').throughput).toBeGreaterThan(0)
    expect(nodeOf(r, 'electrolysis-compression').throughput).toBeGreaterThan(0)
    const received = r.areas!.find(a => a.areaId === 'compression')!.receives
    expect(received.find(f => f.itemId === 'nullius-hydrogen')).toBeUndefined()
    // Nobody trades hydrogen: each area imports its own steam and ships its products out of the block.
    const routes = r.areaRoutes!
    expect(routes.find(x => x.itemId === 'nullius-steam' && x.to === 'compression')).toMatchObject({ rate: expect.closeTo(2400, 4) })
    expect(routes.every(x => x.from === undefined || x.to === undefined)).toBe(true)
    for (const a of r.areas!) {
      for (const f of [...a.sends, ...a.receives]) {
        const mine = routes.filter(x => x.itemId === f.itemId && (a.sends.includes(f) ? x.from : x.to) === a.areaId)
        expect(mine.reduce((n, x) => n + x.rate, 0)).toBeCloseTo(f.rate, 4)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Seablock: a loop of blocks with requests
// ---------------------------------------------------------------------------

describe('multi-block loops on the real Seablock data', () => {
  const WASTE = 'sct-waste-ironcopper'

  const prod = (itemId: string, extraRate?: number): Product => ({
    id: `p-${itemId}`,
    itemId,
    ...(extraRate !== undefined ? { extraRate } : {}),
  })
  const link = (id: string, itemId: string, fromBlockId: string, maxRate?: number): BlockConnection => ({
    id,
    itemId,
    fromBlockId,
    ...(maxRate !== undefined ? { maxRate } : {}),
  })
  function block(id: string, products: Product[], recipeIds: string[], inputConnections: BlockConnection[]): Block {
    const now = '2020-01-01T00:00:00.000Z'
    return {
      id,
      name: id,
      color: '#60a5fa',
      products,
      sourceRules: {},
      inputConnections,
      rootPlan: { id: `root-${id}`, name: id, nodes: recipeIds.map(planNode), subPlans: [], createdAt: now, updatedAt: now },
    }
  }

  /** Metals make invar and brass, Sciences use them for sub-plating (and leave waste), Ores recycle the waste. */
  function plan(opts: { wasteIsProduct: boolean; wasteLimit?: number }): Block[] {
    const metals = block(
      'Metals',
      [prod('bob-invar-alloy'), prod('bob-brass-alloy')],
      [
        'angels-plate-invar', 'angels-liquid-molten-invar', 'angels-ingot-steel', 'angels-ingot-iron',
        'angels-plate-brass', 'angels-liquid-molten-brass', 'angels-ingot-copper',
      ],
      [link('c_om_fe', 'iron-ore', 'Ores'), link('c_om_cu', 'copper-ore', 'Ores')],
    )
    const sciences = block(
      'Sciences',
      [prod('sct-mil-subplating', 10), ...(opts.wasteIsProduct ? [prod(WASTE)] : [])],
      ['sct-mil-subplating'],
      [link('c_ms_inv', 'bob-invar-alloy', 'Metals'), link('c_ms_br', 'bob-brass-alloy', 'Metals')],
    )
    const ores = block(
      'Ores',
      [prod('iron-ore'), prod('copper-ore')],
      ['sct-waste-processing-mixed'],
      [link('c_so', WASTE, 'Sciences', opts.wasteLimit)],
    )
    return [metals, sciences, ores]
  }

  const flowOf = (all: ReturnType<typeof solveAll>, id: string) => all.flows.find(f => f.connectionId === id)!

  function expectSaneAll(all: ReturnType<typeof solveAll>) {
    for (const [id, result] of Object.entries(all.results)) {
      for (const n of result.nodes) expectNonNegativeFinite(n.throughput, `${id} ${n.recipeNodeId} throughput`)
    }
    for (const f of all.flows) expectNonNegativeFinite(f.rate, `flow ${f.connectionId}`)
  }

  it('drives the loop when the waste is a take', () => {
    const all = solveAll(plan({ wasteIsProduct: false }), seablock)
    expect(all.loops).toEqual([
      {
        blockIds: ['Metals', 'Sciences', 'Ores'],
        connectionIds: expect.any(Array),
        backConnectionIds: ['c_om_fe', 'c_om_cu'],
        rounds: 2,
        converged: true,
      },
    ])
    expect(all.requestLoops).toEqual([])
    expect(flowOf(all, 'c_ms_inv').requested).toBeCloseTo(30, 4)
    expect(flowOf(all, 'c_ms_br').requested).toBeCloseTo(10, 4)
    expect(flowOf(all, 'c_om_fe').requested).toBeCloseTo(80, 4)
    expect(flowOf(all, 'c_om_cu').requested).toBeCloseTo(7.5, 4)
    expect(flowOf(all, 'c_so')).toMatchObject({ kind: 'take', status: 'limited', loop: true })
    expect(flowOf(all, 'c_so').rate).toBeCloseTo(10, 4)
    expect(all.results.Ores.unsatisfied.find(u => u.itemId === WASTE)?.rate).toBeCloseTo(150, 4)
    expectSaneAll(all)

    // Per (source, item), the consumers together never take more than the source leaves over.
    const taken = new Map<string, number>()
    for (const f of all.flows) taken.set(`${f.fromBlockId}\0${f.itemId}`, (taken.get(`${f.fromBlockId}\0${f.itemId}`) ?? 0) + f.rate)
    for (const [key, total] of taken) {
      const [source, itemId] = key.split('\0')
      const net = sumByItem(netBalance(all.results[source].nodes, all.results[source].conversions)).get(itemId) ?? 0
      expect(total, `${source} ${itemId} taken`).toBeLessThanOrEqual(net + FLOW_EPS)
    }
  })

  it('keeps the first round and warns when the waste is a product that feeds itself', () => {
    const all = solveAll(plan({ wasteIsProduct: true }), seablock)
    expect(all.requestLoops).toEqual([
      expect.objectContaining({
        blockIds: ['Metals', 'Ores', 'Sciences'],
        backConnectionIds: ['c_ms_inv', 'c_ms_br'],
        rounds: 4,
        converged: false,
      }),
    ])
    for (const id of ['c_ms_inv', 'c_ms_br']) {
      expect(flowOf(all, id)).toMatchObject({ kind: 'take', requestIgnored: 'request-loop' })
    }
    for (const id of ['c_om_fe', 'c_om_cu', 'c_so']) expect(flowOf(all, id).requested).toBeCloseTo(0, 6)
    expect(all.results.Metals.nodes).toEqual([])
    expect(all.results.Sciences.unsatisfied.find(u => u.itemId === 'bob-invar-alloy')?.rate).toBeCloseTo(30, 4)
    expect(all.results.Sciences.unsatisfied.find(u => u.itemId === 'bob-brass-alloy')?.rate).toBeCloseTo(10, 4)
    for (const id of ['Metals', 'Ores', 'Sciences']) {
      expect(all.results[id].warnings).toContainEqual({
        type: 'request-loop-not-converged', blockIds: ['Metals', 'Ores', 'Sciences'], rounds: 4,
      })
    }
    expectSaneAll(all)
  })

  it('settles the same loop once the waste request has a limit', () => {
    const all = solveAll(plan({ wasteIsProduct: true, wasteLimit: 10 }), seablock)
    expect(all.requestLoops[0]).toMatchObject({ rounds: 2, converged: true })
    expect(flowOf(all, 'c_so')).toMatchObject({ kind: 'request', capped: true, status: 'limited' })
    expect(flowOf(all, 'c_so').requested).toBeCloseTo(10, 4)
    expect(flowOf(all, 'c_ms_inv').requested).toBeCloseTo(30, 4)
    expect(flowOf(all, 'c_ms_br').requested).toBeCloseTo(10, 4)
    expect(flowOf(all, 'c_om_fe').requested).toBeCloseTo(80, 4)
    expectSaneAll(all)
  })
})

// ---------------------------------------------------------------------------
// Seablock: byproducts first on a block whose geodes feed a sulfur shortfall
// ---------------------------------------------------------------------------

describe('byproducts first on the real Seablock data', () => {
  // An agriculture block making bio-yield modules. Sulfur is short: by default the LP runs more geodes
  // (and leaves most of them as surplus) rather than import it; byproducts first imports it instead.
  const RECIPE_IDS = [
  'angels-bio-yield-module',
  'bob-module-case',
  'cp-speed-processor',
  'cp-productivity-processor',
  'bob-module-circuit-board',
  'bob-topaz-5',
  'bob-sapphire-5',
  'bob-ruby-5',
  'bob-polishing-wheel',
  'bob-polishing-compound',
  'bob-topaz-4',
  'bob-sapphire-4',
  'bob-ruby-4',
  'bob-grinding-wheel',
  'bob-silicon-carbide',
  'bob-topaz-3',
  'angels-ore7-crystallization-2',
  'bob-sapphire-3',
  'angels-ore7-crystallization-1',
  'bob-ruby-3',
  'angels-ore7-crystallization-3',
  'angels-yellow-waste-water-purification',
  'angels-crystal-slurry-filtering-1',
  'angels-filter-coal',
  'angels-geode-blue-liquify',
  'angels-geode-yellow-liquify',
  'angels-geode-purple-liquify',
  'angels-geode-lightgreen-liquify',
  'angels-geode-cyan-liquify',
  'angels-geode-red-liquify',
  'angels-solid-geodes',
  'angels-water-viscous-mud',
  'angels-solid-sulfur',
  'angels-water-heavy-mud',
  'offshore:angels-water-viscous-mud',
  'angels-water-purified',
  'angels-liquid-sulfuric-acid',
  'angels-gas-sulfur-dioxide',
  ]
  const MODULES: Record<string, number> = {
    'bob-module-case': 4, 'bob-module-circuit-board': 4, 'bob-topaz-4': 4, 'bob-sapphire-4': 4,
  }
  const BYPRODUCT_CONSUMERS = new Set(['angels-yellow-waste-water-purification', 'angels-water-viscous-mud', 'angels-solid-sulfur'])
  const LIQUIFY = ['blue', 'yellow', 'purple', 'lightgreen', 'cyan', 'red'].map(c => `angels-geode-${c}-liquify`)

  function solveAgri(itemSourcing: Record<string, 'byproducts-first' | 'connections-first'>) {
    const now = '2020-01-01T00:00:00.000Z'
    const nodes: RecipeNode[] = RECIPE_IDS.map(id => ({
      ...planNode(id),
      ...(MODULES[id] ? { modules: [{ moduleId: 'angels-bio-yield-module', count: MODULES[id] }] } : {}),
      ...(BYPRODUCT_CONSUMERS.has(id) ? { byproductConsumer: true } : {}),
    }))
    const block: Block = {
      id: 'agri',
      name: 'Agri mod 1',
      color: '#60a5fa',
      products: [{ id: 'p1', itemId: 'angels-bio-yield-module', extraRate: 1 }],
      sourceRules: sourceRulesOf(itemSourcing),
      inputConnections: [],
      rootPlan: { id: 'root', name: 'Agri mod 1', nodes, subPlans: [], createdAt: now, updatedAt: now },
    }
    return solve(flattenBlock(block), seablock)
  }
  const overconstrained = (r: SolverResult) => r.warnings.find(w => w.type === 'overconstrained')

  it('runs the geodes for the sulfur by default and leaves most of them over', () => {
    const r = solveAgri({})
    expect(nodeOf(r, 'angels-solid-geodes').throughput).toBeCloseTo(41.5009, 2)
    expect(nodeOf(r, 'angels-geode-blue-liquify').throughput).toBeCloseTo(0, 6)
    const surplus = overconstrained(r)
    expect(surplus?.type === 'overconstrained' && surplus.surplusItems.map(i => i.itemId)).toEqual(
      expect.arrayContaining(['angels-geode-blue', 'angels-geode-red']),
    )
    expect(unsatisfiedRate(r, 'sulfur')).toBeUndefined()
    expect(nodeOf(r, 'angels-yellow-waste-water-purification').throughput).toBeCloseTo(7.2857, 2)
  })

  it('imports the sulfur instead when set to byproducts first', () => {
    const r = solveAgri({ sulfur: 'byproducts-first' })
    expect(nodeOf(r, 'angels-solid-geodes').throughput).toBeCloseTo(25.2976, 2)
    for (const id of LIQUIFY) expect(nodeOf(r, id).throughput, id).toBeGreaterThan(1e-3)
    expect(overconstrained(r)).toBeUndefined()
    expect(unsatisfiedRate(r, 'sulfur')).toBeCloseTo(3.4974, 2)
    // The purification (a byproduct consumer) runs as much as without the mode.
    expect(nodeOf(r, 'angels-yellow-waste-water-purification').throughput)
      .toBeCloseTo(nodeOf(solveAgri({}), 'angels-yellow-waste-water-purification').throughput, 6)
  })
})

describe('power generation on the real Seablock data', () => {
  const powerRecipes = Object.values(seablock.recipes).filter(r => r.power)

  it('exports the power recipes with one zero-draw machine each', () => {
    // Changes on re-export: 70 burner-boiler + 16 oil-boiler + 8 generator + 9 solar-panel + 4 heat-exchanger + 44 reactor recipes.
    expect(powerRecipes).toHaveLength(151)
    for (const r of powerRecipes) {
      expect(r.madeIn, `${r.id} madeIn`).toHaveLength(1)
      const machine = seablock.machines[r.madeIn[0]]
      expect(machine, `${r.id} machine`).toBeDefined()
      expect(machine.craftingCategories, `${r.id} category`).toContain(r.category)
      expect(machine.energyUsageKw, `${r.id} draw`).toBe(0)
      for (const e of [...r.ingredients, ...r.products]) {
        expect(seablock.items[e.itemId], `${r.id} uses ${e.itemId}`).toBeDefined()
      }
    }
  })

  it('puts the electricity item in the Power group', () => {
    const electricity = seablock.items['power:electricity']
    expect(electricity.name).toBe('Electricity')
    expect(seablock.itemSubgroups[electricity.subgroup].group).toBe('power:power')
    expect(seablock.itemGroups['power:power'].name).toBe('Power')
  })

  it('puts the heat item in the Power group and exports the reactors', () => {
    const heat = seablock.items['power:heat']
    expect(heat.name).toBe('Heat')
    expect(seablock.itemSubgroups[heat.subgroup].group).toBe('power:power')
    const reactors = Object.values(seablock.machines).filter(m => m.type === 'reactor')
    expect(reactors).toHaveLength(8)
    expect(seablock.machines['nuclear-reactor'].neighbourBonus).toBe(1)
    expect(seablock.machines['angels-burner-reactor'].neighbourBonus).toBeUndefined()
  })

  it('plans 10 MW with steam engines on heat exchangers and nuclear reactors', () => {
    const recipeIds = ['power:steam-engine:steam', 'power:heat-exchanger:power:heat', 'power:nuclear-reactor:uranium-fuel-cell']
    const plan = makePlan([['power:electricity', 600]], recipeIds)
    const r = solve(plan, seablock)
    expect(nodeOf(r, 'power:steam-engine:steam').machineCountExact).toBeCloseTo(11.111, 3)
    expect(nodeOf(r, 'power:heat-exchanger:power:heat').machineCountExact).toBeCloseTo(2.778, 3)
    expect(nodeOf(r, 'power:nuclear-reactor:uranium-fuel-cell').machineCountExact).toBeCloseTo(20 / 54, 3)
    expect(r.conversions).toContainEqual({ itemId: 'power:heat', from: { at: 1000 }, to: { min: 315 }, rate: expect.closeTo(1200, 3) })
    expect(unsatisfiedRate(r, 'uranium-fuel-cell')).toBeCloseTo(0.6, 3)
    expect(unsatisfiedRate(r, 'water')).toBeCloseTo(20000, 3)
    expectSane(r, plan, 'power')
  })

  it('plans 10 MW with a neighbour count of 3: a quarter of the reactor and fuel', () => {
    const recipeIds = ['power:steam-engine:steam', 'power:heat-exchanger:power:heat', 'power:nuclear-reactor:uranium-fuel-cell']
    const plan = makePlan([['power:electricity', 600]], recipeIds)
    plan.nodes = plan.nodes.map(n =>
      n.kind === 'game-recipe' && n.recipeId === 'power:nuclear-reactor:uranium-fuel-cell'
        ? { ...n, neighbourCount: 3 }
        : n,
    )
    const r = solve(plan, seablock)
    expect(nodeOf(r, 'power:nuclear-reactor:uranium-fuel-cell').machineCountExact).toBeCloseTo(5 / 54, 3)
    expect(unsatisfiedRate(r, 'uranium-fuel-cell')).toBeCloseTo(0.15, 3)
    expect(nodeOf(r, 'power:steam-engine:steam').machineCountExact).toBeCloseTo(11.111, 3)
    expect(nodeOf(r, 'power:heat-exchanger:power:heat').machineCountExact).toBeCloseTo(2.778, 3)
    expectSane(r, plan, 'power')
  })

  it('plans 10 MW with steam engines on boilers burning solid fuel', () => {
    const recipeIds = ['power:steam-engine:steam', 'power:boiler:solid-fuel']
    const plan = makePlan([['power:electricity', 600]], recipeIds)
    const r = solve(plan, seablock)
    expect(nodeOf(r, 'power:steam-engine:steam').machineCountExact).toBeCloseTo(11.111, 3)
    expect(nodeOf(r, 'power:boiler:solid-fuel').machineCountExact).toBeCloseTo(5.556, 3)
    expect(unsatisfiedRate(r, 'solid-fuel')).toBeCloseTo(50, 3)
    expect(unsatisfiedRate(r, 'water')).toBeCloseTo(20000, 3)
    expectSane(r, plan, 'power')
  })
})

// ---------------------------------------------------------------------------
// Seablock: an absorber chain
// ---------------------------------------------------------------------------

describe('an absorber chain on the real Seablock data', () => {
  // Bio plastic leaves trees over. Sawing them needs a saw, which a plate makes (roll-iron is raw): the saw row is
  // flagged, the saw and plate rows only feed it and run along with it.
  const BASE = ['angels-bio-plastic']
  const CHAIN = ['angels-wood-sawing-1', 'angels-solid-saw', 'angels-plate-iron-2']
  function solveBio(recipeIds: string[]) {
    const plan = makePlan([['angels-bio-plastic', 40]], recipeIds)
    plan.nodes = plan.nodes.map(n =>
      n.kind === 'game-recipe' && n.recipeId === 'angels-wood-sawing-1' ? { ...n, byproductConsumer: true } : n,
    )
    return solve(plan, seablock)
  }

  it('runs the saw row on the surplus and the rows that feed it, without changing the product rows', () => {
    const r = solveBio([...BASE, ...CHAIN])
    const base = solveBio(BASE)
    expect(nodeOf(r, 'angels-bio-plastic').throughput, 'bio plastic').toBeCloseTo(10, 6)
    expect(nodeOf(r, 'angels-bio-plastic').throughput, 'as without the chain').toBeCloseTo(nodeOf(base, 'angels-bio-plastic').throughput, 6)
    expect(nodeOf(r, 'angels-wood-sawing-1').throughput, 'sawing').toBeCloseTo(20, 6)
    expect(nodeOf(r, 'angels-solid-saw').throughput, 'saws').toBeCloseTo(2, 6)
    expect(nodeOf(r, 'angels-plate-iron-2').throughput, 'plates').toBeCloseTo(0.5, 6)
    expect(nodeOf(r, 'angels-wood-sawing-1').outputRates.wood, 'wood').toBeCloseTo(160, 6)
    expect(r.warnings.map(w => w.type), 'no warning').not.toContain('overconstrained')
  })
})

describe('additional crafting categories on the real Seablock data', () => {
  const recipe = seablock.recipes['bob-basic-circuit-board']
  const noLimit: Horizon = {
    recipeIds: null, itemIds: null, machineIds: null, beaconIds: null, moduleIds: null, defaultMachines: {},
  }
  const row = (machineId?: string): GameRecipeNode =>
    ({ kind: 'game-recipe', id: 'n1', recipeId: recipe.id, machineId, modules: [], byproductPolicy: {} })

  it('offers the electronics machines for a circuit recipe', () => {
    const ids = availableMachinesFor(seablock, noLimit, recipe.category, recipe.additionalCategories).map(m => m.id)
    expect(ids).toContain('bob-electronics-machine-3')
    expect(ids).toContain('bob-assembling-machine-6')
  })

  it('runs an explicit electronics machine at its speed and keeps the primary default otherwise', () => {
    expect(rowMachine(row('bob-electronics-machine-3'), seablock)?.craftingSpeed).toBe(4)
    expect(rowMachine(row(), seablock)?.id).toBe('bob-assembling-machine-6')
  })

  it('falls back to an electronics machine when the horizon has no primary-category machine', () => {
    const fallback = { ...seablock.defaultMachines }
    delete fallback[recipe.category]
    fallback[recipeFallbackKey(recipe.id)] = 'bob-electronics-machine-3'
    expect(rowMachine(row(), { ...seablock, defaultMachines: fallback })?.id).toBe('bob-electronics-machine-3')
  })
})

// ---------------------------------------------------------------------------
// Split fluids (flow keys)
// ---------------------------------------------------------------------------

describe('split fluids on the bundled plans', () => {
  const fixtures = resolve(import.meta.dirname, '../../e2e/fixtures')
  const planFile = (name: string) => parseAppState(JSON.parse(readFileSync(resolve(fixtures, name), 'utf-8')))
  const planFiles = () => readdirSync(fixtures).filter(f => f.endsWith('.json') && 'blocks' in JSON.parse(readFileSync(resolve(fixtures, f), 'utf-8')))

  it('Nullius has no split fluid: no result carries a conversion, a node tag or a temperature', () => {
    for (const file of planFiles().filter(f => !f.includes('seablock'))) {
      const all = solveAll(planFile(file).blocks, gameData)
      for (const r of Object.values(all.results)) {
        expect(r.conversions, file).toBeUndefined()
        for (const n of r.nodes) {
          expect(n.inputTags, file).toBeUndefined()
          expect(n.outputTags, file).toBeUndefined()
        }
        for (const u of r.unsatisfied) expect(u.temp, file).toBeUndefined()
      }
    }
  })

  it('steam below the turbine minimum is imported at 465 or more, with no warning, and the match block converts', () => {
    const all = solveAll(planFile('power-temperature-seablock.json').blocks, seablock)
    const byName = (name: string) => all.results[planFile('power-temperature-seablock.json').blocks.find(b => b.name === name)!.id]
    const mismatch = byName('Mismatch')
    expect(mismatch.warnings, 'no warning').toEqual([])
    expect(nodeOf(mismatch, mismatch.nodes[1].recipeNodeId).throughput, 'turbine').toBeCloseTo(11.1111, 3)
    expect(mismatch.unsatisfied.find(u => u.itemId === 'steam')).toEqual({ itemId: 'steam', rate: expect.closeTo(666.67, 1), temp: { min: 465 } })
    expect(byName('Match').conversions).toEqual([{ itemId: 'steam', from: { at: 165 }, to: { min: 165 }, rate: expect.closeTo(2000, 6) }])
  })

  describe('reactor heat temperature', () => {
    const heatBlock = (name: string) => {
      const state = planFile('heat-temperature-seablock.json')
      const block = state.blocks.find(b => b.name === name)!
      const rowOf = (recipeId: string) => block.rootPlan.nodes.find(n => n.kind === 'game-recipe' && n.recipeId === recipeId)!.id
      return { r: solveAll(state.blocks, seablock).results[block.id], rowOf }
    }
    const EXCHANGER = 'power:bob-heat-exchanger-4:power:heat'
    const heatUnsat = (r: SolverResult) => r.unsatisfied.filter(u => u.itemId === 'power:heat')

    it('Too cold: the 750 reactor is not run, the block imports heat at 765 or more, with no warning', () => {
      const { r, rowOf } = heatBlock('Too cold')
      expect(nodeOf(r, rowOf('power:bob-burner-reactor:wood')).throughput).toBeCloseTo(0, 6)
      expect(nodeOf(r, rowOf(EXCHANGER)).throughput).toBeCloseTo(0.5, 6)
      expect(r.conversions?.filter(c => c.itemId === 'power:heat') ?? []).toEqual([])
      expect(heatUnsat(r)).toEqual([{ itemId: 'power:heat', rate: expect.closeTo(9, 6), temp: { min: 765 } }])
      expect(r.unsatisfied.some(u => u.itemId === 'wood')).toBe(false)
      expect(r.warnings).toEqual([])
    })

    it('Hot enough: the 1000 reactor feeds the exchanger, with no import and no warning', () => {
      const { r, rowOf } = heatBlock('Hot enough')
      expect(nodeOf(r, rowOf(EXCHANGER)).throughput).toBeCloseTo(0.5, 6)
      expect(nodeOf(r, rowOf('power:bob-burner-reactor-2:wood')).throughput).toBeCloseTo(6.428571, 5)
      expect(r.unsatisfied.find(u => u.itemId === 'wood')?.rate).toBeCloseTo(6.428571, 5)
      expect(r.conversions).toContainEqual({ itemId: 'power:heat', from: { at: 1000 }, to: { min: 765 }, rate: expect.closeTo(9, 6) })
      expect(r.conversions?.filter(c => c.itemId === 'power:heat')).toHaveLength(1)
      expect(heatUnsat(r)).toEqual([])
      expect(r.warnings).toEqual([])
    })

    const reactors: Record<number, string> = {
      600: 'power:angels-burner-reactor:uranium-fuel-cell',
      750: 'power:bob-burner-reactor:wood',
      1000: 'power:bob-burner-reactor-2:wood',
      1250: 'power:bob-nuclear-reactor-2:angels-thorium-fuel-cell',
      1500: 'power:bob-nuclear-reactor-3:angels-deuterium-fuel-cell',
    }
    const exchangers: Record<number, string> = {
      315: 'power:heat-exchanger:power:heat',
      465: 'power:bob-heat-exchanger-2:power:heat',
      615: 'power:bob-heat-exchanger-3:power:heat',
      765: 'power:bob-heat-exchanger-4:power:heat',
    }
    for (const [cap, reactorId] of Object.entries(reactors)) {
      for (const [min, exchangerId] of Object.entries(exchangers)) {
        const fits = Number(cap) >= Number(min)
        it(`a ${cap} reactor ${fits ? 'feeds' : 'does not feed'} a ${min} exchanger`, () => {
          const r = solve(makePlan([['steam', 60]], [exchangerId, reactorId]), seablock)
          // The exchanger runs steam/steamPerRun times and takes heatPerRun each: the heat that has to come from a reactor (or an import).
          const recipe = seablock.recipes[exchangerId]
          const steamPerRun = recipe.products.find(p => p.itemId === 'steam')!.amount
          const heatPerRun = recipe.ingredients.find(i => i.itemId === 'power:heat')!.amount
          const heat = (60 / steamPerRun) * heatPerRun
          expect(heat).toBeGreaterThan(0)
          const conversions = r.conversions?.filter(c => c.itemId === 'power:heat') ?? []
          expect(nodeOf(r, exchangerId).throughput).toBeCloseTo(60 / steamPerRun, 6)
          if (fits) {
            expect(nodeOf(r, reactorId).throughput).toBeGreaterThan(1e-6)
            expect(conversions).toEqual([{ itemId: 'power:heat', from: { at: Number(cap) }, to: { min: Number(min) }, rate: expect.closeTo(heat, 6) }])
            expect(heatUnsat(r)).toEqual([])
          } else {
            expect(nodeOf(r, reactorId).throughput).toBeCloseTo(0, 6)
            expect(conversions).toEqual([])
            expect(heatUnsat(r)).toEqual([{ itemId: 'power:heat', rate: expect.closeTo(heat, 6), temp: { min: Number(min) } }])
          }
        })
      }
    }
  })
})

describe('a coolant loop with Leftover off on the real Seablock data', () => {
  const FIXTURE = resolve(import.meta.dirname, '../../initiatives/archive/surplus-rule/coolant-loop.plan.json')
  const USED = 'angels-liquid-coolant-used'
  const block = (): Block => parseAppState(JSON.parse(readFileSync(FIXTURE, 'utf-8'))).blocks[0]
  const solved = (rules: Block['sourceRules']) => solve(flattenBlock({ ...block(), sourceRules: rules }), seablock)
  // The fixture's row ids are uuids: the throughput of a recipe is the one of its row.
  const throughputOf = (r: SolverResult, recipeId: string) => {
    const row = flattenBlock(block()).nodes.find(n => n.kind === 'game-recipe' && n.recipeId === recipeId)
    if (!row) throw new Error(`no row for ${recipeId}`)
    return nodeOf(r, row.id).throughput
  }
  const executions = (r: SolverResult) => r.nodes.reduce((sum, n) => sum + n.throughput, 0)

  it('without the rule the used coolant is left over at 300 degrees', () => {
    const r = solved({})
    expect(executions(r)).toBeCloseTo(1662.57, 1)
    const over = r.warnings.find(w => w.type === 'overconstrained')
    const used = over?.type === 'overconstrained' ? over.surplusItems.filter(i => i.itemId === USED) : []
    expect(used.reduce((a, i) => a + i.rate, 0)).toBeCloseTo(2431.9, 0)
  })

  it('with the rule the loop closes: three coolers and filters at 19.31, make-up 7.72, no used coolant left over', () => {
    const r = solved({ [USED]: { leftoverOff: true } })
    for (const id of ['angels-coolant-cool-300', 'angels-coolant-cool-200', 'angels-coolant-cool-100', 'angels-coolant-used-filtration-1']) {
      expect(throughputOf(r, id), id).toBeCloseTo(19.31, 2)
    }
    expect(throughputOf(r, 'angels-liquid-coolant')).toBeCloseTo(7.72, 2)
    expect(executions(r)).toBeCloseTo(1698.64, 1)
    for (const [key, rate] of netBalance(r.nodes, r.conversions)) {
      if (key === USED || key.startsWith(`${USED}@`)) expect(rate, key).toBeCloseTo(0, 2)
    }
    const over = r.warnings.find(w => w.type === 'overconstrained')
    const surplus = over?.type === 'overconstrained' ? over.surplusItems : []
    expect(surplus.every(i => i.itemId === 'steam')).toBe(true)
    expect(surplus.reduce((a, i) => a + i.rate, 0)).toBeCloseTo(1823.9, 0)
    const at = (t: number) => surplus.find(i => i.temp !== undefined && 'at' in i.temp && i.temp.at === t)?.rate
    expect(at(150)).toBeCloseTo(858.4, 0)
    expect(at(125)).toBeCloseTo(965.5, 0)
  })
})

// ---------------------------------------------------------------------------
// Credit passes
// ---------------------------------------------------------------------------

describe('credit passes on the bundled plans', () => {
  const fixtures = resolve(import.meta.dirname, '../../e2e/fixtures')
  const planFiles = () => readdirSync(fixtures).filter(f => f.endsWith('.json') && 'blocks' in JSON.parse(readFileSync(resolve(fixtures, f), 'utf-8')))

  // A plan with no take flushed while blocked runs one pass, so the bundled plans must not change with the passes off.
  it('every e2e fixture solves the same with one credit pass', () => {
    for (const file of planFiles()) {
      const blocks = parseAppState(JSON.parse(readFileSync(resolve(fixtures, file), 'utf-8'))).blocks
      const data = file.includes('seablock') ? seablock : gameData
      const passes = solveAll(blocks, data)
      const one = solveAll(blocks, data, undefined, { creditPassLimit: 1 })
      expect(passes.flows, file).toEqual(one.flows)
      expect(passes.served, file).toEqual(one.served)
      expect(passes.results, file).toEqual(one.results)
    }
  }, 60000)
})

// Plans that broke the solver once, kept in e2e/fixtures: solved here, with no browser. Their e2e specs stay: the
// table rendering of the same plans (TreeView.buildColumns, the chip quantities) is not covered by these.
describe('plans that once broke the solver', () => {
  const solveFixture = (name: string) =>
    solveAll(parseAppState(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../e2e/fixtures', name), 'utf-8'))).blocks, gameData)
  const nodesOf = (all: ReturnType<typeof solveFixture>) => Object.values(all.results).flatMap(r => r.nodes)

  // The "Chemical Science" plan holds two nodes of nullius-ammonia-barrel: two identical stoichiometry columns made a
  // rank-deficient system and rates like 7.8e16/min.
  it('a recipe that appears twice does not blow up the rates (barrel-rate-regression)', () => {
    const all = solveFixture('barrel-rate-regression.json')
    expect(all.errors, 'no block failed to solve').toEqual({})
    const nodes = nodesOf(all)
    expect(nodes.length).toBeGreaterThan(0)
    for (const n of nodes) {
      for (const v of [n.throughput, n.machineCountExact, n.powerKw, ...Object.values(n.inputRates), ...Object.values(n.outputRates)]) {
        expectNonNegativeFinite(v, n.recipeNodeId)
        expect(v, `${n.recipeNodeId} stays sane`).toBeLessThan(1e9)
      }
    }
  })

  // Recipes that form a cycle in the item-producer graph once overflowed the stack; the fix skips a node already on it.
  it('recipes that form a cycle in the producer graph solve without throwing (infinite-recursion-methane)', () => {
    let all!: ReturnType<typeof solveFixture>
    expect(() => { all = solveFixture('infinite-recursion-methane.json') }).not.toThrow()
    expect(all.errors, 'no block failed to solve').toEqual({})
    const nodes = nodesOf(all)
    expect(nodes.some(n => n.throughput > 0)).toBe(true)
    for (const n of nodes) expectNonNegativeFinite(n.throughput, n.recipeNodeId)
  })
})
