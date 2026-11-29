import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import {
  LEGACY_APP_STATE_STORAGE_KEY,
  saveAppState,
  activateDataSet,
  initAppStatePersistence,
  releaseUnusedUpload,
  storedLastDataSet,
  checkPlanImport,
  findUnknownPlanIds,
  importPlanAsNew,
  switchPlan,
  createPlan,
  duplicatePlan,
  renamePlan,
  deletePlan,
  syncPlanIndex,
  nextPlanName,
  planNameFromFileName,
  exportFileName,
  exportPlanJson,
  makeDataSetStamp,
  dataSetMismatchMessage,
} from './persistence'
import { useBlockStore, makeEmptyBlock, makeEmptySubPlan, selectAppState } from './blockStore'
import { parseAppState } from '../data/loader'
import { usePlansStore, plansOfDataSet } from './plansStore'
import { legacyPlanStorageKey, legacyPlanIndexKey, legacyPlanKey, planKey, PLAN_KEY_PREFIX, PLAN_LIST_KEY, GAME_DATA_SOURCE_KEY } from './sourceId'
import { HEX_COLOR_RE } from '../data/blockColors'
import { useGameDataStore } from './gameDataStore'
import { makeFakeIndexedDb } from '../test/fakeIndexedDb'
import type { AppState, GameData, Block, GameRecipeNode, PlanEntry, PlanIndex } from '../data/types'

const T0 = '2026-01-01T00:00:00.000Z'

/** The stored plan list; throws when there is none. */
function storedList(): PlanIndex {
  return JSON.parse(store[PLAN_LIST_KEY]) as PlanIndex
}

/** The stored entries of one data set. */
function plansOf(dataSet: string): PlanEntry[] {
  return storedList().plans.filter(p => p.dataSet === dataSet)
}

/** What another tab does when it deletes an upload with its last plan: the list loses the data set's plans and their keys go. */
function removeUploadElsewhere(dataSet: string): void {
  const list = storedList()
  const gone = list.plans.filter(p => p.dataSet === dataSet)
  const lastPlanId = gone.some(p => p.id === list.lastPlanId) ? null : list.lastPlanId
  store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId, plans: list.plans.filter(p => p.dataSet !== dataSet) })
  for (const p of gone) delete store[planKey(p.id)]
}

/** Storage key of the plan this tab has open. */
const KEY = () => planKey(usePlansStore.getState().activePlanId!)

/** Storage key of the first stored plan of a data set. */
const firstPlanKey = (dataSet: string) => planKey(plansOf(dataSet)[0].id)

function loadedStatus(sourceId: string) {
  return { type: 'loaded' as const, gameData: {} as unknown as GameData, sourceId }
}

function planBody(blockName: string): string {
  const block = makeEmptyBlock(blockName)
  return JSON.stringify({ blocks: [block], activeBlockId: block.id })
}

/** Adds a plan of a data set to the stored list (new layout) with its content, and makes it the stored lastPlanId. */
function storePlan(dataSet: string, blockName: string, body: unknown = planBody(blockName)): string {
  const list: PlanIndex = store[PLAN_LIST_KEY] ? storedList() : { lastPlanId: null, plans: [] }
  const id = crypto.randomUUID()
  list.plans.push({ id, name: nextPlanName(list.plans.filter(p => p.dataSet === dataSet)), dataSet, updatedAt: T0 })
  list.lastPlanId = id
  store[PLAN_LIST_KEY] = JSON.stringify(list)
  store[planKey(id)] = typeof body === 'string' ? body : JSON.stringify(body)
  return id
}

/** Seeds the old layout: a data set's plan index with the content of each plan (a null block name leaves the content out). */
function seedLegacyIndex(sourceId: string, activeId: string, entries: [id: string, name: string, blockName: string | null][]): void {
  store[legacyPlanIndexKey(sourceId)] = JSON.stringify({ activePlanId: activeId, plans: entries.map(([id, name]) => ({ id, name })) })
  for (const [id, , blockName] of entries) if (blockName !== null) store[legacyPlanKey(sourceId, id)] = planBody(blockName)
}

/** Seeds the layout of a data set that held one plan. */
function seedLegacySingle(sourceId: string, blockName: string): void {
  store[legacyPlanStorageKey(sourceId)] = planBody(blockName)
}

// ---------------------------------------------------------------------------
// localStorage mock
// ---------------------------------------------------------------------------

const store: Record<string, string> = {}
const localStorageMock = {
  getItem: vi.fn((key: string) => store[key] ?? null),
  setItem: vi.fn((key: string, value: string) => { store[key] = value }),
  removeItem: vi.fn((key: string) => { delete store[key] }),
  clear: vi.fn(() => { for (const k in store) delete store[k] }),
  key: vi.fn((i: number) => Object.keys(store)[i] ?? null),
  get length() { return Object.keys(store).length },
}
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
})

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  localStorageMock.clear()
  vi.clearAllMocks()
  const block = makeEmptyBlock('Default')
  useBlockStore.setState({
    blocks: [block],
    activeBlockId: block.id,
    horizonTechnologyIds: [],
    defaultMachineOverrides: {},
    history: {},
  })
  useGameDataStore.setState({ status: { type: 'empty' } })
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// saveAppState
// ---------------------------------------------------------------------------

describe('saveAppState', () => {
  it('writes the current app state under the active data set key', () => {
    const unsub = initAppStatePersistence()
    activateDataSet('nullius')
    vi.clearAllMocks()
    const block = makeEmptyBlock('Iron Setup')
    useBlockStore.setState({ blocks: [block], activeBlockId: block.id, history: {} })
    saveAppState()
    const key = KEY()
    unsub()
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      key,
      expect.stringContaining('"Iron Setup"'),
    )
  })

  it('is a no-op while no data set is active', () => {
    saveAppState()
    expect(localStorageMock.setItem).not.toHaveBeenCalled()
  })

  it('does not throw when localStorage.setItem throws', () => {
    const unsub = initAppStatePersistence()
    activateDataSet('nullius')
    unsub()
    localStorageMock.setItem.mockImplementationOnce(() => { throw new Error('QuotaExceededError') })
    activateDataSet('nullius')
    expect(() => saveAppState()).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// initAppStatePersistence
// ---------------------------------------------------------------------------

describe('initAppStatePersistence', () => {
  it('auto-saves when the blocks change', () => {
    const unsub = initAppStatePersistence()
    activateDataSet('nullius')
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    const key = KEY()
    unsub()
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      key,
      expect.stringContaining('iron-plate'),
    )
  })

  it('does not save when only non-block state changes', () => {
    const unsub = initAppStatePersistence()
    activateDataSet('nullius')
    vi.clearAllMocks()
    // Change history (not blocks) — should not trigger a save.
    useBlockStore.setState({ history: { 'some-id': { undoStack: [], redoStack: [] } } })
    unsub()
    expect(localStorageMock.setItem).not.toHaveBeenCalled()
  })

  it('stops auto-saving after unsubscribe', () => {
    const unsub = initAppStatePersistence()
    activateDataSet('nullius')
    unsub()
    vi.clearAllMocks()
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    expect(localStorageMock.setItem).not.toHaveBeenCalled()
  })

  it('does not save while no data set has loaded', () => {
    const unsub = initAppStatePersistence()
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    unsub()
    expect(localStorageMock.setItem).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Per-data-set plans
// ---------------------------------------------------------------------------

describe('switching data sets', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub() })

  it('swaps in the plan stored for the newly loaded data set', () => {
    storePlan('nullius', 'Nullius plan')
    storePlan('seablock', 'Seablock plan')
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].name).toBe('Nullius plan')
    useGameDataStore.setState({ status: loadedStatus('seablock') })
    expect(useBlockStore.getState().blocks[0].name).toBe('Seablock plan')
  })

  it('starts a data set without a stored plan empty', () => {
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useGameDataStore.setState({ status: loadedStatus('seablock') })
    const { blocks } = useBlockStore.getState()
    expect(blocks).toHaveLength(1)
    expect(blocks[0].products, 'products of the old data set must not leak').toEqual([])
  })

  it('does not overwrite the old plan when switching', () => {
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useGameDataStore.setState({ status: loadedStatus('seablock') })
    expect(store[firstPlanKey('nullius')]).toContain('iron-plate')
    expect(store[firstPlanKey('seablock')]).not.toContain('iron-plate')
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].products[0]?.itemId).toBe('iron-plate')
  })

  it('does not reset the plan when the same data set loads again', () => {
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].products).toHaveLength(1)
  })

  it('loads a stored plan with block-level goals as products and saves it in the new shape', () => {
    const block = { ...makeEmptyBlock('Legacy'), products: undefined, goals: [{ id: 'g1', itemId: 'iron-plate', rate: 60 }] }
    storePlan('nullius', 'Legacy', { blocks: [block], activeBlockId: block.id })
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].products).toEqual([{ id: 'g1', itemId: 'iron-plate', extraRate: 60 }])
    useBlockStore.getState().toggleImportOff('benzene') // any change triggers a save
    const saved = JSON.parse(store[KEY()])
    expect(saved.blocks[0].products).toEqual([{ id: 'g1', itemId: 'iron-plate', extraRate: 60 }])
    expect(saved.blocks[0], 'saved block has no legacy goals').not.toHaveProperty('goals')
  })

  it('saves a served list, loads it back, and saves a plan without one with no key', () => {
    const source = { ...makeEmptyBlock('S'), id: 's' }
    const consumer = { ...makeEmptyBlock('C'), id: 'c', inputConnections: [{ id: 'c1', itemId: 'plate', fromBlockId: 's' }] }
    const other = { ...makeEmptyBlock('D'), id: 'd', inputConnections: [{ id: 'c2', itemId: 'plate', fromBlockId: 's' }] }
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.setState({ blocks: [source, consumer, other], activeBlockId: 's', history: {} })
    useBlockStore.getState().moveServed('s', 'plate', { kind: 'block', blockId: 'd' }, 0, [{ kind: 'block', blockId: 'c' }, { kind: 'block', blockId: 'd' }])
    const saved = JSON.parse(store[KEY()])
    expect(saved.blocks[0].servedOrder).toEqual({ plate: [{ kind: 'block', blockId: 'd' }, { kind: 'block', blockId: 'c' }] })
    expect(saved.blocks[1]).not.toHaveProperty('servedOrder')
    expect(parseAppState(saved).blocks[0].servedOrder).toEqual(saved.blocks[0].servedOrder)
    useBlockStore.getState().resetServedOrder('s', 'plate')
    expect(JSON.parse(store[KEY()]).blocks[0]).not.toHaveProperty('servedOrder')
  })

  it('round-trips a served list with area, tied and share keys, and saves what the group commands write', () => {
    const source = { ...makeEmptyBlock('S'), id: 's' }
    const consumer = { ...makeEmptyBlock('C'), id: 'c', inputConnections: [{ id: 'c1', itemId: 'plate', fromBlockId: 's' }] }
    const other = { ...makeEmptyBlock('D'), id: 'd', inputConnections: [{ id: 'c2', itemId: 'plate', fromBlockId: 's' }] }
    const list = [
      { kind: 'block' as const, blockId: 'c', areaId: 'x' },
      { kind: 'block' as const, blockId: 'c', share: 30 },
      { kind: 'block' as const, blockId: 'd', tied: true as const, share: 70 },
    ]
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.setState({ blocks: [{ ...source, servedOrder: { plate: list } }, consumer, other], activeBlockId: 's', history: {} })
    useBlockStore.getState().toggleImportOff('benzene') // any change triggers a save
    const saved = JSON.parse(store[KEY()])
    expect(saved.blocks[0].servedOrder).toStrictEqual({ plate: list })
    expect(parseAppState(saved).blocks[0].servedOrder).toStrictEqual({ plate: list })
    useBlockStore.getState().setServedTied('s', 'plate', { kind: 'block', blockId: 'c' }, true, [])
    expect(JSON.parse(store[KEY()]).blocks[0].servedOrder.plate[1]).toStrictEqual({ kind: 'block', blockId: 'c', tied: true, share: 30 })
  })

  it('loads a stored plan with the old sourcing keys as rules and saves it with sourceRules only', () => {
    const { sourceRules: _rules, ...rest } = makeEmptyBlock('Old')
    void _rules
    const block = {
      ...rest,
      itemSourcing: { ore: 'connections-first', plate: 'byproducts-first', gear: 'byproducts-first' },
      noImportItems: ['plate', 'water'],
    }
    storePlan('nullius', 'Old', { blocks: [block], activeBlockId: block.id })
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    const expected = {
      ore: { makeHere: 'after-blocks' },
      plate: { importOff: true },
      gear: { makeHere: 'off' },
      water: { importOff: true },
    }
    expect(useBlockStore.getState().blocks[0].sourceRules).toEqual(expected)
    useBlockStore.getState().toggleImportOff('benzene') // any change triggers a save
    useBlockStore.getState().toggleImportOff('benzene')
    const saved = JSON.parse(store[KEY()]).blocks[0]
    expect(saved.sourceRules).toEqual(expected)
    for (const key of ['itemSourcing', 'noImportItems', 'connectionsFirstItems']) expect(saved, `saved block has no ${key}`).not.toHaveProperty(key)
  })

  it('leaves the plan alone when loading fails', () => {
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useGameDataStore.setState({ status: { type: 'error', message: 'boom' } })
    expect(useBlockStore.getState().blocks[0].products).toHaveLength(1)
    useBlockStore.getState().addProduct({ id: 'g2', itemId: 'copper-plate', extraRate: 60 })
    expect(store[KEY()]).toContain('copper-plate')
  })

  it('starts empty when the stored plan is unreadable', () => {
    storePlan('seablock', 'Broken', 'not json')
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useGameDataStore.setState({ status: loadedStatus('seablock') })
    expect(useBlockStore.getState().blocks[0].products).toEqual([])
  })

  it('keeps an unreadable stored plan under :corrupt instead of overwriting it', () => {
    useGameDataStore.setState({ status: loadedStatus('seablock') })
    const key = KEY()
    unsub()
    localStorageMock.setItem(key, 'not json')
    unsub = initAppStatePersistence()
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useGameDataStore.setState({ status: loadedStatus('seablock') })
    expect(store[key + ':corrupt'], 'raw value is recoverable').toBe('not json')
    expect(plansOf('seablock'), 'the plan stays in the list').toHaveLength(1)
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    expect(store[key + ':corrupt']).toBe('not json')
    expect(store[key]).toContain('iron-plate')
  })
})

describe('autosave while game data loads', () => {
  it('does not write while a data set is loading', () => {
    const unsub = initAppStatePersistence()
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    useGameDataStore.setState({ status: { type: 'loading' } })
    const before = { ...store }
    useBlockStore.getState().addProduct({ id: 'g9', itemId: 'iron-plate', extraRate: 1 })
    expect(store).toEqual(before)
    unsub()
  })
})


/** Stand in for a new tab: clean up this one, empty the stores and start again. Returns the new cleanup. */
function restart(cleanup: () => void): () => void {
  cleanup()
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
  useGameDataStore.setState({ status: { type: 'empty' } })
  return initAppStatePersistence()
}

/** Make `setItem` throw for the keys `refuses` names (quota exceeded) until the returned function is called. */
function refuseWrites(refuses: (key: string) => boolean): () => void {
  localStorageMock.setItem.mockImplementation((key: string, value: string) => {
    if (refuses(key)) throw new DOMException('full', 'QuotaExceededError')
    store[key] = value
  })
  return () => localStorageMock.setItem.mockImplementation((key: string, value: string) => { store[key] = value })
}

describe('research horizon', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub() })

  it('autosaves when only the horizon changes', () => {
    activateDataSet('nullius')
    vi.clearAllMocks()
    useBlockStore.getState().setHorizonTechnologyIds(['x'])
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      KEY(),
      expect.stringContaining('"horizonTechnologyIds":["x"]'),
    )
  })

  it('autosaves when only the active block changes', () => {
    activateDataSet('nullius')
    useBlockStore.getState().addBlock()
    const [first, second] = useBlockStore.getState().blocks
    useBlockStore.getState().setActiveBlock(first.id)
    vi.clearAllMocks()
    useBlockStore.getState().setActiveBlock(second.id)
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      KEY(),
      expect.stringContaining(`"activeBlockId":"${second.id}"`),
    )
  })

  it('autosaves when only the default machine overrides change', () => {
    activateDataSet('nullius')
    vi.clearAllMocks()
    useBlockStore.getState().setDefaultMachine('crafting', 'asm-2')
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      KEY(),
      expect.stringContaining('"defaultMachineOverrides":{"crafting":"asm-2"}'),
    )
  })

  it('restores a stored horizon on activation', () => {
    const block = makeEmptyBlock('Stored')
    storePlan('nullius', 'Stored', { blocks: [block], activeBlockId: block.id, horizonTechnologyIds: ['y'] })
    activateDataSet('nullius')
    expect(useBlockStore.getState().horizonTechnologyIds).toEqual(['y'])
  })

  it('resets the horizon when the stored plan is corrupt', () => {
    useBlockStore.getState().setHorizonTechnologyIds(['z'])
    storePlan('nullius', 'Broken', 'not json')
    activateDataSet('nullius')
    expect(useBlockStore.getState().horizonTechnologyIds).toEqual([])
  })
})

describe('custom plans', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub() })

  it('activating a second upload keeps the first one\'s plans', () => {
    const a = storePlan('custom:a.json#1', 'A')
    useGameDataStore.setState({ status: loadedStatus('custom:b.json#2') })
    expect(storedList().plans.map(p => p.dataSet).sort()).toEqual(['custom:a.json#1', 'custom:b.json#2'])
    expect(store[planKey(a)]).toBeDefined()
  })
})

describe('storedLastDataSet', () => {
  it('names the data set of the plan lastPlanId points at', () => {
    storePlan('nullius', 'N')
    storePlan('custom:a.json#1', 'A')
    expect(storedLastDataSet()).toBe('custom:a.json#1')
  })

  it('is null for a missing list, an unreadable list and a null lastPlanId', () => {
    expect(storedLastDataSet()).toBeNull()
    store[PLAN_LIST_KEY] = 'not json'
    expect(storedLastDataSet()).toBeNull()
    delete store[PLAN_LIST_KEY]
    storePlan('nullius', 'N')
    store[PLAN_LIST_KEY] = JSON.stringify({ ...storedList(), lastPlanId: null })
    expect(storedLastDataSet()).toBeNull()
  })
})

describe('releaseUnusedUpload', () => {
  const ID = 'custom:x.json#0000000a'
  const seed = () => ({ [ID]: { json: '{}', filename: 'x.json', uploadedAt: T0 } })
  const stub = (opts: Parameters<typeof makeFakeIndexedDb>[0] = {}) => {
    const fake = makeFakeIndexedDb({ version: 2, records: seed(), ...opts })
    vi.stubGlobal('indexedDB', fake.factory)
    return fake
  }
  afterEach(() => { vi.unstubAllGlobals() })

  it('deletes an upload no listed plan uses', async () => {
    const fake = stub()
    storePlan('nullius', 'N')
    expect(await releaseUnusedUpload(ID)).toBe(true)
    expect(fake.records.has(ID)).toBe(false)
  })

  it('keeps an upload a listed plan uses', async () => {
    const fake = stub()
    storePlan(ID, 'X')
    expect(await releaseUnusedUpload(ID)).toBe(false)
    expect(fake.records.has(ID)).toBe(true)
  })

  it('rechecks the list inside the database request, so a plan stored meanwhile keeps the upload', async () => {
    const fake = stub()
    storePlan('nullius', 'N')
    const p = releaseUnusedUpload(ID)
    storePlan(ID, 'X')
    expect(await p).toBe(false)
    expect(fake.records.has(ID)).toBe(true)
  })

  it('keeps an upload while this tab holds a memory-only plan of it', async () => {
    const fake = stub()
    storePlan('nullius', 'N')
    const unsub = initAppStatePersistence()
    localStorageMock.setItem.mockImplementation((key: string, value: string) => {
      if (key === PLAN_LIST_KEY) throw new DOMException('quota', 'QuotaExceededError')
      store[key] = value
    })
    useGameDataStore.setState({ status: loadedStatus(ID) })
    expect(usePlansStore.getState().plans.some(p => p.dataSet === ID)).toBe(true)
    expect(storedList().plans.some(p => p.dataSet === ID)).toBe(false)
    expect(await releaseUnusedUpload(ID)).toBe(false)
    expect(fake.records.has(ID)).toBe(true)
    localStorageMock.setItem.mockImplementation((key: string, value: string) => { store[key] = value })
    unsub()
  })

  it('keeps the upload when the list is unreadable or missing', async () => {
    const fake = stub()
    expect(await releaseUnusedUpload(ID), 'missing').toBe(false)
    store[PLAN_LIST_KEY] = 'not json'
    expect(await releaseUnusedUpload(ID), 'unreadable').toBe(false)
    expect(fake.records.has(ID)).toBe(true)
  })

  it('ignores a bundled id without opening the database', async () => {
    const fake = stub()
    expect(await releaseUnusedUpload('nullius')).toBe(false)
    expect(fake.log).toEqual([])
  })

  it('resolves false on a database error', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no database') } })
    storePlan('nullius', 'N')
    await expect(releaseUnusedUpload(ID)).resolves.toBe(false)
  })

  it('is not triggered by deleting the only plan of an upload, which leaves a fresh Plan 1', async () => {
    const fake = stub()
    const unsub = initAppStatePersistence()
    useGameDataStore.setState({ status: loadedStatus(ID) })
    const only = usePlansStore.getState().plans[0].id
    expect(deletePlan(only)).toEqual({ type: 'ok' })
    await new Promise(r => setTimeout(r, 10))
    expect(plansOf(ID)).toHaveLength(1)
    expect(fake.records.has(ID)).toBe(true)
    unsub()
  })
})

describe('migration of older layouts', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub() })

  const SEA = 'kompetenz-seablock'
  const UPLOAD = 'custom:x.json#0000000a'
  const pairs = () => storedList().plans.map(p => [p.id, p.dataSet])
  const oldKeys = () => Object.keys(store).filter(k => !k.endsWith(':corrupt') && (k.startsWith('factorio-planner:plan-index:') || k.startsWith('factorio-planner:app-state') || (k.startsWith(PLAN_KEY_PREFIX) && k.slice(PLAN_KEY_PREFIX.length).includes('/'))))
  const seedAllLayouts = () => {
    seedLegacyIndex(SEA, 's1', [['s1', 'Sea one', 'sea body']])
    seedLegacyIndex('nullius', 'n2', [['n1', 'N one', 'n1 body'], ['n2', 'N two', 'n2 body']])
    seedLegacyIndex(UPLOAD, 'c1', [['c1', 'C one', 'c1 body']])
  }

  it('M1: moves every data set\'s plans into one list, keeps names and contents, removes the old keys', () => {
    seedAllLayouts()
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    const raws = { n1: store[legacyPlanKey('nullius', 'n1')], n2: store[legacyPlanKey('nullius', 'n2')], s1: store[legacyPlanKey(SEA, 's1')], c1: store[legacyPlanKey(UPLOAD, 'c1')] }
    unsub = restart(unsub)
    expect(pairs()).toEqual([['n1', 'nullius'], ['n2', 'nullius'], ['s1', SEA], ['c1', UPLOAD]])
    expect(storedList().plans.map(p => p.name)).toEqual(['N one', 'N two', 'Sea one', 'C one'])
    expect(storedList().lastPlanId).toBe('n2')
    for (const [id, raw] of Object.entries(raws)) expect(store[planKey(id)], id).toBe(raw)
    expect(oldKeys()).toEqual([])
    const [n1, n2] = storedList().plans
    expect(n2.updatedAt > n1.updatedAt).toBe(true)
  })

  it('M2: with no stored game data source, the first upload\'s active plan is last opened', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', 'n']])
    seedLegacyIndex(UPLOAD, 'c2', [['c1', 'C1', 'c1'], ['c2', 'C2', 'c2']])
    unsub = restart(unsub)
    expect(storedList().lastPlanId).toBe('c2')
  })

  it('M3: with a source that has no plans, no plan is last opened, and the old active plan reopens through updatedAt', () => {
    seedLegacyIndex('nullius', 'n2', [['n1', 'N1', 'n1'], ['n2', 'N2', 'n2']])
    store[GAME_DATA_SOURCE_KEY] = SEA
    unsub = restart(unsub)
    expect(storedList().lastPlanId).toBeNull()
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(usePlansStore.getState().activePlanId).toBe('n2')
  })

  it('M4: a single-plan key becomes "Plan 1", or the next plan of a data set that has an index', () => {
    seedLegacySingle('nullius', 'Single')
    const raw = store[legacyPlanStorageKey('nullius')]
    unsub = restart(unsub)
    expect(storedList().plans.map(p => [p.name, p.dataSet])).toEqual([['Plan 1', 'nullius']])
    expect(store[planKey(storedList().plans[0].id)]).toBe(raw)
    expect(store[legacyPlanStorageKey('nullius')]).toBeUndefined()

    localStorageMock.clear()
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    seedLegacyIndex('nullius', 'n1', [['n1', 'Alpha', 'a']])
    seedLegacySingle('nullius', 'Single')
    unsub = restart(unsub)
    expect(storedList().plans.map(p => p.name)).toEqual(['Alpha', 'Plan 2'])
    expect(storedList().lastPlanId).toBe(storedList().plans[1].id)
  })

  it('M4: adopts an old plan that appears after a first migration as the next plan and the last opened one', () => {
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    unsub = restart(unsub)
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    unsub = restart(unsub)
    seedLegacySingle('nullius', 'Re-seeded')
    unsub = restart(unsub)
    expect(storedList().plans.map(p => p.name)).toEqual(['Plan 1', 'Plan 2'])
    expect(storedList().lastPlanId).toBe(storedList().plans[1].id)
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].name).toBe('Re-seeded')
    expect(store[legacyPlanStorageKey('nullius')]).toBeUndefined()
  })

  it('M5: the global key becomes a plan of the stored source and is removed; without a source it belongs to no data set until one loads', () => {
    store[LEGACY_APP_STATE_STORAGE_KEY] = planBody('Global plan')
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    unsub = restart(unsub)
    expect(pairs().map(p => p[1])).toEqual(['nullius'])
    expect(store[LEGACY_APP_STATE_STORAGE_KEY]).toBeUndefined()
    expect(storedList().lastPlanId).toBe(storedList().plans[0].id)

    localStorageMock.clear()
    store[LEGACY_APP_STATE_STORAGE_KEY] = planBody('Global plan')
    unsub = restart(unsub)
    expect(pairs().map(p => p[1])).toEqual([null])
    useGameDataStore.setState({ status: loadedStatus(SEA) })
    expect(storedList().plans.map(p => p.dataSet)).toEqual([SEA])
    expect(usePlansStore.getState().activePlanId).toBe(storedList().plans[0].id)
    expect(useBlockStore.getState().blocks[0].name).toBe('Global plan')
    expect(storedList().lastPlanId).toBe(storedList().plans[0].id)
  })

  it('M5: the global key is adopted next to a data set\'s own plans, which stay the ones reopened', () => {
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    seedLegacySingle('nullius', 'Own plan')
    store[LEGACY_APP_STATE_STORAGE_KEY] = planBody('Global')
    unsub = restart(unsub)
    expect(storedList().plans.map(p => p.name)).toEqual(['Plan 1', 'Plan 2'])
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].name).toBe('Own plan')
  })

  it('M6: runs at every start and the second run changes nothing', () => {
    seedAllLayouts()
    unsub = restart(unsub)
    const first = store[PLAN_LIST_KEY]
    vi.clearAllMocks()
    unsub = restart(unsub)
    expect(localStorageMock.setItem.mock.calls.filter(([k]) => k === PLAN_LIST_KEY)).toEqual([])
    expect(store[PLAN_LIST_KEY]).toBe(first)
  })

  it('M7: a crash after the copy lists the plan, and one after the list write leaves no duplicate', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'N one', null]])
    const body = planBody('copied')
    store[planKey('n1')] = body
    unsub = restart(unsub)
    expect(pairs()).toEqual([['n1', 'nullius']])
    expect(store[planKey('n1')]).toBe(body)

    localStorageMock.clear()
    store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: 'n1', plans: [{ id: 'n1', name: 'N one', dataSet: 'nullius', updatedAt: T0 }] })
    store[planKey('n1')] = planBody('old copy')
    seedLegacyIndex('nullius', 'n1', [['n1', 'N one', 'newer']])
    const newer = store[legacyPlanKey('nullius', 'n1')]
    unsub = restart(unsub)
    expect(pairs()).toEqual([['n1', 'nullius']])
    expect(store[planKey('n1')]).toBe(newer)
    expect(oldKeys()).toEqual([])
  })

  it('M8: a plan whose copy fails stays under its old key, is not listed, and is moved at a later start', () => {
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    seedLegacyIndex('nullius', 'n2', [['n1', 'N1', 'n1 body'], ['n2', 'N2', 'n2 body']])
    const n2 = store[legacyPlanKey('nullius', 'n2')]
    const allow = refuseWrites(k => k === planKey('n2'))
    unsub = restart(unsub)
    expect(pairs()).toEqual([['n1', 'nullius']])
    expect(storedList().lastPlanId).toBe('n1')
    expect(store[legacyPlanIndexKey('nullius')]).toBeDefined()
    expect(store[legacyPlanKey('nullius', 'n2')]).toBe(n2)
    expect(store[legacyPlanKey('nullius', 'n1')]).toBeUndefined()
    allow()
    unsub = restart(unsub)
    expect(pairs()).toEqual([['n1', 'nullius'], ['n2', 'nullius']])
    expect(store[legacyPlanIndexKey('nullius')]).toBeUndefined()
    expect(store[planKey('n2')]).toBe(n2)
    expect(storedList().lastPlanId).toBe('n1')
  })

  it('M9: a quota error on the list write keeps every old key and lists each plan once after a retry', () => {
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    seedLegacyIndex('nullius', 'n1', [['n1', 'N1', 'n1 body']])
    seedLegacySingle(SEA, 'Sea single')
    const n1 = store[legacyPlanKey('nullius', 'n1')]
    const allow = refuseWrites(k => k === PLAN_LIST_KEY)
    unsub = restart(unsub)
    expect(store[planKey('n1')]).toBe(n1)
    expect(store[legacyPlanIndexKey('nullius')]).toBeDefined()
    expect(store[legacyPlanStorageKey(SEA)]).toBeDefined()
    expect(Object.keys(store).filter(k => k.startsWith(PLAN_KEY_PREFIX))).toEqual([planKey('n1')])
    expect(usePlansStore.getState().plans.map(p => p.id)).toEqual(['n1'])
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(usePlansStore.getState().activePlanId).toBe('n1')
    allow()
    unsub = restart(unsub)
    expect(storedList().plans.map(p => [p.dataSet])).toEqual([['nullius'], [SEA]])
    expect(new Set(storedList().plans.map(p => p.id)).size).toBe(2)
    expect(oldKeys()).toEqual([])
  })

  it('M10: an unreadable old index is quarantined and its plans become "Plan N" in id order', () => {
    store[legacyPlanIndexKey('nullius')] = 'not json'
    store[legacyPlanKey('nullius', 'b')] = planBody('B')
    store[legacyPlanKey('nullius', 'a')] = planBody('A')
    unsub = restart(unsub)
    expect(store[legacyPlanIndexKey('nullius') + ':corrupt']).toBe('not json')
    expect(storedList().plans.map(p => [p.name, p.dataSet])).toEqual([['Plan 1', 'nullius'], ['Plan 2', 'nullius']])
    const [plan1, plan2] = storedList().plans
    expect(JSON.parse(store[planKey(plan1.id)]).blocks[0].name, 'old id a is Plan 1').toBe('A')
    expect(JSON.parse(store[planKey(plan2.id)]).blocks[0].name, 'old id b is Plan 2').toBe('B')
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(oldKeys()).toEqual([])
  })

  it('M11: an old :corrupt copy of a plan follows it unless the new one already has one', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', 'n']])
    store[legacyPlanKey('nullius', 'n1') + ':corrupt'] = 'bad'
    store[legacyPlanIndexKey('nullius') + ':corrupt'] = 'keep me'
    unsub = restart(unsub)
    expect(store[planKey('n1') + ':corrupt']).toBe('bad')
    expect(store[legacyPlanKey('nullius', 'n1') + ':corrupt']).toBeUndefined()
    expect(store[legacyPlanIndexKey('nullius') + ':corrupt']).toBe('keep me')

    store[legacyPlanKey('nullius', 'n1') + ':corrupt'] = 'older'
    unsub = restart(unsub)
    expect(store[planKey('n1') + ':corrupt']).toBe('bad')
    expect(store[legacyPlanKey('nullius', 'n1') + ':corrupt']).toBe('older')
  })

  it('M12: an unreadable old plan is copied as it is and quarantined when loaded', () => {
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', null]])
    store[legacyPlanKey('nullius', 'n1')] = 'not json'
    unsub = restart(unsub)
    expect(store[planKey('n1')]).toBe('not json')
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(store[planKey('n1') + ':corrupt']).toBe('not json')
    expect(pairs()).toEqual([['n1', 'nullius']])
    expect(useBlockStore.getState().blocks[0].name).toBe('Factory')
  })

  it('M13: a plan id used by two data sets gets a fresh id in the second', () => {
    seedLegacyIndex('nullius', 'p', [['p', 'In nullius', 'nullius body']])
    seedLegacyIndex(UPLOAD, 'p', [['p', 'In upload', 'upload body']])
    const raws = [store[legacyPlanKey('nullius', 'p')], store[legacyPlanKey(UPLOAD, 'p')]]
    unsub = restart(unsub)
    const plans = storedList().plans
    expect(plans.map(p => [p.name, p.dataSet])).toEqual([['In nullius', 'nullius'], ['In upload', UPLOAD]])
    expect(plans[0].id).toBe('p')
    expect(plans[1].id).not.toBe('p')
    expect(store[planKey('p')]).toBe(raws[0])
    expect(store[planKey(plans[1].id)]).toBe(raws[1])
  })

  it('M14: a plan body no index lists is added after the indexed plans, named "Plan N"', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'Alpha', 'a']])
    store[legacyPlanKey('nullius', 'z')] = planBody('orphan')
    unsub = restart(unsub)
    expect(storedList().plans.map(p => p.name)).toEqual(['Alpha', 'Plan 2'])
    expect(store[legacyPlanKey('nullius', 'z')]).toBeUndefined()
  })

  it('M15: a listed plan without a body is listed on a first run, but a plan deleted since is not brought back', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'Empty', null]])
    unsub = restart(unsub)
    expect(pairs()).toEqual([['n1', 'nullius']])

    localStorageMock.clear()
    store[GAME_DATA_SOURCE_KEY] = 'nullius'
    seedLegacyIndex('nullius', 'n1', [['n1', 'N1', 'n1 body'], ['n2', 'N2', 'n2 body']])
    const allow = refuseWrites(k => k === planKey('n2'))
    unsub = restart(unsub)
    allow()
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(deletePlan('n1')).toEqual({ type: 'ok' })
    unsub = restart(unsub)
    expect(storedList().plans.map(p => p.id)).not.toContain('n1')
    expect(storedList().plans.some(p => p.id === 'n2')).toBe(true)
  })

  it('M16: an old index re-seeded by a tab still on the previous version is merged at the next start', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', 'old']])
    unsub = restart(unsub)
    const list = store[PLAN_LIST_KEY]
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', 'newer']])
    const newer = store[legacyPlanKey('nullius', 'n1')]
    unsub = restart(unsub)
    expect(store[planKey('n1')]).toBe(newer)
    expect(store[PLAN_LIST_KEY]).toBe(list)
    expect(oldKeys()).toEqual([])
  })

  it('M17: a source id with a trailing slash still picks Seablock', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', 'n']])
    seedLegacyIndex(SEA + '/', 's1', [['s1', 'S', 's']])
    store[GAME_DATA_SOURCE_KEY] = SEA + '/'
    unsub = restart(unsub)
    expect(storedList().lastPlanId).toBe('s1')
    expect(pairs()).toEqual([['n1', 'nullius'], ['s1', SEA]])
  })

  it('M18: an unreadable plan list is quarantined and rebuilt from the plan keys; the next data set adopts them', () => {
    store[PLAN_LIST_KEY] = 'nope'
    store[planKey('b')] = planBody('B')
    store[planKey('a')] = planBody('A')
    unsub = restart(unsub)
    expect(store[PLAN_LIST_KEY + ':corrupt']).toBe('nope')
    expect(storedList().plans.map(p => [p.id, p.name, p.dataSet])).toEqual([['a', 'Plan 1', null], ['b', 'Plan 2', null]])
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(storedList().plans.map(p => p.dataSet)).toEqual(['nullius', 'nullius'])
  })

  it('M19: a first visit writes nothing at startup', () => {
    vi.clearAllMocks()
    unsub = restart(unsub)
    expect(localStorageMock.setItem).not.toHaveBeenCalled()
    expect(usePlansStore.getState().plans).toEqual([])
  })

  it('shows the plan of a migrated data set when it loads, and a first visit starts with one empty "Plan 1"', () => {
    seedLegacySingle('nullius', 'Old plan')
    unsub = restart(unsub)
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(useBlockStore.getState().blocks[0].name).toBe('Old plan')

    localStorageMock.clear()
    unsub = restart(unsub)
    useGameDataStore.setState({ status: loadedStatus(SEA) })
    expect(plansOf(SEA).map(p => p.name)).toEqual(['Plan 1'])
    expect(useBlockStore.getState().blocks[0].name).toBe('Factory')
  })
})

describe('plan list', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub() })

  it('falls back to the first plan of the data set when the last plan id is unknown', () => {
    store[PLAN_LIST_KEY] = JSON.stringify({
      lastPlanId: 'gone',
      plans: [{ id: 'a', name: 'A', dataSet: 'nullius', updatedAt: T0 }, { id: 'b', name: 'B', dataSet: 'nullius', updatedAt: T0 }],
    })
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    expect(usePlansStore.getState().activePlanId).toBe('a')
  })

  it('remembers the open plan across a restart', () => {
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    createPlan()
    renamePlan(usePlansStore.getState().activePlanId!, 'Second')
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    unsub = restart(unsub)
    useGameDataStore.setState({ status: loadedStatus('nullius') })
    const { plans, activePlanId } = usePlansStore.getState()
    expect(plans.find(p => p.id === activePlanId)?.name).toBe('Second')
    expect(useBlockStore.getState().blocks[0].products).toHaveLength(1)
  })
})

describe('plan actions', () => {
  let unsub: () => void
  beforeEach(() => {
    unsub = initAppStatePersistence()
    useGameDataStore.setState({ status: loadedStatus('nullius') })
  })
  afterEach(() => { unsub() })

  const plans = () => usePlansStore.getState().plans
  const activeId = () => usePlansStore.getState().activePlanId!
  const names = () => plansOfDataSet(plans(), 'nullius').map(p => p.name)
  const activeName = () => plans().find(p => p.id === activeId())!.name

  it('createPlan saves the current plan, then starts an empty "Plan 2"', () => {
    const firstKey = KEY()
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useBlockStore.setState({ history: { x: { undoStack: [], redoStack: [] } } })
    expect(createPlan()).toEqual({ type: 'ok' })
    expect(names()).toEqual(['Plan 1', 'Plan 2'])
    expect(activeName()).toBe('Plan 2')
    expect(store[firstKey]).toContain('iron-plate')
    expect(useBlockStore.getState().blocks).toHaveLength(1)
    expect(useBlockStore.getState().blocks[0].products).toEqual([])
    expect(useBlockStore.getState().history).toEqual({})
    expect(store[KEY()], 'autosave writes the new key').toBeDefined()
    expect(KEY()).not.toBe(firstKey)
  })

  it('createPlan saves a changed active block of the current plan', () => {
    const firstKey = KEY()
    const other = makeEmptyBlock('Other')
    useBlockStore.setState({ blocks: [...useBlockStore.getState().blocks, other] })
    useBlockStore.setState({ activeBlockId: other.id })
    createPlan()
    expect(JSON.parse(store[firstKey]).activeBlockId).toBe(other.id)
  })

  it('nextPlanName skips used names', () => {
    expect(nextPlanName([])).toBe('Plan 1')
    expect(nextPlanName([{ id: 'a', name: 'Plan 2', dataSet: 'nullius', updatedAt: T0 }])).toBe('Plan 3')
  })

  it('switchPlan restores the other plan and leaves the old key unchanged', () => {
    const firstId = activeId()
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    useBlockStore.getState().setHorizonTechnologyIds(['x'])
    createPlan()
    const secondKey = KEY()
    const firstContent = store[planKey(firstId)]
    expect(switchPlan(firstId)).toEqual({ type: 'ok' })
    expect(useBlockStore.getState().blocks[0].products[0]?.itemId).toBe('iron-plate')
    expect(useBlockStore.getState().horizonTechnologyIds).toEqual(['x'])
    expect(store[planKey(firstId)]).toBe(firstContent)
    expect(store[secondKey]).not.toContain('iron-plate')
    expect(storedList().lastPlanId).toBe(firstId)
  })

  it('switchPlan is a no-op for the active plan and an error for an unknown one', () => {
    const before = useBlockStore.getState().blocks
    expect(switchPlan(activeId())).toEqual({ type: 'ok' })
    expect(useBlockStore.getState().blocks).toBe(before)
    expect(switchPlan('nope').type).toBe('error')
    expect(useBlockStore.getState().blocks).toBe(before)
  })

  it('duplicatePlan copies the plan right after the source with fresh ids', () => {
    const source = makeEmptyBlock('Source')
    const consumer = { ...makeEmptyBlock('Consumer'), inputConnections: [{ id: 'c1', itemId: 'iron-plate', fromBlockId: source.id }] }
    useBlockStore.setState({
      blocks: [source, consumer],
      activeBlockId: consumer.id,
      horizonTechnologyIds: ['x'],
      defaultMachineOverrides: { crafting: 'asm-2' },
    })
    const firstId = activeId()
    createPlan()
    switchPlan(firstId)
    const sourceContent = store[planKey(firstId)]
    expect(duplicatePlan()).toEqual({ type: 'ok' })
    expect(names()).toEqual(['Plan 1', 'Plan 1 (copy)', 'Plan 2'])
    expect(activeName()).toBe('Plan 1 (copy)')
    expect(store[planKey(firstId)]).toBe(sourceContent)
    const { blocks, activeBlockId, horizonTechnologyIds, defaultMachineOverrides } = useBlockStore.getState()
    expect(defaultMachineOverrides).toEqual({ crafting: 'asm-2' })
    expect(blocks.map(b => b.name)).toEqual(['Source', 'Consumer'])
    expect(blocks.some(b => b.id === source.id || b.id === consumer.id)).toBe(false)
    expect(blocks[1].inputConnections[0].fromBlockId).toBe(blocks[0].id)
    expect(activeBlockId).toBe(blocks[1].id)
    expect(horizonTechnologyIds).toEqual(['x'])
  })

  it('duplicatePlan remaps the served lists to the copies', () => {
    const source = makeEmptyBlock('Source')
    const consumer = { ...makeEmptyBlock('Consumer'), inputConnections: [{ id: 'c1', itemId: 'iron-plate', fromBlockId: source.id }] }
    useBlockStore.setState({
      blocks: [{ ...source, servedOrder: { 'iron-plate': [{ kind: 'block', blockId: consumer.id }] } }, consumer],
      activeBlockId: consumer.id,
    })
    expect(duplicatePlan()).toEqual({ type: 'ok' })
    const { blocks } = useBlockStore.getState()
    expect(blocks[0].servedOrder?.['iron-plate'][0]).toEqual({ kind: 'block', blockId: blocks[1].id })
  })

  it('area rules survive a save round trip and duplicatePlan remaps them', () => {
    const area = (id: string, sourceRules?: Record<string, { areasOff?: string[] }>) => ({
      ...makeEmptySubPlan(id), id, area: true, ...(sourceRules ? { sourceRules } : {}),
    })
    const base = makeEmptyBlock('Block')
    const a = area('A', { plate: { areasOff: ['B'] } })
    const b = area('B')
    useBlockStore.setState({ blocks: [{ ...base, rootPlan: { ...base.rootPlan, id: 'root', subPlans: [a, b] } }], activeBlockId: base.id })
    const state = selectAppState(useBlockStore.getState())
    expect(parseAppState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(duplicatePlan()).toEqual({ type: 'ok' })
    const copy = useBlockStore.getState().blocks[0].rootPlan
    expect(copy.subPlans[1].id).not.toBe('B')
    expect(copy.subPlans[0].sourceRules).toEqual({ plate: { areasOff: [copy.subPlans[1].id] } })
  })

  it('renamePlan trims, cuts to 60 characters and refuses a blank name', () => {
    const id = activeId()
    expect(renamePlan(id, '  Late game  ')).toEqual({ type: 'ok' })
    expect(activeName()).toBe('Late game')
    expect(renamePlan(id, '   ').type).toBe('error')
    expect(activeName()).toBe('Late game')
    renamePlan(id, 'x'.repeat(100))
    expect(activeName()).toHaveLength(60)
    expect(plansOf('nullius')[0].name).toHaveLength(60)
  })

  it('deletePlan of a non-active plan removes its key and keeps the store', () => {
    const firstId = activeId()
    createPlan()
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    const before = useBlockStore.getState().blocks
    expect(deletePlan(firstId)).toEqual({ type: 'ok' })
    expect(store[planKey(firstId)]).toBeUndefined()
    expect(names()).toEqual(['Plan 2'])
    expect(useBlockStore.getState().blocks).toBe(before)
  })

  it('deletePlan of the active plan activates the next one, else the previous one', () => {
    const firstId = activeId()
    createPlan()
    createPlan()
    const [, second, third] = plans()
    switchPlan(second.id)
    deletePlan(second.id)
    expect(activeId()).toBe(third.id)
    deletePlan(third.id)
    expect(activeId()).toBe(firstId)
  })

  it('deletePlan of the only plan leaves a fresh empty "Plan 1" and never re-saves the old key', () => {
    const oldId = activeId()
    useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
    expect(deletePlan(oldId)).toEqual({ type: 'ok' })
    expect(names()).toEqual(['Plan 1'])
    expect(activeId()).not.toBe(oldId)
    expect(store[planKey(oldId)]).toBeUndefined()
    expect(useBlockStore.getState().blocks[0].products).toEqual([])
    useBlockStore.getState().addProduct({ id: 'g2', itemId: 'copper-plate', extraRate: 60 })
    expect(store[planKey(oldId)]).toBeUndefined()
  })

  it('every action errors while game data is loading or another data set is loaded', () => {
    const id = activeId()
    const listed = usePlansStore.getState()
    for (const status of [{ type: 'loading' as const }, loadedStatus('seablock')]) {
      useGameDataStore.setState({ status })
      usePlansStore.setState(listed) // the nullius plan list outlives the data set change
      expect(switchPlan('x').type).toBe('error')
      expect(createPlan().type).toBe('error')
      expect(duplicatePlan().type).toBe('error')
      expect(renamePlan(id, 'y').type).toBe('error')
      expect(deletePlan(id).type).toBe('error')
    }
    expect(names()).toEqual(['Plan 1'])
  })
})

describe('multiple tabs', () => {
  let unsub: () => void
  beforeEach(() => {
    unsub = initAppStatePersistence()
    useGameDataStore.setState({ status: loadedStatus('nullius') })
  })
  afterEach(() => { unsub() })

  const plans = () => usePlansStore.getState().plans
  const activeId = () => usePlansStore.getState().activePlanId!
  const names = () => plansOfDataSet(plans(), 'nullius').map(p => p.name)
  const activeName = () => plans().find(p => p.id === activeId())!.name
  const idOf = (name: string) => plans().find(p => p.name === name)!.id

  /** Stand in for another tab: rewrite the stored list from the current one. */
  function otherTabIndex(mutate: (stored: PlanIndex) => PlanIndex): void {
    store[PLAN_LIST_KEY] = JSON.stringify(mutate(structuredClone(storedList())))
  }
  /** Another tab appends a plan with its own stored content. */
  function otherTabCreates(id: string, name: string, dataSet = 'nullius'): void {
    otherTabIndex(s => ({ ...s, plans: [...s.plans, { id, name, dataSet, updatedAt: T0 }] }))
    store[planKey(id)] = JSON.stringify(selectAppState(useBlockStore.getState()))
  }
  /** Another tab deletes a plan (and its key). */
  function otherTabDeletes(id: string): void {
    otherTabIndex(s => ({ ...s, plans: s.plans.filter(p => p.id !== id) }))
    delete store[planKey(id)]
  }

  it('keeps a plan another tab created when this tab renames', () => {
    otherTabCreates('x', 'Plan 2')
    expect(renamePlan(activeId(), 'A')).toEqual({ type: 'ok' })
    expect(plansOf('nullius').map(p => p.name)).toEqual(['A', 'Plan 2'])
    expect(names()).toEqual(['A', 'Plan 2'])
  })

  it('createPlan after another tab created a plan lists both, the new one last and active', () => {
    otherTabCreates('x', 'Plan 2')
    createPlan()
    expect(names()).toEqual(['Plan 1', 'Plan 2', 'Plan 3'])
    expect(activeName()).toBe('Plan 3')
    expect(plansOf('nullius').map(p => p.name)).toEqual(['Plan 1', 'Plan 2', 'Plan 3'])
  })

  it('honours a plan another tab deleted', () => {
    otherTabCreates('x', 'Plan 2')
    syncPlanIndex()
    otherTabDeletes('x')
    expect(renamePlan('x', 'Nope')).toEqual({ type: 'error', message: expect.stringContaining('no longer exists') })
    createPlan()
    expect(plansOf('nullius').map(p => p.id)).not.toContain('x')
    expect(names()).toEqual(['Plan 1', 'Plan 2'])
  })

  it('keeps the stored order, and duplicate inserts after the active entry of the merged list', () => {
    const first = activeId()
    otherTabCreates('x', 'Plan 2')
    otherTabCreates('y', 'Plan 3')
    syncPlanIndex()
    expect(plans().map(p => p.id)).toEqual([first, 'x', 'y'])
    duplicatePlan()
    expect(names()).toEqual(['Plan 1', 'Plan 1 (copy)', 'Plan 2', 'Plan 3'])
  })

  it('keeps the active plan per tab and the stored one when renaming', () => {
    const mine = activeId()
    otherTabCreates('x', 'Plan 2')
    otherTabIndex(s => ({ ...s, lastPlanId: 'x' }))
    const blocks = useBlockStore.getState().blocks
    syncPlanIndex()
    expect(activeId()).toBe(mine)
    expect(useBlockStore.getState().blocks, 'block store untouched').toBe(blocks)
    renamePlan('x', 'Other')
    expect(storedList().lastPlanId, 'rename keeps the stored active plan').toBe('x')
    expect(activeId()).toBe(mine)
    switchPlan('x')
    expect(storedList().lastPlanId).toBe('x')
    switchPlan(mine)
    expect(storedList().lastPlanId).toBe(mine)
  })

  it('switches to the next plan when another tab deleted the active one, without rewriting its key', () => {
    createPlan()
    createPlan()
    const middle = idOf('Plan 2')
    switchPlan(middle)
    const next = idOf('Plan 3')
    const stored = JSON.parse(store[planKey(next)]) as AppState
    const block = makeEmptyBlock('From next')
    store[planKey(next)] = JSON.stringify({ ...stored, blocks: [block], activeBlockId: block.id })
    otherTabDeletes(middle)
    syncPlanIndex()
    expect(activeName()).toBe('Plan 3')
    expect(useBlockStore.getState().blocks[0].name).toBe('From next')
    expect(store[planKey(middle)], 'deleted key not recreated').toBeUndefined()
  })

  it('falls back to the previous plan when the deleted active plan was last', () => {
    createPlan()
    const last = activeId()
    otherTabDeletes(last)
    syncPlanIndex()
    expect(activeName()).toBe('Plan 1')
    expect(store[planKey(last)]).toBeUndefined()
  })

  it('shows a rename from another tab and leaves the loaded plan alone', () => {
    const blocks = useBlockStore.getState().blocks
    otherTabIndex(s => ({ ...s, plans: s.plans.map(p => ({ ...p, name: 'Renamed' })) }))
    syncPlanIndex()
    expect(names()).toEqual(['Renamed'])
    expect(useBlockStore.getState().blocks).toBe(blocks)
  })

  describe('guards', () => {
    it('ignores an unparsable stored index without quarantining it', () => {
      store[PLAN_LIST_KEY] = '{nope'
      syncPlanIndex()
      expect(names()).toEqual(['Plan 1'])
      expect(Object.keys(store).some(k => k.endsWith(':corrupt'))).toBe(false)
    })

    it('ignores a removed index', () => {
      delete store[PLAN_LIST_KEY]
      syncPlanIndex()
      expect(names()).toEqual(['Plan 1'])
      expect(store[PLAN_LIST_KEY]).toBeUndefined()
    })

    it('does nothing while game data is loading', () => {
      otherTabCreates('x', 'Plan 2')
      useGameDataStore.setState({ status: { type: 'loading' } as never })
      syncPlanIndex()
      expect(names()).toEqual(['Plan 1'])
    })

    it('does not touch the plans store when nothing changed', () => {
      const listener = vi.fn()
      const off = usePlansStore.subscribe(listener)
      syncPlanIndex()
      off()
      expect(listener).not.toHaveBeenCalled()
    })
  })

  it('adopts a fresh "Plan 1" after another tab deleted everything', () => {
    const old = activeId()
    const block = makeEmptyBlock('Fresh')
    store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: 'n', plans: [{ id: 'n', name: 'Plan 1', dataSet: 'nullius', updatedAt: T0 }] })
    store[planKey('n')] = JSON.stringify({ blocks: [block], activeBlockId: block.id })
    delete store[planKey(old)]
    syncPlanIndex()
    expect(plans().map(p => p.id)).toEqual(['n'])
    expect(useBlockStore.getState().blocks[0].name).toBe('Fresh')
  })

  /** Make storage refuse writes to the plan list (quota exceeded) until the returned function is called. */
  const refuseIndexWrites = () => refuseWrites(key => key === PLAN_LIST_KEY)

  describe('memory-only plans', () => {
    it('keeps a plan whose index write was refused, and lists it once a write succeeds', () => {
      const allow = refuseIndexWrites()
      createPlan()
      const created = activeId()
      expect(plansOf('nullius').map(p => p.id)).not.toContain(created)
      syncPlanIndex()
      expect(activeId(), 'still on the new plan').toBe(created)
      expect(names()).toEqual(['Plan 1', 'Plan 2'])
      allow()
      renamePlan(created, 'Kept')
      expect(plansOf('nullius').map(p => p.name)).toEqual(['Plan 1', 'Kept'])
      otherTabDeletes(created)
      syncPlanIndex()
      expect(activeId(), 'now a normal stored plan: deleted elsewhere').not.toBe(created)
    })

    it('keeps the replacement "Plan 1" of a refused deletePlan', () => {
      const only = activeId()
      const allow = refuseIndexWrites()
      deletePlan(only)
      const replacement = activeId()
      expect(replacement).not.toBe(only)
      syncPlanIndex()
      expect(activeId()).toBe(replacement)
      allow()
    })

    it('keeps a migrated plan that could only be kept in memory', () => {
      localStorageMock.clear()
      seedLegacyIndex('nullius', 'p1', [['p1', 'P1', 'Legacy']])
      const allow = refuseIndexWrites()
      unsub = restart(unsub)
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      allow()
      expect(names()).toEqual(['P1'])
      syncPlanIndex()
      expect(activeId()).toBe('p1')
      expect(useBlockStore.getState().blocks[0].name).toBe('Legacy')
      renamePlan('p1', 'Listed')
      expect(plansOf('nullius').map(p => p.name)).toEqual(['Listed'])
    })
  })

  describe('stale tab', () => {
    it('does not recreate a plan key deleted elsewhere when autosaving', () => {
      createPlan()
      const gone = activeId()
      otherTabDeletes(gone)
      useBlockStore.setState({ blocks: [makeEmptyBlock('Edited')] })
      expect(store[planKey(gone)], 'no orphan key').toBeUndefined()
      expect(activeId()).not.toBe(gone)
    })

    it('catches up when game data finishes re-loading for the same data set', () => {
      createPlan()
      const gone = activeId()
      useGameDataStore.setState({ status: { type: 'loading' } as never })
      otherTabDeletes(gone)
      syncPlanIndex()
      expect(activeId(), 'skipped while loading').toBe(gone)
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      expect(activeId()).not.toBe(gone)
    })

    it('does not sync under an error status', () => {
      otherTabCreates('x', 'Plan 2')
      useGameDataStore.setState({ status: { type: 'error' } as never })
      expect(syncPlanIndex()).toBeNull()
      expect(names()).toEqual(['Plan 1'])
    })

    it('duplicatePlan refuses when the active plan was deleted elsewhere', () => {
      createPlan()
      const gone = activeId()
      otherTabDeletes(gone)
      expect(duplicatePlan()).toEqual({ type: 'error', message: expect.stringContaining('no longer exists') })
      expect(names()).toEqual(['Plan 1'])
    })

    it('switchPlan records the choice when the sync already moved onto that plan', () => {
      createPlan()
      const gone = activeId()
      const first = idOf('Plan 1')
      otherTabDeletes(gone)
      otherTabIndex(s => ({ ...s, lastPlanId: 'other' }))
      expect(switchPlan(first)).toEqual({ type: 'ok' })
      expect(storedList().lastPlanId).toBe(first)
    })
  })

  describe('custom upload removed by another tab', () => {
    it('does not write the list or plan keys back (T2)', () => {
      unsub = restart(unsub)
      useGameDataStore.setState({ status: loadedStatus('custom:x') })
      const id = activeId()
      removeUploadElsewhere('custom:x')
      const before = store[PLAN_LIST_KEY]
      expect(createPlan()).toEqual({ type: 'ok' })
      useBlockStore.setState({ blocks: [makeEmptyBlock('Edited')] })
      expect(plans().some(p => p.dataSet === 'custom:x'), 'the tab still shows its plans').toBe(true)
      expect(storedList().plans.some(p => p.dataSet === 'custom:x')).toBe(false)
      expect(store[planKey(id)]).toBeUndefined()
      expect(store[PLAN_LIST_KEY]).toBe(before)
    })
  })

  describe('storage listener', () => {
    type Handler = (e: { storageArea: unknown; key: string | null }) => void
    const original = (globalThis as { window?: unknown }).window
    let handler: Handler
    let add: ReturnType<typeof vi.fn>
    let remove: ReturnType<typeof vi.fn>
    let off: () => void

    beforeEach(() => {
      unsub()
      add = vi.fn((_type: string, h: Handler) => { handler = h })
      remove = vi.fn()
      ;(globalThis as { window?: unknown }).window = { addEventListener: add, removeEventListener: remove }
      usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
      off = initAppStatePersistence()
      unsub = off
    })
    afterEach(() => {
      if (original === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = original
    })

    it('registers on init and unregisters on cleanup', () => {
      expect(add).toHaveBeenCalledWith('storage', expect.any(Function))
      off()
      expect(remove).toHaveBeenCalledWith('storage', handler)
    })

    it('merges on an event for the plan list key only', () => {
      otherTabCreates('x', 'Plan 2')
      handler({ storageArea: localStorageMock, key: legacyPlanIndexKey('nullius') })
      handler({ storageArea: localStorageMock, key: planKey('x') })
      handler({ storageArea: localStorageMock, key: null })
      handler({ storageArea: {}, key: PLAN_LIST_KEY })
      expect(names()).toEqual(['Plan 1'])
      handler({ storageArea: localStorageMock, key: PLAN_LIST_KEY })
      expect(names()).toEqual(['Plan 1', 'Plan 2'])
    })
  })
})

// ---------------------------------------------------------------------------
// Activation, `updatedAt`, one data set's view, other tabs
// ---------------------------------------------------------------------------

describe('one plan list', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub(); vi.useRealTimers() })

  const SEA = 'kompetenz-seablock'
  const entry = (id: string, dataSet: string, updatedAt = T0, name = id): PlanEntry => ({ id, name, dataSet, updatedAt })
  /** Seed the stored list (new layout) with a body per plan. */
  function seed(plans: PlanEntry[], lastPlanId: string | null): void {
    store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId, plans })
    for (const p of plans) store[planKey(p.id)] = planBody(`body of ${p.id}`)
  }
  const activeId = () => usePlansStore.getState().activePlanId
  const plans = () => usePlansStore.getState().plans
  const load = (id: string) => useGameDataStore.setState({ status: loadedStatus(id) })
  const idsInList = () => storedList().plans.map(p => p.id)

  describe('activation', () => {
    it('A1: opens lastPlanId when it belongs to the data set', () => {
      seed([entry('a', 'nullius'), entry('b', 'nullius', '2026-02-01T00:00:00.000Z')], 'a')
      load('nullius')
      expect(activeId()).toBe('a')
      expect(useBlockStore.getState().blocks[0].name).toBe('body of a')
    })

    it('A2: opens the most recently edited plan when lastPlanId belongs to another data set', () => {
      seed([entry('a', 'nullius'), entry('b', 'nullius', '2026-02-01T00:00:00.000Z'), entry('s', SEA)], 's')
      load('nullius')
      expect(activeId()).toBe('b')
    })

    it('A2: the first plan wins a tie', () => {
      seed([entry('a', 'nullius'), entry('b', 'nullius')], null)
      load('nullius')
      expect(activeId()).toBe('a')
    })

    it('A3: reopens the plan this tab had open in a data set, not the most recently edited one', () => {
      seed([entry('a', 'nullius'), entry('b', 'nullius', '2026-02-01T00:00:00.000Z')], null)
      load('nullius')
      expect(activeId()).toBe('b')
      switchPlan('a')
      load(SEA)
      load('nullius')
      expect(activeId()).toBe('a')
    })

    it('A4: writes lastPlanId as the plan it opened', () => {
      seed([entry('a', 'nullius'), entry('b', 'nullius', '2026-02-01T00:00:00.000Z')], 'a')
      load('nullius')
      expect(storedList().lastPlanId).toBe('a')
      load(SEA)
      expect(storedList().lastPlanId).toBe(activeId())
      expect(activeId()).not.toBe('a')
    })

    it('A5: gives a data set without plans an empty "Plan 1" at the end of the list', () => {
      seed([entry('a', 'nullius'), entry('b', 'nullius')], 'a')
      load(SEA)
      expect(idsInList().slice(0, 2)).toEqual(['a', 'b'])
      expect(storedList().plans[2]).toMatchObject({ name: 'Plan 1', dataSet: SEA })
      expect(activeId()).toBe(storedList().plans[2].id)
    })

    it('hands plans of no data set to the first data set loaded', () => {
      store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: null, plans: [{ ...entry('a', 'nullius'), dataSet: null }] })
      store[planKey('a')] = planBody('Unowned')
      unsub = restart(unsub)
      load(SEA)
      expect(plansOf(SEA).map(p => p.id)).toEqual(['a'])
      expect(useBlockStore.getState().blocks[0].name).toBe('Unowned')
    })

    it('keeps plans that are only in memory across a data set switch', () => {
      load('nullius')
      const allow = refuseWrites(k => k === PLAN_LIST_KEY)
      createPlan()
      const created = activeId()
      load(SEA)
      allow()
      renamePlan(activeId()!, 'Sea')
      expect(idsInList()).toContain(created)
    })
  })

  describe('updatedAt', () => {
    const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)) }

    it('U1: an edit stamps the open plan only and keeps a lastPlanId another tab set', () => {
      at('2026-03-01T00:00:00.000Z')
      load('nullius')
      createPlan()
      const [first, second] = plans()
      store[PLAN_LIST_KEY] = JSON.stringify({ ...storedList(), lastPlanId: first.id })
      at('2026-03-02T00:00:00.000Z')
      useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
      const stored = storedList()
      expect(stored.plans.find(p => p.id === second.id)!.updatedAt).toBe('2026-03-02T00:00:00.000Z')
      expect(stored.plans.find(p => p.id === first.id)!.updatedAt).toBe(first.updatedAt)
      expect(stored.lastPlanId).toBe(first.id)
    })

    it('U2: opening a plan whose content did not change leaves its updatedAt alone', () => {
      at('2026-03-01T00:00:00.000Z')
      load('nullius')
      const first = activeId()!
      createPlan()
      const before = plans().find(p => p.id === first)!.updatedAt
      at('2026-03-05T00:00:00.000Z')
      expect(switchPlan(first)).toEqual({ type: 'ok' })
      expect(plans().find(p => p.id === first)!.updatedAt).toBe(before)
      expect(storedList().plans.find(p => p.id === first)!.updatedAt).toBe(before)
    })

    it('U3: create, duplicate and import stamp the new plan; rename does not', () => {
      at('2026-03-01T00:00:00.000Z')
      load('nullius')
      at('2026-03-02T00:00:00.000Z')
      createPlan()
      expect(plans()[1].updatedAt).toBe('2026-03-02T00:00:00.000Z')
      at('2026-03-03T00:00:00.000Z')
      duplicatePlan()
      expect(plans()[2].updatedAt).toBe('2026-03-03T00:00:00.000Z')
      at('2026-03-04T00:00:00.000Z')
      const block = makeEmptyBlock('Imported')
      importPlanAsNew({ blocks: [block], activeBlockId: block.id, horizonTechnologyIds: [], defaultMachineOverrides: {} }, 'nullius', 'x.json')
      const imported = plans().find(p => p.name === 'x')!
      expect(imported.updatedAt).toBe('2026-03-04T00:00:00.000Z')
      at('2026-03-05T00:00:00.000Z')
      renamePlan(imported.id, 'Renamed')
      expect(plans().find(p => p.id === imported.id)!.updatedAt).toBe('2026-03-04T00:00:00.000Z')
    })
  })

  describe('one data set\'s view', () => {
    it('V1: a data set\'s first plan is "Plan 1" and its next ones count its own plans', () => {
      seed([entry('a', 'nullius', T0, 'Plan 1'), entry('b', 'nullius', T0, 'Plan 2')], 'a')
      load(SEA)
      expect(plans().at(-1)).toMatchObject({ name: 'Plan 1', dataSet: SEA })
      createPlan()
      expect(plans().at(-1)).toMatchObject({ name: 'Plan 2', dataSet: SEA })
    })

    it('V2: deleting a data set\'s only plan leaves a fresh "Plan 1" in its place and the others alone', () => {
      seed([entry('n1', 'nullius'), entry('s1', SEA), entry('n2', 'nullius')], 's1')
      load(SEA)
      expect(deletePlan('s1')).toEqual({ type: 'ok' })
      const list = storedList().plans
      expect(list.map(p => p.id).filter(id => id !== list[1].id)).toEqual(['n1', 'n2'])
      expect(list[1]).toMatchObject({ name: 'Plan 1', dataSet: SEA })
      expect(activeId()).toBe(list[1].id)
      expect(store[planKey('s1')]).toBeUndefined()
      expect(store[planKey('n1')]).toBeDefined()
    })

    it('V3: deleting the open plan opens the next plan of the same data set, skipping other data sets', () => {
      seed([entry('n1', 'nullius'), entry('s1', SEA), entry('n2', 'nullius')], 'n1')
      load('nullius')
      expect(activeId()).toBe('n1')
      deletePlan('n1')
      expect(activeId()).toBe('n2')
    })

    it('V4: switching to, renaming or deleting another data set\'s plan is refused', () => {
      seed([entry('n1', 'nullius'), entry('s1', SEA)], 'n1')
      load('nullius')
      const refused = { type: 'error', message: 'That plan no longer exists.' }
      expect(switchPlan('s1')).toEqual(refused)
      expect(renamePlan('s1', 'x')).toEqual(refused)
      expect(deletePlan('s1')).toEqual(refused)
      expect(idsInList()).toEqual(['n1', 's1'])
    })

    it('V5: a duplicate goes right after its source in the whole list', () => {
      seed([entry('n1', 'nullius'), entry('s1', SEA), entry('n2', 'nullius')], 'n1')
      load('nullius')
      duplicatePlan()
      expect(storedList().plans.map(p => p.name)).toEqual(['n1', 'n1 (copy)', 's1', 'n2'])
      expect(storedList().plans[1].dataSet).toBe('nullius')
    })

    it('V6: an imported plan belongs to the loaded data set', () => {
      seed([entry('s1', SEA)], 's1')
      load('nullius')
      const block = makeEmptyBlock('Imported')
      importPlanAsNew({ blocks: [block], activeBlockId: block.id, horizonTechnologyIds: [], defaultMachineOverrides: {} }, 'nullius', 'x.json')
      expect(storedList().plans.at(-1)).toMatchObject({ name: 'x', dataSet: 'nullius' })
    })
  })

  describe('other tabs', () => {
    it('T1: another tab renaming a plan of another data set is merged, with the block store and this view untouched', () => {
      seed([entry('n1', 'nullius'), entry('s1', SEA)], 'n1')
      load('nullius')
      const blocks = useBlockStore.getState().blocks
      store[PLAN_LIST_KEY] = JSON.stringify({ ...storedList(), plans: storedList().plans.map(p => (p.id === 's1' ? { ...p, name: 'Renamed' } : p)) })
      syncPlanIndex()
      expect(plans().map(p => p.name)).toEqual(['n1', 'Renamed'])
      expect(plansOfDataSet(plans(), 'nullius').map(p => p.id)).toEqual(['n1'])
      expect(useBlockStore.getState().blocks).toBe(blocks)
      expect(activeId()).toBe('n1')
    })

    it('T3: a bundled data set\'s plans that vanish from the stored list are written back by the next action', () => {
      load('nullius')
      const id = activeId()!
      store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: null, plans: [] })
      renamePlan(id, 'Back')
      expect(storedList().plans.map(p => [p.id, p.name])).toEqual([[id, 'Back']])
    })
  })
})


describe('review hardening', () => {
  let unsub: () => void
  beforeEach(() => { unsub = initAppStatePersistence() })
  afterEach(() => { unsub(); vi.useRealTimers() })

  const UP = 'custom:x.json#0000000a'
  const load = (id: string) => useGameDataStore.setState({ status: loadedStatus(id) })
  const plans = () => usePlansStore.getState().plans
  const idsInList = () => storedList().plans.map(p => p.id)

  it('R1: plans of an upload another tab removed are not written back when this tab then picks another data set', () => {
    load(UP)
    createPlan()
    removeUploadElsewhere(UP) // Another tab deleted the upload with its last plan.
    renamePlan(plans()[0].id, 'Renamed')
    expect(storedList().plans.some(p => p.dataSet === UP)).toBe(false)
    load('nullius')
    expect(storedList().plans.some(p => p.dataSet === UP)).toBe(false)
    expect(plansOf('nullius').length).toBeGreaterThan(0)
  })

  it('R2: a body an old tab rewrote after the migration replaces the migrated one instead of becoming a new plan', () => {
    seedLegacyIndex('nullius', 'n1', [['n1', 'N', 'old']])
    unsub = restart(unsub)
    const edited = planBody('edited')
    store[legacyPlanKey('nullius', 'n1')] = edited
    unsub = restart(unsub)
    expect(idsInList()).toEqual(['n1'])
    expect(store[planKey('n1')]).toBe(edited)
    expect(store[legacyPlanKey('nullius', 'n1')]).toBeUndefined()
  })

  it('R3: an old :corrupt copy follows the plan of its own data set when two data sets used the same plan id', () => {
    seedLegacyIndex('nullius', 'p', [['p', 'In nullius', 'nullius body']])
    seedLegacyIndex(UP, 'p', [['p', 'In upload', 'upload body']])
    store[legacyPlanKey('nullius', 'p') + ':corrupt'] = 'bad nullius'
    store[legacyPlanKey(UP, 'p') + ':corrupt'] = 'bad upload'
    unsub = restart(unsub)
    const upload = plansOf(UP)[0]
    expect(upload.id).not.toBe('p')
    expect(store[planKey('p') + ':corrupt']).toBe('bad nullius')
    expect(store[planKey(upload.id) + ':corrupt']).toBe('bad upload')
  })

  it('R4: a migration that died before the list was written gives a collided plan the same id on the next start', () => {
    seedLegacyIndex('nullius', 'p', [['p', 'In nullius', 'nullius body']])
    seedLegacyIndex(UP, 'p', [['p', 'In upload', 'upload body']])
    const uploadBody = store[legacyPlanKey(UP, 'p')]
    const allow = refuseWrites(k => k === PLAN_LIST_KEY)
    unsub = restart(unsub)
    allow()
    unsub = restart(unsub)
    const upload = plansOf(UP)[0]
    expect(store[planKey(upload.id)]).toBe(uploadBody)
    expect(Object.keys(store).filter(k => k.startsWith(PLAN_KEY_PREFIX) && !k.endsWith(':corrupt')).sort()).toEqual([planKey('p'), planKey(upload.id)].sort())
  })

  it('R5: opening a plan whose stored body is only formatted differently does not count as an edit', () => {
    store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: 'a', plans: [{ id: 'a', name: 'A', dataSet: 'nullius', updatedAt: T0 }] })
    store[planKey('a')] = JSON.stringify(JSON.parse(planBody('Pretty')), null, 2)
    load('nullius')
    expect(useBlockStore.getState().blocks[0].name).toBe('Pretty')
    expect(storedList().plans[0].updatedAt).toBe(T0)
    expect(plans()[0].updatedAt).toBe(T0)
  })

  it('R6: a list another tab rebuilt (plans of no data set) is adopted, not read as a removed upload', () => {
    load(UP)
    store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: null, plans: plans().map(p => ({ ...p, dataSet: null })) })
    syncPlanIndex()
    expect(createPlan()).toEqual({ type: 'ok' })
    expect(plansOf(UP).length).toBe(2)
    expect(plansOfDataSet(plans(), UP).length).toBe(2)
  })

  it('R6: a bundled tab still lists its plans after the list was rebuilt', () => {
    load('nullius')
    store[PLAN_LIST_KEY] = JSON.stringify({ lastPlanId: null, plans: plans().map(p => ({ ...p, dataSet: null })) })
    syncPlanIndex()
    expect(plansOfDataSet(plans(), 'nullius').length).toBe(1)
  })

  it('R7: a list that became unreadable mid-session is quarantined and the plans other tabs made are kept', () => {
    load('nullius')
    store[planKey('other')] = planBody('Other tab')
    store[PLAN_LIST_KEY] = 'garbage'
    expect(createPlan()).toEqual({ type: 'ok' })
    expect(store[PLAN_LIST_KEY + ':corrupt']).toBe('garbage')
    expect(idsInList()).toContain('other')
    expect(plans().some(p => p.id === 'other')).toBe(true)
  })
})

describe('plan names and files', () => {
  it('planNameFromFileName strips the last extension and cuts to 60', () => {
    expect(planNameFromFileName('block-connection.json')).toBe('block-connection')
    expect(planNameFromFileName('a.b.json')).toBe('a.b')
    expect(planNameFromFileName('.json')).toBe('')
    expect(planNameFromFileName(`${'n'.repeat(100)}.json`)).toHaveLength(60)
  })

  it('exportFileName slugs the plan name', () => {
    const date = new Date('2026-10-20T12:00:00Z')
    expect(exportFileName('Early game!', date)).toBe('factorio-plan-early-game-2026-10-20.json')
    expect(exportFileName('   ', date)).toBe('factorio-plan-2026-10-20.json')
    const slug = exportFileName('a'.repeat(100), date).replace('factorio-plan-', '').replace('-2026-10-20.json', '')
    expect(slug.length).toBeLessThanOrEqual(40)
  })

  it('makeDataSetStamp normalises the source id', () => {
    expect(makeDataSetStamp('nullius/', 'Nullius', '2.0.9')).toEqual({ id: 'nullius', name: 'Nullius', factorioVersion: '2.0.9' })
    expect(makeDataSetStamp('custom:a.json#aaaa1111', 'a.json', '2.0.9').id).toBe('custom:a.json#aaaa1111')
  })

  it('dataSetMismatchMessage names both data sets', () => {
    expect(dataSetMismatchMessage({ id: 'kompetenz-seablock', name: 'Seablock', factorioVersion: '2.0.1' }, 'Nullius', '2.0.9'))
      .toBe('This plan was exported for Seablock (Factorio 2.0.1); the loaded game data is Nullius (Factorio 2.0.9).')
  })

  it('dataSetMismatchMessage tells apart two uploads that share a file name', () => {
    const msg = dataSetMismatchMessage({ id: 'custom:game-data.json#aaaa1111', name: 'game-data.json', factorioVersion: '2.0.9' }, 'game-data.json', '2.0.9')
    expect(msg).toBe('This plan was exported for game-data.json (Factorio 2.0.9); the loaded game data is game-data.json (a different mod set) (Factorio 2.0.9).')
  })

  it('exportPlanJson adds the stamp and parses back to the same app state', () => {
    const state: AppState = {
      blocks: [makeEmptyBlock('Factory')],
      activeBlockId: 'x',
      horizonTechnologyIds: [],
      defaultMachineOverrides: {},
    }
    state.activeBlockId = state.blocks[0].id
    const dataSet = { id: 'nullius', name: 'Nullius', factorioVersion: '2.0.9' }
    const out = exportPlanJson(state, dataSet)
    expect(JSON.parse(out).dataSet).toEqual(dataSet)
    expect(parseAppState(JSON.parse(out))).toEqual(state)
  })
})
describe('neighbour count persistence', () => {
  it('survives an export and parse round trip', () => {
    const block = makeEmptyBlock('Factory')
    block.rootPlan.nodes = [
      { kind: 'game-recipe', id: 'r', recipeId: 'power:reactor:fuel', modules: [], byproductPolicy: {}, neighbourCount: 3 },
    ]
    const state: AppState = { blocks: [block], activeBlockId: block.id, horizonTechnologyIds: [], defaultMachineOverrides: {} }
    const out = exportPlanJson(state, { id: 'nullius', name: 'Nullius', factorioVersion: '2.0.9' })
    const back = parseAppState(JSON.parse(out))
    expect((back.blocks[0].rootPlan.nodes[0] as GameRecipeNode).neighbourCount).toBe(3)
  })
})

describe('makeEmptyBlock', () => {
  it('produces a block with a root plan', () => {
    const block = makeEmptyBlock('New Plan')
    expect(block.rootPlan).toBeDefined()
    expect(block.name).toBe('New Plan')
  })
})

// ---------------------------------------------------------------------------
// plan import
// ---------------------------------------------------------------------------

describe('plan import', () => {
  const parseRoundTrip = (state: AppState) => JSON.parse(JSON.stringify(state)) as AppState
  const now = '2026-01-01T00:00:00.000Z'

  function recipeNode(id: string, recipeId: string): GameRecipeNode {
    return { kind: 'game-recipe', id, recipeId, modules: [], byproductPolicy: {} }
  }

  function makeBlock(id: string, opts: { goal?: string; recipes?: string[]; nested?: string[] } = {}): Block {
    const block = makeEmptyBlock(id)
    block.id = id
    if (opts.goal) block.products = [{ id: `${id}-g`, itemId: opts.goal, extraRate: 60 }]
    block.rootPlan.nodes = (opts.recipes ?? []).map((r, i) => recipeNode(`${id}-n${i}`, r))
    if (opts.nested) {
      block.rootPlan.subPlans = [{
        id: `${id}-sp`, name: 'Sub', nodes: opts.nested.map((r, i) => recipeNode(`${id}-s${i}`, r)),
        subPlans: [], createdAt: now, updatedAt: now,
      }]
    }
    return block
  }

  function makeState(activeBlockId = 'b1'): AppState {
    return {
      blocks: [makeBlock('b1', { goal: 'iron-plate', recipes: ['iron-plate'] }), makeBlock('b2')],
      activeBlockId,
      horizonTechnologyIds: ['electronics'],
      defaultMachineOverrides: {},
    }
  }

  function gameDataWith(recipes: string[], items: string[]): GameData {
    return {
      recipes: Object.fromEntries(recipes.map(r => [r, {}])),
      items: Object.fromEntries(items.map(i => [i, {}])),
    } as unknown as GameData
  }

  const knownData = () => gameDataWith(['iron-plate'], ['iron-plate'])

  describe('checkPlanImport', () => {
    it('accepts a valid plan without touching the store', () => {
      const before = useBlockStore.getState().blocks
      const input = makeState()
      const result = checkPlanImport(JSON.stringify(input), knownData(), 'nullius')
      expect(result.type).toBe('ok')
      if (result.type !== 'ok') return
      expect(result.appState).toEqual(parseRoundTrip(input))
      expect(result.unknownIds).toEqual([])
      expect(useBlockStore.getState().blocks).toBe(before)
    })

    it('accepts a plan with a served list and rejects a bad entry', () => {
      const input = makeState()
      input.blocks[0] = { ...input.blocks[0], servedOrder: { plate: [{ kind: 'block', blockId: 'b2' }, { kind: 'extra' }] } }
      const ok = checkPlanImport(JSON.stringify(input), knownData(), 'nullius')
      expect(ok.type).toBe('ok')
      if (ok.type === 'ok') expect(ok.appState.blocks[0].servedOrder).toEqual(input.blocks[0].servedOrder)
      const bad = JSON.parse(JSON.stringify(input))
      bad.blocks[0].servedOrder.plate[0] = { kind: 'sideways' }
      expect(checkPlanImport(JSON.stringify(bad), knownData(), 'nullius').type).toBe('error')
    })

    it('rejects malformed JSON without touching the store', () => {
      const before = useBlockStore.getState().blocks
      const result = checkPlanImport('{', knownData(), 'nullius')
      expect(result.type).toBe('error')
      if (result.type === 'error') expect(result.message).toMatch(/^Not a valid JSON file:/)
      expect(useBlockStore.getState().blocks).toBe(before)
    })

    it('rejects JSON that fails the schema', () => {
      const result = checkPlanImport('{"blocks": 5}', knownData(), 'nullius')
      expect(result.type).toBe('error')
      if (result.type === 'error') expect(result.message).toContain('blocks')
    })

    it('rejects a plan with no blocks', () => {
      expect(checkPlanImport('{"blocks": [], "activeBlockId": "x"}', knownData(), 'nullius'))
        .toEqual({ type: 'error', message: 'The plan contains no blocks.' })
    })

    it('falls back to the first block when the active id matches none', () => {
      const result = checkPlanImport(JSON.stringify(makeState('nope')), knownData(), 'nullius')
      expect(result.type).toBe('ok')
      if (result.type === 'ok') expect(result.appState.activeBlockId).toBe(result.appState.blocks[0].id)
    })

    it('rejects duplicate block ids', () => {
      const state = { ...makeState(), blocks: [makeBlock('b1'), makeBlock('b1')] }
      expect(checkPlanImport(JSON.stringify(state), knownData(), 'nullius'))
        .toEqual({ type: 'error', message: 'Duplicate block id "b1".' })
    })

    it('rejects duplicate node ids within a block', () => {
      const block = makeBlock('b1', { recipes: ['iron-plate'], nested: ['iron-plate'] })
      block.rootPlan.subPlans[0].nodes[0].id = block.rootPlan.nodes[0].id
      const result = checkPlanImport(JSON.stringify({ ...makeState(), blocks: [block] }), knownData(), 'nullius')
      expect(result).toEqual({ type: 'error', message: `Duplicate node id "${block.rootPlan.nodes[0].id}" in block "b1".` })
    })

    it('rejects duplicate sub-plan ids within a block', () => {
      const block = makeBlock('b1', { nested: [] })
      block.rootPlan.subPlans.push({ ...block.rootPlan.subPlans[0] })
      const result = checkPlanImport(JSON.stringify({ ...makeState(), blocks: [block] }), knownData(), 'nullius')
      expect(result).toEqual({ type: 'error', message: 'Duplicate sub-plan id "b1-sp" in block "b1".' })
    })

    it('carries the source id it was checked against', () => {
      const result = checkPlanImport(JSON.stringify(makeState()), knownData(), 'seablock')
      expect(result.type === 'ok' && result.sourceId).toBe('seablock')
    })

    describe('data set stamp', () => {
      const check = (dataSet: unknown, sourceId = 'nullius') =>
        checkPlanImport(JSON.stringify({ ...makeState(), ...(dataSet === undefined ? {} : { dataSet }) }), knownData(), sourceId)

      it('reports no stamp and no mismatch for an unstamped file', () => {
        const result = check(undefined)
        expect(result).toMatchObject({ type: 'ok', stamp: null, dataSetMismatch: false })
      })

      it('reports no mismatch when the stamp names the loaded data set', () => {
        expect(check({ id: 'nullius' })).toMatchObject({ type: 'ok', dataSetMismatch: false })
      })

      it('reports a mismatch for another data set and keeps the stamp', () => {
        const result = check({ id: 'kompetenz-seablock', name: 'Seablock' })
        expect(result).toMatchObject({ type: 'ok', dataSetMismatch: true })
        expect(result.type === 'ok' && result.stamp?.name).toBe('Seablock')
      })

      it('ignores a trailing slash in the stamp id', () => {
        expect(check({ id: 'kompetenz-seablock/' }, 'kompetenz-seablock')).toMatchObject({ dataSetMismatch: false })
      })

      it('matches uploads by fingerprint, not file name', () => {
        expect(check({ id: 'custom:a.json#0000abcd' }, 'custom:b.json#0000abcd')).toMatchObject({ dataSetMismatch: false })
      })

      it('reports a mismatch for uploads with different fingerprints', () => {
        expect(check({ id: 'custom:a.json#0000abcd' }, 'custom:a.json#1111ffff')).toMatchObject({ dataSetMismatch: true })
      })

      it('treats a malformed stamp as no stamp', () => {
        expect(check('junk')).toMatchObject({ type: 'ok', stamp: null, dataSetMismatch: false })
      })
    })

    it('accepts a legacy block with per-subplan goals', () => {
      const legacy = {
        id: 'b1', name: 'Block', noImportItems: [],
        rootPlan: {
          id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now,
          goals: [{ id: 'g', itemId: 'iron-plate', rate: 60 }],
        },
      }
      const result = checkPlanImport(JSON.stringify({ blocks: [legacy], activeBlockId: 'b1' }), knownData(), 'nullius')
      expect(result.type).toBe('ok')
      expect(result.type === 'ok' && result.appState.blocks[0].color).toMatch(HEX_COLOR_RE)
      expect(result.type === 'ok' && result.appState.blocks[0].products).toEqual([{ id: 'g', itemId: 'iron-plate', extraRate: 60 }])
    })
  })

  describe('findUnknownPlanIds', () => {
    it('reports a recipe nested in a subplan', () => {
      const state = { ...makeState(), blocks: [makeBlock('b1', { nested: ['ghost'] })] }
      expect(findUnknownPlanIds(state, knownData())).toEqual(['ghost'])
    })

    it('reports an unknown goal item', () => {
      const state = { ...makeState(), blocks: [makeBlock('b1', { goal: 'nope-item' })] }
      expect(findUnknownPlanIds(state, knownData())).toEqual(['nope-item'])
    })

    it('reports the unknown item of a product without extra output', () => {
      const block = makeBlock('b1')
      const state = { ...makeState(), blocks: [{ ...block, products: [{ id: 'p', itemId: 'nope-item' }] }] }
      expect(findUnknownPlanIds(state, knownData())).toEqual(['nope-item'])
    })

    it('reports a repeated id once and skips known ids', () => {
      const state = {
        ...makeState(),
        blocks: [makeBlock('b1', { recipes: ['ghost', 'iron-plate'], nested: ['ghost'] }), makeBlock('b2', { recipes: ['ghost'] })],
      }
      expect(findUnknownPlanIds(state, knownData())).toEqual(['ghost'])
    })
  })

  describe('importPlanAsNew', () => {
    let unsub: () => void
    beforeEach(() => { unsub = initAppStatePersistence() })
    afterEach(() => { unsub() })

    it('refuses while no game data is loaded and leaves everything unchanged', () => {
      const before = useBlockStore.getState().blocks
      expect(importPlanAsNew(makeState(), 'nullius', 'a.json')).toEqual({ type: 'error', message: 'Load game data first.' })
      expect(useBlockStore.getState().blocks).toBe(before)
      expect(usePlansStore.getState().sourceId).toBeNull()
      expect(usePlansStore.getState().plans).toEqual([])
    })

    it('refuses when the loaded game data changed since the check', () => {
      useGameDataStore.setState({ status: loadedStatus('seablock') })
      const before = useBlockStore.getState().blocks
      expect(importPlanAsNew(makeState(), 'nullius', 'a.json'))
        .toEqual({ type: 'error', message: 'The loaded game data changed; pick the file again.' })
      expect(useBlockStore.getState().blocks).toBe(before)
      expect(usePlansStore.getState().plans).toHaveLength(1)
    })

    it('remaps the served lists to the new block ids', () => {
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      const imported = makeState('b2')
      imported.blocks[0] = { ...imported.blocks[0], servedOrder: { plate: [{ kind: 'block', blockId: 'b2' }] } }
      expect(importPlanAsNew(imported, 'nullius', 'served.json')).toEqual({ type: 'ok' })
      const { blocks } = useBlockStore.getState()
      expect(blocks[0].servedOrder?.plate[0]).toEqual({ kind: 'block', blockId: blocks[1].id })
    })

    it('merges the duplicate products of an imported plan', () => {
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      const imported = JSON.parse(JSON.stringify(makeState()))
      imported.blocks[0].products = [{ id: 'x', itemId: 'iron-plate', extraRate: 10 }, { id: 'y', itemId: 'iron-plate', extraRate: 5 }]
      expect(importPlanAsNew(parseAppState(imported), 'nullius', 'dup.json')).toEqual({ type: 'ok' })
      expect(useBlockStore.getState().blocks[0].products).toEqual([{ id: expect.any(String), itemId: 'iron-plate', extraRate: 15 }])
    })

    it('adds a plan named after the file, makes it active and leaves the previous plan alone', () => {
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      useBlockStore.getState().addProduct({ id: 'g1', itemId: 'iron-plate', extraRate: 60 })
      const previousId = usePlansStore.getState().activePlanId!
      const previous = JSON.stringify(selectAppState(useBlockStore.getState()))
      const imported = makeState('b2')
      expect(importPlanAsNew(imported, 'nullius', 'block-connection.json')).toEqual({ type: 'ok' })
      const stored = plansOf('nullius')
      expect(stored.map(p => p.name)).toEqual(['Plan 1', 'block-connection'])
      expect(storedList().lastPlanId).toBe(stored[1].id)
      expect(usePlansStore.getState().activePlanId).toBe(stored[1].id)
      const state = useBlockStore.getState()
      expect(state.blocks.map(b => b.name)).toEqual(['b1', 'b2'])
      expect(state.blocks.some(b => imported.blocks.some(i => i.id === b.id)), 'ids are fresh').toBe(false)
      expect(state.activeBlockId).toBe(state.blocks[1].id)
      expect(state.horizonTechnologyIds).toEqual(['electronics'])
      expect(state.history).toEqual({})
      expect(JSON.stringify(JSON.parse(store[planKey(previousId)]))).toBe(previous)
      expect(store[planKey(stored[1].id)]).toContain('electronics')
    })

    it('never stores the data set stamp of an exported file', () => {
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      const check = checkPlanImport(JSON.stringify({ ...makeState(), dataSet: { id: 'nullius' } }), gameDataWith(['iron-plate'], ['iron-plate']), 'nullius')
      expect(check.type).toBe('ok')
      if (check.type !== 'ok') return
      importPlanAsNew(check.appState, check.sourceId, 'stamped.json')
      const stored = JSON.parse(store[KEY()]) as unknown
      expect(stored).toBeTypeOf('object')
      expect(stored).not.toHaveProperty('dataSet')
    })

    it('names a plan "Plan N" when the file name has no usable base name', () => {
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      importPlanAsNew(makeState(), 'nullius', '.json')
      expect(usePlansStore.getState().plans.map(p => p.name)).toEqual(['Plan 1', 'Plan 2'])
    })

    it('importing the same plan twice gives two plans with no shared block ids', () => {
      useGameDataStore.setState({ status: loadedStatus('nullius') })
      const imported = makeState()
      importPlanAsNew(imported, 'nullius', 'same.json')
      const firstIds = useBlockStore.getState().blocks.map(b => b.id)
      importPlanAsNew(imported, 'nullius', 'same.json')
      expect(usePlansStore.getState().plans.map(p => p.name)).toEqual(['Plan 1', 'same', 'same'])
      expect(useBlockStore.getState().blocks.some(b => firstIds.includes(b.id))).toBe(false)
    })
  })
})
