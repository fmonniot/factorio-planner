import { useBlockStore, makeEmptyBlock, selectAppState, clonePlan } from './blockStore'
import { useGameDataStore } from './gameDataStore'
import { usePlansStore } from './plansStore'
import { parseAppState, parsePlanIndex, parseLegacyPlanIndex, parsePlanDataSetStamp, AppStateLoadError } from '../data/loader'
import {
  planKey, parseLegacyPlanStorageKey, normalizeDatasetId, isCustomSourceId, isSameDataSet, customSourceId,
  CORRUPT_SUFFIX,
  PLAN_KEY_PREFIX, PLAN_LIST_KEY, GAME_DATA_SOURCE_KEY,
} from './sourceId'
import { SERVER_DATASETS, dataSetName } from './dataSets'
import { removeUpload, loadUpload } from './uploadStore'
import { flattenBlock } from '../solver/index'
import type { AppState, GameData, LegacyPlanIndex, PlanDataSetStamp, PlanEntry, PlanIndex, SubPlan } from '../data/types'

// Every saved plan is listed in one stored list (`PLAN_LIST_KEY`: the plans in
// library order, each with its data set and last-change time, and the plan the
// last tab opened) and has one key for its content (`planKey(id)`). The menu
// shows every plan. Opening a plan (`openPlan`) loads its data set first, behind
// `plansStore.opening`, and only then moves the active plan id and the loaded
// data set there and replaces the block store; the key the autosave writes to
// is derived from usePlansStore, and nothing is saved while `opening` is set.
// Several tabs share the list: every plan action first merges the stored list
// into the tab's (syncPlanIndex), and the stored `lastPlanId` is the last
// tab's that opened a plan. Older layouts (one
// index per data set, one key per data set) are moved into the list at every
// start by migratePlanStorage.

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Pre-per-data-set key; adopted by the migration, then deleted. */
export const LEGACY_APP_STATE_STORAGE_KEY = 'factorio-planner:app-state'

export const PLAN_NAME_MAX_LENGTH = 60
const EXPORT_SLUG_MAX_LENGTH = 40

// Per-tab bookkeeping.
/** Plans listed in memory only because storage refused the list write: a sync keeps them instead of treating them as deleted elsewhere. */
const pending = new Set<string>()
/** Data sets picked for plans that had none, while the stored list could not take the stamp: the stored `null` must not undo the pick. */
const pendingStamps = new Map<string, string>()
/** The stored list as last read or written, so an unchanged one is not parsed again on every autosave. */
let lastSynced: { raw: string; lastPlanId: string | null } | null = null
/** Bumped by every `openPlan` (after its save and merge): a load that ends after a later one began is dropped. */
let openSeq = 0
/** The stored `lastPlanId` at start, which `openStartPlan` reopens. */
let startLastPlanId: string | null = null

function resetTabState(): void {
  pending.clear()
  pendingStamps.clear()
  lastSynced = null
  openSeq++
  startLastPlanId = null
}

/** Key the autosave writes to; null until a plan has been opened. */
function activePlanKey(): string | null {
  const { sourceId, activePlanId } = usePlansStore.getState()
  return sourceId !== null && activePlanId !== null ? planKey(activePlanId) : null
}

// ---------------------------------------------------------------------------
// Plan names
// ---------------------------------------------------------------------------

/** "Plan N" for the first N (count + 1 upwards) not already used in `plans` (callers pass the whole list). */
export function nextPlanName(plans: readonly PlanEntry[]): string {
  const used = new Set(plans.map(p => p.name))
  let n = plans.length + 1
  while (used.has(`Plan ${n}`)) n++
  return `Plan ${n}`
}

/** The file name without its last extension, trimmed and cut to the name limit; '' when nothing is left. */
export function planNameFromFileName(fileName: string): string {
  return fileName.replace(/\.[^.]*$/, '').trim().slice(0, PLAN_NAME_MAX_LENGTH)
}

/** `factorio-plan-<slug>-YYYY-MM-DD.json`; the slug is dropped when the name has no letters or digits. */
export function exportFileName(planName: string, date: Date): string {
  const slug = planName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, EXPORT_SLUG_MAX_LENGTH).replace(/-+$/, '')
  return `factorio-plan-${slug ? slug + '-' : ''}${date.toISOString().slice(0, 10)}.json`
}

/** The stamp for a plan exported from the data set `sourceId`; `name` is its display name. */
export function makeDataSetStamp(sourceId: string, name: string, factorioVersion?: string): PlanDataSetStamp {
  return { id: normalizeDatasetId(sourceId), name, ...(factorioVersion === undefined ? {} : { factorioVersion }) }
}

/**
 * The import warning for a plan stamped for another data set than the loaded one. When both names read alike
 * (two uploads of one file name with different mod sets) the loaded one is told apart.
 */
export function dataSetMismatchMessage(stamp: PlanDataSetStamp, loadedName: string, loadedVersion: string): string {
  const exportedName = stamp.name ?? stamp.id
  const exported = `${exportedName}${stamp.factorioVersion ? ` (Factorio ${stamp.factorioVersion})` : ''}`
  const loaded = loadedName === exportedName ? `${loadedName} (a different mod set)` : loadedName
  return `This plan was exported for ${exported}; the loaded game data is ${loaded} (Factorio ${loadedVersion}).`
}

/** The exported file: the app state plus the data set it was made for. */
export function exportPlanJson(appState: AppState, dataSet: PlanDataSetStamp): string {
  return JSON.stringify({ ...appState, dataSet }, null, 2)
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

/**
 * Serialize the current app state to the active plan's localStorage key and,
 * when that changed the stored plan, stamp the plan's `updatedAt` in the list.
 * No-op while no plan is open, while game data is loading or while a plan is being opened (`opening`). Silently
 * ignores QuotaExceededError and other write failures.
 */
export function saveAppState(): void {
  if (activePlanKey() === null) return
  // While a plan opens, the block store still holds the plan being replaced; writing now could recreate keys that were just removed.
  if (useGameDataStore.getState().status.type === 'loading' || usePlansStore.getState().opening !== null) return
  // Another tab may have deleted this plan since the last action; writing first would bring its key back.
  const before = usePlansStore.getState().activePlanId
  const storedLast = syncPlanIndex()
  const after = usePlansStore.getState()
  if (after.opening !== null || after.activePlanId !== before) return
  const key = activePlanKey()
  if (key === null) return
  const json = JSON.stringify(selectAppState(useBlockStore.getState()))
  try {
    // Opening or switching to a plan rewrites the same content: nothing changed, so `updatedAt` stays.
    const stored = localStorage.getItem(key)
    if (stored === json) return
    localStorage.setItem(key, json)
    // A body that only differs in formatting or in an older shape reads back as the same state: it is stored in the app's form, but that is not an edit.
    if (stored !== null) {
      const parsed = parseRawAppState(stored, '')
      if (parsed.type === 'ok' && JSON.stringify(parsed.appState) === json) return
    }
  } catch {
    // Storage quota exceeded or unavailable — ignore.
    return
  }
  const { plans, activePlanId } = usePlansStore.getState()
  if (activePlanId === null) return
  const now = new Date().toISOString()
  commitIndex(plans.map(p => (p.id === activePlanId ? { ...p, updatedAt: now } : p)), activePlanId, false, storedLast)
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------

export type LoadAppStateResult =
  | { type: 'ok' }
  | { type: 'error'; message: string }

type ParseRawResult = { type: 'ok'; appState: AppState; raw: unknown } | { type: 'error'; message: string }

function parseRawAppState(raw: string, malformedPrefix: string): ParseRawResult {
  try {
    const parsed = JSON.parse(raw) as unknown
    return { type: 'ok', appState: parseAppState(parsed), raw: parsed }
  } catch (err) {
    if (err instanceof AppStateLoadError) {
      return { type: 'error', message: err.message }
    } else if (err instanceof SyntaxError) {
      return { type: 'error', message: `${malformedPrefix}: ${err.message}` }
    }
    return { type: 'error', message: String(err) }
  }
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Recipe ids (game-recipe nodes) and product item ids that the loaded game data does not define, deduped, in first-seen order. */
export function findUnknownPlanIds(appState: AppState, gameData: GameData): string[] {
  const unknown = new Set<string>()
  for (const block of appState.blocks) {
    const plan = flattenBlock(block)
    for (const n of plan.nodes) {
      if (n.kind === 'game-recipe' && !gameData.recipes[n.recipeId]) unknown.add(n.recipeId)
    }
    for (const p of block.products) {
      if (!gameData.items[p.itemId]) unknown.add(p.itemId)
    }
  }
  return [...unknown]
}

/** First duplicated block, sub-plan or node id (ids must be unique per block), as an error message; null when all are unique. */
function findDuplicateId(appState: AppState): string | null {
  const blockIds = new Set<string>()
  for (const block of appState.blocks) {
    if (blockIds.has(block.id)) return `Duplicate block id "${block.id}".`
    blockIds.add(block.id)
    const subPlanIds = new Set<string>()
    const nodeIds = new Set<string>()
    const walk = (plan: SubPlan): string | null => {
      if (subPlanIds.has(plan.id)) return `Duplicate sub-plan id "${plan.id}" in block "${block.id}".`
      subPlanIds.add(plan.id)
      for (const n of plan.nodes) {
        if (nodeIds.has(n.id)) return `Duplicate node id "${n.id}" in block "${block.id}".`
        nodeIds.add(n.id)
      }
      for (const sp of plan.subPlans) {
        const dup = walk(sp)
        if (dup) return dup
      }
      return null
    }
    const dup = walk(block.rootPlan)
    if (dup) return dup
  }
  return null
}

export type PlanImportCheck =
  | { type: 'ok'; appState: AppState; unknownIds: string[]; sourceId: string; stamp: PlanDataSetStamp | null; dataSetMismatch: boolean }
  | { type: 'error'; message: string }

/**
 * Parse and validate an exported plan file against the loaded game data
 * (`sourceId` identifies it; `importPlanAsNew` refuses if it changed meanwhile).
 * `stamp` is the data set the file was exported for (null for older files) and
 * `dataSetMismatch` whether it differs from `sourceId`. Never touches the store.
 */
export function checkPlanImport(json: string, gameData: GameData, sourceId: string): PlanImportCheck {
  const result = parseRawAppState(json, 'Not a valid JSON file')
  if (result.type === 'error') return result
  let appState = result.appState
  if (appState.blocks.length === 0) return { type: 'error', message: 'The plan contains no blocks.' }
  const duplicate = findDuplicateId(appState)
  if (duplicate) return { type: 'error', message: duplicate }
  if (!appState.blocks.some(b => b.id === appState.activeBlockId)) {
    appState = { ...appState, activeBlockId: appState.blocks[0].id }
  }
  const stamp = parsePlanDataSetStamp(result.raw)
  return {
    type: 'ok',
    appState,
    unknownIds: findUnknownPlanIds(appState, gameData),
    sourceId,
    stamp,
    dataSetMismatch: stamp !== null && !isSameDataSet(stamp.id, sourceId),
  }
}


// ---------------------------------------------------------------------------
// Plan index
// ---------------------------------------------------------------------------

/** A plan with one empty block, as a new or unreadable plan opens. */
function emptyAppState(): AppState {
  const block = makeEmptyBlock('Factory')
  return {
    blocks: [block],
    activeBlockId: block.id,
    horizonTechnologyIds: [],
    defaultMachineOverrides: {},
  }
}

function resetToEmptyPlan(): void {
  useBlockStore.getState().setAppState(emptyAppState())
}

/** Copy an unreadable stored value to `<key>:corrupt` and drop the original. */
function quarantine(key: string, raw: string): void {
  try {
    localStorage.setItem(key + CORRUPT_SUFFIX, raw)
    localStorage.removeItem(key)
  } catch {
    // Storage full or unavailable — nothing more we can do.
  }
}

function freshEntry(name: string, dataSet: string | null): PlanEntry {
  return { id: crypto.randomUUID(), name, dataSet, updatedAt: new Date().toISOString() }
}

/** Drop duplicate ids; a `lastPlanId` that is not listed becomes null. An empty list is valid. */
function normalizeIndex(index: PlanIndex): PlanIndex {
  const seen = new Set<string>()
  const plans = index.plans.filter(p => !seen.has(p.id) && !!seen.add(p.id))
  return { lastPlanId: index.lastPlanId !== null && seen.has(index.lastPlanId) ? index.lastPlanId : null, plans }
}

/** Parse and normalise a stored list; null when it is unreadable. */
function parseStoredIndex(raw: string): PlanIndex | null {
  try {
    return normalizeIndex(parsePlanIndex(JSON.parse(raw) as unknown))
  } catch (err) {
    if (!(err instanceof SyntaxError || err instanceof AppStateLoadError)) throw err
    return null
  }
}

/** Rebuild a list from the plan keys found in storage (used when the list is unreadable); the plans belong to no data set yet. */
function recoverIndex(): PlanIndex {
  const ids: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key === null || !key.startsWith(PLAN_KEY_PREFIX) || key.endsWith(CORRUPT_SUFFIX)) continue
      const rest = key.slice(PLAN_KEY_PREFIX.length)
      if (rest !== '' && !rest.includes('/')) ids.push(rest)
    }
  } catch {
    return { lastPlanId: null, plans: [] }
  }
  ids.sort()
  const now = new Date().toISOString()
  return { lastPlanId: null, plans: ids.map((id, i) => ({ id, name: `Plan ${i + 1}`, dataSet: null, updatedAt: now })) }
}

/**
 * The stored list: null when there is none (or storage is unavailable); an
 * unreadable one is quarantined and rebuilt from the plan keys (`recovered`).
 */
function readStoredIndex(): { index: PlanIndex | null; recovered: boolean } {
  let raw: string | null
  try {
    raw = localStorage.getItem(PLAN_LIST_KEY)
  } catch {
    return { index: null, recovered: false } // localStorage unavailable: nothing to restore or protect.
  }
  if (raw === null) return { index: null, recovered: false }
  const index = parseStoredIndex(raw)
  if (index) return { index, recovered: false }
  quarantine(PLAN_LIST_KEY, raw)
  return { index: recoverIndex(), recovered: true }
}

function samePlans(a: readonly PlanEntry[], b: readonly PlanEntry[]): boolean {
  return a.length === b.length && a.every((p, i) => p.id === b[i].id && p.name === b[i].name && p.dataSet === b[i].dataSet && p.updatedAt === b[i].updatedAt)
}

/**
 * The stored plans plus the memory-only ones (`pending`), each after its
 * memory predecessor. The stored list (membership, order, names, times) wins,
 * so a plan missing from it was deleted elsewhere. Plans the stored list now
 * has are no longer memory-only.
 */
function mergeStored(stored: PlanEntry[], memory: PlanEntry[]): PlanEntry[] {
  const storedIds = new Set(stored.map(p => p.id))
  for (const id of pending) if (storedIds.has(id)) pending.delete(id)
  const plans = stored.map(p => {
    const stamp = pendingStamps.get(p.id)
    if (stamp === undefined) return p
    if (p.dataSet !== null) { pendingStamps.delete(p.id); return p }
    return { ...p, dataSet: stamp }
  })
  for (const entry of memory) {
    if (!pending.has(entry.id)) continue
    let pos = plans.length
    for (let i = memory.indexOf(entry) - 1; i >= 0; i--) {
      const j = plans.findIndex(p => p.id === memory[i].id)
      if (j >= 0) { pos = j + 1; break }
    }
    plans.splice(pos, 0, entry)
  }
  return plans
}

/**
 * When the stored list became unreadable while this tab runs, keep a `:corrupt`
 * copy and add the plans found under their keys (made by other tabs since this
 * tab started) to this tab's list, with no data set, as the startup recovery does.
 */
function repairUnreadableList(): void {
  const raw = localStorage.getItem(PLAN_LIST_KEY)
  if (raw === null || raw === lastSynced?.raw || parseStoredIndex(raw) !== null) return
  quarantine(PLAN_LIST_KEY, raw)
  const { plans } = usePlansStore.getState()
  const known = new Set(plans.map(p => p.id))
  const extras = recoverIndex().plans.filter(p => !known.has(p.id))
  if (extras.length > 0) usePlansStore.setState({ plans: [...plans, ...extras] })
}

/** Write the in-memory plan list with `lastPlanId`; false when storage refused it. */
function writeIndex(lastPlanId: string | null): boolean {
  try {
    repairUnreadableList()
    const json = JSON.stringify({ lastPlanId, plans: usePlansStore.getState().plans })
    localStorage.setItem(PLAN_LIST_KEY, json)
    lastSynced = { raw: json, lastPlanId }
    return true
  } catch {
    return false
  }
}

/** Write the list; when storage refuses, remember which plans are then only in memory so a sync keeps them. */
function persistIndex(lastPlanId: string | null): void {
  if (writeIndex(lastPlanId)) { pending.clear(); pendingStamps.clear() }
  else markUnwritten()
}

/** Record the in-memory plans that the stored list does not list as memory-only. */
function markUnwritten(): void {
  const { plans } = usePlansStore.getState()
  const storedIds = new Set<string>()
  try {
    const raw = localStorage.getItem(PLAN_LIST_KEY)
    const stored = raw === null ? null : parseStoredIndex(raw)
    for (const p of stored?.plans ?? []) storedIds.add(p.id)
  } catch {
    // localStorage unavailable — every plan is memory-only.
  }
  pending.clear()
  for (const p of plans) if (!storedIds.has(p.id)) pending.add(p.id)
}

/**
 * Load the active plan into the block store: the stored one, or an empty plan
 * if it is missing or unreadable (the latter is moved to `<key>:corrupt`
 * first).
 */
function loadActivePlan(): void {
  const key = activePlanKey()
  let raw: string | null = null
  if (key !== null) {
    try {
      raw = localStorage.getItem(key)
    } catch {
      raw = null // localStorage unavailable: nothing to restore or protect.
    }
  }
  if (raw !== null) {
    const result = parseRawAppState(raw, 'Malformed JSON in localStorage')
    if (result.type === 'ok') {
      useBlockStore.getState().setAppState(result.appState)
      return
    }
    if (key !== null) quarantine(key, raw)
  }
  resetToEmptyPlan()
}

// ---------------------------------------------------------------------------
// Migration of older layouts
// ---------------------------------------------------------------------------

/** What the migration found stored under the old keys of one data set. */
interface LegacyGroup {
  sourceId: string
  /** Key of the old plan index; null when there is none or it was quarantined. */
  indexKey: string | null
  /** plan id → key of the plan's old content. */
  bodies: Map<string, string>
  /** plan id → key of the plan's old `:corrupt` copy. */
  corruptBodies: Map<string, string>
  /** Key of the single plan of an older layout. */
  singleKey: string | null
  /** A plan's copy failed: the old index stays so the next start retries it. */
  failed: boolean
}

/** A plan adopted without being listed by an old index; its old key goes only once the list that names the copy has landed. */
interface LooseRecord { entry: PlanEntry; oldKey: string }

/** A plan id for `id` of data set `sid` that no other data set's plan uses; the same input always gives the same id, so a re-run finds the copy of an interrupted one. */
function derivedPlanId(sid: string, id: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < sid.length; i++) {
    const c = sid.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${id}-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

/** Bundled data sets in their menu order, then other plain ids, then uploads (each sorted). */
function orderGroups(ids: string[]): string[] {
  const bundled = SERVER_DATASETS.map(d => d.id as string)
  const sorted = [...ids].sort()
  return [
    ...bundled.filter(id => ids.includes(id)),
    ...sorted.filter(id => !bundled.includes(id) && !isCustomSourceId(id)),
    ...sorted.filter(id => isCustomSourceId(id)),
  ]
}

/**
 * Move plans stored in older layouts (one index per data set, one key per data
 * set, the global key) into the plan list. Runs at every start and does
 * nothing when no old key exists, so a tab still running the previous version,
 * which keeps writing the old keys, is merged at the next start.
 *
 * Plans an old index lists keep their ids (a clash with another data set's
 * plan gets a fresh one) and are copied one by one, the old copy removed right
 * after; the old index outlives the list write, so a re-run still finds them.
 * Plans without an index entry (orphans, single-plan keys, the global key) get
 * fresh ids and their old keys go only after the list that names them has been
 * written. A plan whose copy fails stays under its old key, is not listed this
 * session and is moved at a later start. `written` is false when the list
 * could not be written (the returned list is then only in memory).
 */
export function migratePlanStorage(): { index: PlanIndex; written: boolean } {
  try {
    return migrate()
  } catch {
    return { index: { lastPlanId: null, plans: [] }, written: true } // localStorage unavailable.
  }
}

function migrate(): { index: PlanIndex; written: boolean } {
  // 1. Scan every key once.
  const groups = new Map<string, LegacyGroup>()
  const group = (sourceId: string): LegacyGroup => {
    let g = groups.get(sourceId)
    if (!g) {
      g = { sourceId, indexKey: null, bodies: new Map(), corruptBodies: new Map(), singleKey: null, failed: false }
      groups.set(sourceId, g)
    }
    return g
  }
  let hasGlobal = false
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key !== null) keys.push(key)
  }
  for (const key of keys) {
    if (key === LEGACY_APP_STATE_STORAGE_KEY) { hasGlobal = true; continue }
    const parsed = parseLegacyPlanStorageKey(key)
    if (parsed === null) continue
    if (parsed.kind === 'single') group(parsed.sourceId).singleKey = key
    else if (parsed.kind === 'index') { if (!parsed.corrupt) group(parsed.sourceId).indexKey = key } // old `plan-index:*:corrupt` keys stay where they are.
    else (parsed.corrupt ? group(parsed.sourceId).corruptBodies : group(parsed.sourceId).bodies).set(parsed.planId, key)
  }

  // 2. The new list.
  const { index: before, recovered } = readStoredIndex()
  const plans: PlanEntry[] = [...(before?.plans ?? [])]
  const hasOld = hasGlobal || [...groups.values()].some(g => g.indexKey !== null || g.bodies.size > 0 || g.corruptBodies.size > 0 || g.singleKey !== null)
  if (!hasOld) {
    let written = true
    if (recovered && before) {
      try {
        localStorage.setItem(PLAN_LIST_KEY, JSON.stringify(before))
      } catch {
        written = false
      }
    }
    return { index: before ?? { lastPlanId: null, plans: [] }, written }
  }

  /** Ids this run listed; the plans an old index named active are only reopened when they are among them. */
  const added = new Set<string>()
  const groupFirst = new Map<string, string>()
  const groupActive = new Map<string, string>()
  const adoptedSingle = new Map<string, string>()
  const loose: LooseRecord[] = []
  const stamped: PlanEntry[] = []
  const countOf = (dataSet: string | null) => plans.filter(p => p.dataSet === dataSet)

  /** The id a plan of `sid` gets: its own, or a derived one when another data set's plan already uses it (stable across runs). */
  const resolveId = (sid: string, id: string): string => {
    const other = plans.find(p => p.id === id)
    return other && other.dataSet !== sid ? derivedPlanId(sid, id) : id
  }

  const adoptLoose = (sourceId: string | null, oldKey: string): PlanEntry | null => {
    const raw = localStorage.getItem(oldKey)
    if (raw === null) return null
    const entry = freshEntry(nextPlanName(countOf(sourceId)), sourceId)
    try {
      localStorage.setItem(planKey(entry.id), raw)
    } catch {
      return null // The old key stays; a later start retries.
    }
    plans.push(entry)
    added.add(entry.id)
    loose.push({ entry, oldKey })
    return entry
  }

  // 3-4. Per data set, in order.
  for (const sid of orderGroups([...groups.keys()])) {
    const g = groups.get(sid)!
    // a. The old index.
    let legacy: LegacyPlanIndex | null = null
    if (g.indexKey !== null) {
      const raw = localStorage.getItem(g.indexKey)
      if (raw !== null) {
        try {
          legacy = parseLegacyPlanIndex(JSON.parse(raw) as unknown)
        } catch (err) {
          if (!(err instanceof SyntaxError || err instanceof AppStateLoadError)) throw err
          quarantine(g.indexKey, raw)
          g.indexKey = null
        }
      }
    }
    // b. Plans the old index lists.
    const listed = new Set<string>()
    const groupAdded: string[] = []
    for (const e of legacy?.plans ?? []) {
      if (listed.has(e.id)) continue
      listed.add(e.id)
      const target = resolveId(sid, e.id)
      const alreadyMigrated = plans.find(p => p.id === target)?.dataSet === sid
      let list = false
      const bodyKey = g.bodies.get(e.id)
      const body = bodyKey === undefined ? null : localStorage.getItem(bodyKey)
      if (bodyKey !== undefined && body !== null) {
        try {
          localStorage.setItem(planKey(target), body)
          localStorage.removeItem(bodyKey)
          list = true
        } catch {
          g.failed = true
        }
      } else {
        // A crash after the copy left the new body; on a first run a listed plan without a body opens empty, as before.
        list = localStorage.getItem(planKey(target)) !== null || before === null
      }
      g.bodies.delete(e.id)
      if (list && !alreadyMigrated) {
        const entry: PlanEntry = { id: target, name: e.name, dataSet: sid, updatedAt: new Date(0).toISOString() }
        plans.push(entry)
        added.add(target)
        groupAdded.push(target)
        stamped.push(entry)
      }
    }
    if (groupAdded.length > 0) groupFirst.set(sid, groupAdded[0])
    // c. Loose plans: orphan bodies, then the single-plan key.
    for (const id of [...g.bodies.keys()].sort()) {
      const oldKey = g.bodies.get(id)!
      const target = resolveId(sid, id)
      if (plans.find(p => p.id === target)?.dataSet === sid) {
        // A tab on the previous version rewrote a plan this one already migrated: its body is the newer one.
        const body = localStorage.getItem(oldKey)
        if (body !== null) {
          try {
            localStorage.setItem(planKey(target), body)
            localStorage.removeItem(oldKey)
          } catch {
            g.failed = true // The old key stays; a later start retries.
          }
        }
        continue
      }
      const entry = adoptLoose(sid, oldKey)
      if (entry) { stamped.push(entry); if (!groupFirst.has(sid)) groupFirst.set(sid, entry.id) }
    }
    if (g.singleKey !== null) {
      const entry = adoptLoose(sid, g.singleKey)
      if (entry) {
        stamped.push(entry)
        adoptedSingle.set(sid, entry.id)
        if (!groupFirst.has(sid)) groupFirst.set(sid, entry.id)
      }
    }
    // d. The plan the group reopens.
    const legacyActive = legacy === null ? undefined : resolveId(sid, legacy.activePlanId)
    const active = adoptedSingle.get(sid) ?? (legacyActive !== undefined && added.has(legacyActive) && plans.some(p => p.id === legacyActive && p.dataSet === sid) ? legacyActive : undefined) ?? groupFirst.get(sid)
    if (active !== undefined) groupActive.set(sid, active)
  }

  // 5. The global key.
  const sources = orderGroups([...groups.keys()])
  const storedSource = localStorage.getItem(GAME_DATA_SOURCE_KEY)
  const preferredId = storedSource === null ? null : normalizeDatasetId(storedSource)
  const bundled = SERVER_DATASETS.map(d => d.id as string)
  const preferred = preferredId !== null && bundled.includes(preferredId) ? preferredId : (sources.find(isCustomSourceId) ?? null)
  if (hasGlobal) {
    const dataSet = preferred !== null && bundled.includes(preferred) ? preferred : null
    const entry = adoptLoose(dataSet, LEGACY_APP_STATE_STORAGE_KEY)
    if (entry) {
      const takesOver = dataSet !== null && !groupActive.has(dataSet)
      stamped.push(entry)
      if (takesOver) groupActive.set(dataSet, entry.id)
    }
  }

  // 6. `updatedAt`: each group's active plan newest, so the data set's former active plan reopens.
  const now = Date.now()
  for (const entry of stamped) entry.updatedAt = new Date(now - 1).toISOString()
  for (const id of groupActive.values()) {
    const entry = plans.find(p => p.id === id)
    if (entry && added.has(id)) entry.updatedAt = new Date(now).toISOString()
  }

  // 7. `lastPlanId`.
  const lastPlanId = before !== null
    ? (preferred !== null ? adoptedSingle.get(preferred) : undefined) ?? before.lastPlanId
    : (preferred !== null ? groupActive.get(preferred) : undefined) ?? null

  // 8. Old `:corrupt` copies of plan content follow their plan.
  for (const g of groups.values()) {
    for (const [id, oldKey] of g.corruptBodies) {
      try {
        const target = planKey(resolveId(g.sourceId, id)) + CORRUPT_SUFFIX
        if (localStorage.getItem(target) !== null) continue
        const raw = localStorage.getItem(oldKey)
        if (raw === null) continue
        localStorage.setItem(target, raw)
        localStorage.removeItem(oldKey)
      } catch {
        // The old key stays.
      }
    }
  }

  // 9. Write the list.
  const index = normalizeIndex({ lastPlanId, plans })
  const json = JSON.stringify(index)
  try {
    if (localStorage.getItem(PLAN_LIST_KEY) !== json) localStorage.setItem(PLAN_LIST_KEY, json)
  } catch {
    // The copies of loose plans are dropped again; every old key stays, so nothing is lost and the next start re-runs.
    const dropped = new Set(loose.map(l => l.entry.id))
    for (const id of dropped) {
      try { localStorage.removeItem(planKey(id)) } catch { /* ignore */ }
    }
    return { index: normalizeIndex({ lastPlanId, plans: plans.filter(p => !dropped.has(p.id)) }), written: false }
  }
  lastSynced = { raw: json, lastPlanId: index.lastPlanId }
  for (const l of loose) localStorage.removeItem(l.oldKey)
  for (const g of groups.values()) if (!g.failed && g.indexKey !== null) localStorage.removeItem(g.indexKey)
  return { index, written: true }
}

// ---------------------------------------------------------------------------
// Opening a plan
// ---------------------------------------------------------------------------

/**
 * Whether anything still uses the upload `id`: a plan of it in the stored list,
 * a memory-only plan of this tab, or a list that cannot be read (never delete
 * on a guess).
 */
function listedPlansUse(id: string): boolean {
  try {
    const raw = localStorage.getItem(PLAN_LIST_KEY)
    if (raw === null) return true
    const stored = parseStoredIndex(raw)
    if (stored === null) return true
    if (stored.plans.some(p => p.dataSet === id)) return true
    return usePlansStore.getState().plans.some(p => p.dataSet === id && pending.has(p.id))
  } catch {
    return true
  }
}

/**
 * Delete the stored upload `sourceId` when no plan uses it any more. The plan
 * list is read again inside the database request that deletes, so a plan
 * another tab adds meanwhile keeps the upload. Resolves with whether it was
 * deleted; never rejects.
 */
export function releaseUnusedUpload(sourceId: string): Promise<boolean> {
  const id = normalizeDatasetId(sourceId)
  if (!isCustomSourceId(id)) return Promise.resolve(false)
  return removeUpload(id, () => !listedPlansUse(id)).catch(() => false)
}

export type OpenPlanResult =
  | { type: 'opened' }
  /** A load error, a missing upload or an unknown data set: shown by `plansStore.opening`. */
  | { type: 'failed' }
  /** A later `openPlan` took over. */
  | { type: 'superseded' }
  /** Refused: the plan no longer exists. */
  | { type: 'error'; message: string }

export interface OpenPlanOptions {
  /** Save the open plan first (default true). */
  saveCurrent?: boolean
  /** Load the data set again even when it is the loaded one (a re-uploaded file). */
  reload?: boolean
  /** Read the plan's content again even when it is the open one (its neighbour replaces a deleted plan). */
  reloadBody?: boolean
}

const PLAN_GONE = 'That plan no longer exists.'

/** Replace the plan list in memory with the stored one merged with the memory-only plans; returns the stored `lastPlanId` (null when unknown). */
function mergeStoredList(): string | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(PLAN_LIST_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  const stored = parseStoredIndex(raw)
  if (stored === null) return null
  const memory = usePlansStore.getState().plans
  const plans = mergeStored(stored.plans, memory)
  if (!samePlans(plans, memory)) usePlansStore.setState({ plans })
  return stored.lastPlanId
}

/** Make `entry` the open plan of the loaded data set `dataSet`: the key is switched before the content is replaced. */
function swapIn(entry: PlanEntry, dataSet: string): void {
  usePlansStore.setState({ sourceId: dataSet, activePlanId: entry.id, opening: null })
  persistIndex(entry.id)
  loadActivePlan()
}

type LoadDataSetResult =
  | { type: 'loaded' }
  | { type: 'missing-upload' }
  | { type: 'superseded' }
  | { type: 'failed'; message: string }

/** Load the data set `dataSet` into the game data store: a bundled one by URL, an upload from IndexedDB. */
async function loadDataSet(dataSet: string, seq: number): Promise<LoadDataSetResult> {
  const bundled = SERVER_DATASETS.find(d => d.id === dataSet)
  if (bundled) {
    await useGameDataStore.getState().importGameDataUrl(bundled.url, bundled.id)
  } else if (isCustomSourceId(dataSet)) {
    useGameDataStore.getState().markLoading()
    let up: Awaited<ReturnType<typeof loadUpload>>
    try {
      up = await loadUpload(dataSet)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (seq === openSeq) useGameDataStore.setState({ status: { type: 'error', message } })
      return { type: 'failed', message }
    }
    // A later open owns the game data store now; importing here would replace what it loads.
    if (seq !== openSeq) return { type: 'superseded' }
    if (up === null) {
      useGameDataStore.getState().clearGameData()
      return { type: 'missing-upload' }
    }
    // The unfingerprinted id: the store appends the fingerprint itself.
    useGameDataStore.getState().importGameData(up.json, customSourceId(up.filename))
  } else {
    return { type: 'failed', message: `Unknown game data "${dataSet}".` }
  }
  const status = useGameDataStore.getState().status
  if (status.type === 'loaded') {
    return normalizeDatasetId(status.sourceId) === dataSet
      ? { type: 'loaded' }
      : { type: 'failed', message: "The stored file no longer matches this plan's game data." }
  }
  if (status.type === 'error') return { type: 'failed', message: status.message }
  return { type: 'failed', message: 'Could not load the game data.' }
}

/**
 * Open a plan: load its data set when that is not the loaded one (the editor
 * shows `plansStore.opening` meanwhile and nothing is autosaved), then move the
 * open plan there and replace the block store. Everything up to the first
 * `await` runs synchronously, so a plan of the loaded data set is open when
 * the call returns. The only way a data set gets loaded.
 */
export async function openPlan(planId: string, opts: OpenPlanOptions = {}): Promise<OpenPlanResult> {
  const before = usePlansStore.getState()
  if (opts.saveCurrent !== false && before.opening === null && before.activePlanId !== null && before.plans.some(p => p.id === before.activePlanId)) saveAppState()
  mergeStoredList()
  const entry = usePlansStore.getState().plans.find(p => p.id === planId)
  if (!entry) return { type: 'error', message: PLAN_GONE }
  const seq = ++openSeq

  const state = usePlansStore.getState()
  const status = useGameDataStore.getState().status
  const loadedFor = (dataSet: string) => status.type === 'loaded' && normalizeDatasetId(status.sourceId) === dataSet
  if (entry.dataSet === null) {
    usePlansStore.setState({ opening: { type: 'unknown-data-set', planId } })
    return { type: 'failed' }
  }
  const dataSet = normalizeDatasetId(entry.dataSet)
  if (state.opening === null && state.activePlanId === planId && state.sourceId === dataSet && loadedFor(dataSet) && !opts.reload && !opts.reloadBody) {
    persistIndex(planId)
    return { type: 'opened' }
  }
  if (loadedFor(dataSet) && !opts.reload) {
    swapIn(entry, dataSet)
    return { type: 'opened' }
  }

  usePlansStore.setState({ opening: { type: 'loading', planId, dataSet } })
  const result = await loadDataSet(dataSet, seq)
  if (seq !== openSeq || result.type === 'superseded') return { type: 'superseded' }
  if (result.type === 'missing-upload') {
    usePlansStore.setState({ opening: { type: 'missing-upload', planId, dataSet } })
    return { type: 'failed' }
  }
  if (result.type === 'failed') {
    usePlansStore.setState({ opening: { type: 'error', planId, dataSet, message: result.message } })
    return { type: 'failed' }
  }
  mergeStoredList()
  const current = usePlansStore.getState().plans.find(p => p.id === planId)
  if (!current) {
    usePlansStore.setState({ opening: { type: 'error', planId, dataSet, message: PLAN_GONE } })
    return { type: 'error', message: PLAN_GONE }
  }
  swapIn(current, dataSet)
  return { type: 'opened' }
}

/** Open the plan the last tab had open, else the most recently changed one. Nothing opens on a first visit (no plans). Call once, after `initAppStatePersistence`. */
export function openStartPlan(): Promise<OpenPlanResult | null> {
  const { plans } = usePlansStore.getState()
  if (plans.length === 0) return Promise.resolve(null)
  let target = plans.find(p => p.id === startLastPlanId)
  if (!target) target = plans.reduce((best, p) => (p.updatedAt > best.updatedAt ? p : best))
  return openPlan(target.id, { saveCurrent: false })
}

function isKnownDataSet(id: string): boolean {
  return SERVER_DATASETS.some(d => d.id === id) || isCustomSourceId(id)
}

/**
 * Add an empty plan ("Plan N", counted over the whole list) for the data set
 * `dataSet` and open it. `reload` loads the data set even when it is the
 * loaded one (a file that was just stored again).
 */
export function createPlanFor(dataSet: string, opts: { reload?: boolean } = {}): Promise<OpenPlanResult> {
  const id = normalizeDatasetId(dataSet)
  if (!isKnownDataSet(id)) return Promise.resolve({ type: 'error', message: 'Unknown game data.' })
  const before = usePlansStore.getState()
  if (before.opening === null && before.activePlanId !== null && before.plans.some(p => p.id === before.activePlanId)) saveAppState()
  const storedLast = mergeStoredList()
  const { plans, activePlanId } = usePlansStore.getState()
  const entry = freshEntry(nextPlanName(plans), id)
  commitIndex([...plans, entry], activePlanId, false, storedLast)
  return openPlan(entry.id, { saveCurrent: false, reload: opts.reload })
}

/** Give a plan that belongs to no data set (an older list, a rebuilt one) the data set `dataSet`, then open it. */
export function chooseDataSetFor(planId: string, dataSet: string, opts: { reload?: boolean } = {}): Promise<OpenPlanResult> {
  const id = normalizeDatasetId(dataSet)
  if (!isKnownDataSet(id)) return Promise.resolve({ type: 'error', message: 'Unknown game data.' })
  const storedLast = mergeStoredList()
  const { plans, activePlanId } = usePlansStore.getState()
  const entry = plans.find(p => p.id === planId)
  if (!entry || entry.dataSet !== null) return Promise.resolve({ type: 'error', message: PLAN_GONE })
  pendingStamps.set(planId, id)
  commitIndex(plans.map(p => (p.id === planId ? { ...p, dataSet: id } : p)), activePlanId, false, storedLast)
  return openPlan(planId, { saveCurrent: false, reload: opts.reload })
}

// ---------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------

/** Nothing open: both ids null and no plan opening. Drops a load still in flight. */
function enterLibrary(): void {
  openSeq++
  usePlansStore.setState({ sourceId: null, activePlanId: null, opening: null })
}

/**
 * Leave the open plan for the plan library: save it, then close it. The stored
 * `lastPlanId` is left alone, so a reload reopens the plan. The loaded game
 * data and the block store stay as a cache; nothing reads them in the library
 * and the autosave writes nothing without an open plan.
 */
export function openLibrary(): void {
  saveAppState()
  enterLibrary()
}

/** A stored plan's content, read without touching anything: an empty plan when nothing is stored, null when unreadable (never quarantined here). */
export function readStoredPlan(planId: string): AppState | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(planKey(planId))
  } catch {
    // Storage unreadable is not an empty plan: exporting or copying it would silently lose the content.
    return null
  }
  if (raw === null) return emptyAppState()
  const result = parseRawAppState(raw, 'Malformed JSON in localStorage')
  return result.type === 'ok' ? result.appState : null
}

/** How many blocks a plan has: the open one's live count, else the stored one's; null when unreadable. */
export function storedBlockCount(planId: string): number | null {
  if (planId === usePlansStore.getState().activePlanId) return useBlockStore.getState().blocks.length
  return readStoredPlan(planId)?.blocks.length ?? null
}

const UNREADABLE = "This plan's content cannot be read."

export type ExportStoredResult =
  | { type: 'ok'; json: string; fileName: string }
  | { type: 'error'; message: string }

/**
 * The export file of a stored plan, which need not be the open one. The stamp's
 * Factorio version is the loaded data's when it is this plan's data set, else
 * `knownVersion` (the bundled set's `info.json`), else omitted.
 */
export function exportStoredPlan(planId: string, knownVersion?: string): ExportStoredResult {
  const entry = usePlansStore.getState().plans.find(p => p.id === planId)
  if (!entry) return { type: 'error', message: PLAN_GONE }
  // The open plan's stored body is stale when its last autosave was refused: the live state is the truth.
  const appState = planId === usePlansStore.getState().activePlanId ? selectAppState(useBlockStore.getState()) : readStoredPlan(planId)
  if (appState === null) return { type: 'error', message: UNREADABLE }
  const fileName = exportFileName(entry.name, new Date())
  if (entry.dataSet === null) return { type: 'ok', json: JSON.stringify(appState, null, 2), fileName }
  const status = useGameDataStore.getState().status
  const version = status.type === 'loaded' && normalizeDatasetId(status.sourceId) === entry.dataSet ? status.gameData.factorioVersion : knownVersion
  return { type: 'ok', json: exportPlanJson(appState, makeDataSetStamp(entry.dataSet, dataSetName(entry.dataSet), version)), fileName }
}

export type LoadForImportResult =
  | { type: 'loaded' }
  | { type: 'failed'; message: string }

/** Library only: load the data set a plan file is imported into. */
export async function loadDataSetForImport(dataSet: string, opts: { reload?: boolean } = {}): Promise<LoadForImportResult> {
  const { activePlanId, opening } = usePlansStore.getState()
  if (activePlanId !== null || opening !== null) return { type: 'failed', message: 'Open the plan library first.' }
  const id = normalizeDatasetId(dataSet)
  const status = useGameDataStore.getState().status
  if (status.type === 'loaded' && normalizeDatasetId(status.sourceId) === id && !opts.reload) return { type: 'loaded' }
  const seq = ++openSeq
  const r = await loadDataSet(id, seq)
  if (r.type === 'loaded') return { type: 'loaded' }
  if (r.type === 'superseded') return { type: 'failed', message: 'Another plan opened meanwhile.' }
  if (r.type === 'missing-upload') return { type: 'failed', message: 'That game data file is not stored in this browser.' }
  return { type: 'failed', message: r.message }
}

// ---------------------------------------------------------------------------
// Plan actions
// ---------------------------------------------------------------------------

/**
 * Error unless game data is loaded and no plan is being opened, and (when
 * given) `sourceId` is the data set the caller's input was checked against.
 * Only `importPlanAsNew` uses it.
 */
function guardActive(sourceId?: string): LoadAppStateResult | null {
  const status = useGameDataStore.getState().status
  if (status.type !== 'loaded' || usePlansStore.getState().opening !== null) return { type: 'error', message: 'Load game data first.' }
  if (sourceId !== undefined && normalizeDatasetId(sourceId) !== normalizeDatasetId(status.sourceId)) {
    return { type: 'error', message: 'The loaded game data changed; pick the file again.' }
  }
  return null
}

/** Error unless a plan is open and not being replaced. */
function guardOpenPlan(): LoadAppStateResult | null {
  const { activePlanId, opening } = usePlansStore.getState()
  return activePlanId === null || opening !== null ? { type: 'error', message: 'No plan is open.' } : null
}

/**
 * Merge the plan list stored by other tabs into this tab's. The stored list
 * (membership, order, names, times) wins, so a plan missing from it was
 * deleted elsewhere, except plans only in memory because storage refused their
 * write (`pending`). The open plan is per tab: it only changes when another
 * tab deleted it, and then the next (else previous) surviving plan of the
 * whole list is opened without saving the deleted one (else the library, when
 * none survives). Does nothing without a readable stored
 * list (an unreadable one is only recovered at startup), and never writes the
 * list. Returns the stored `lastPlanId`, null when unknown.
 */
export function syncPlanIndex(): string | null {
  const { plans: memory, activePlanId, opening } = usePlansStore.getState()
  let raw: string | null
  try {
    raw = localStorage.getItem(PLAN_LIST_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  if (pending.size === 0 && lastSynced?.raw === raw) return lastSynced.lastPlanId
  const parsed = parseStoredIndex(raw)
  if (parsed === null) return null
  lastSynced = { raw, lastPlanId: parsed.lastPlanId }
  const merged = mergeStored(parsed.plans, memory)

  if (opening === null && activePlanId !== null && !merged.some(p => p.id === activePlanId)) {
    const at = Math.max(memory.findIndex(p => p.id === activePlanId), 0)
    const around = [...memory.slice(at + 1), ...memory.slice(0, at).reverse()]
    const next = around.map(p => merged.find(m => m.id === p.id)).find(p => p !== undefined) ?? merged[0]
    usePlansStore.setState({ plans: merged })
    if (!next) {
      enterLibrary()
      return parsed.lastPlanId
    }
    void openPlan(next.id, { saveCurrent: false })
    return parsed.lastPlanId
  }
  if (!samePlans(merged, memory)) usePlansStore.setState({ plans: merged })
  return parsed.lastPlanId
}

/** The plan list after merging what other tabs stored (call `saveAppState()` first, it rewrites the list), and the stored `lastPlanId` (null when unknown). Null when the sync started opening another plan: the caller's plan is gone. */
function currentIndex(): { plans: PlanEntry[]; activePlanId: string | null; sourceId: string | null; storedLast: string | null } | LoadAppStateResult {
  const storedLast = syncPlanIndex()
  const { plans, activePlanId, sourceId, opening } = usePlansStore.getState()
  if (opening !== null) return OPENING
  return { plans, activePlanId, sourceId, storedLast }
}

const GONE: LoadAppStateResult = { type: 'error', message: PLAN_GONE }
const OPENING: LoadAppStateResult = { type: 'error', message: 'A plan is opening; try again in a moment.' }

/**
 * Make `plans` the plan list and `activePlanId` this tab's open plan, and
 * persist it. The stored `lastPlanId` is the last tab's that opened a plan, so
 * it is kept (when still listed) unless `activeChanged`.
 */
function commitIndex(plans: PlanEntry[], activePlanId: string | null, activeChanged: boolean, storedLast: string | null): void {
  usePlansStore.setState({ plans, activePlanId })
  const lastPlanId = !activeChanged && storedLast !== null && plans.some(p => p.id === storedLast) ? storedLast : activePlanId
  persistIndex(lastPlanId)
}

/**
 * Copy a plan (with fresh ids) right after it. Without `planId`, or with the open plan's, the open plan is
 * copied and the copy becomes the open plan. Another plan's stored content is copied under a new key and
 * nothing opens (the library stays).
 */
export function duplicatePlan(planId?: string): LoadAppStateResult {
  if (planId === undefined || planId === usePlansStore.getState().activePlanId) return duplicateOpenPlan()
  const index = currentIndex()
  if ('type' in index) return index
  const { plans, activePlanId, storedLast } = index
  const at = plans.findIndex(p => p.id === planId)
  if (at < 0) return GONE
  const source = plans[at]
  const body = readStoredPlan(planId)
  if (body === null) return { type: 'error', message: UNREADABLE }
  const entry = freshEntry(`${source.name} (copy)`.slice(0, PLAN_NAME_MAX_LENGTH), source.dataSet)
  try {
    localStorage.setItem(planKey(entry.id), JSON.stringify(clonePlan(body)))
  } catch {
    return { type: 'error', message: 'Could not store the copy.' }
  }
  commitIndex([...plans.slice(0, at + 1), entry, ...plans.slice(at + 1)], activePlanId, false, storedLast)
  return { type: 'ok' }
}

function duplicateOpenPlan(): LoadAppStateResult {
  const blocked = guardOpenPlan()
  if (blocked) return blocked
  const before = usePlansStore.getState().activePlanId
  saveAppState()
  const index = currentIndex()
  // The sync moved this tab off a plan deleted elsewhere: what is on screen is no longer the plan the user clicked.
  if ('type' in index || index.activePlanId !== before || index.activePlanId === null) return GONE
  const { plans, activePlanId, sourceId, storedLast } = index
  const copy = clonePlan(selectAppState(useBlockStore.getState()))
  const at = plans.findIndex(p => p.id === activePlanId)
  const entry = freshEntry(`${plans[at].name} (copy)`.slice(0, PLAN_NAME_MAX_LENGTH), sourceId)
  commitIndex([...plans.slice(0, at + 1), entry, ...plans.slice(at + 1)], entry.id, true, storedLast)
  useBlockStore.getState().setAppState(copy)
  return { type: 'ok' }
}

/** Rename a plan; the name is trimmed and cut to the length limit, and must not end up empty. A rename is not a content change: `updatedAt` stays. */
export function renamePlan(planId: string, name: string): LoadAppStateResult {
  const index = currentIndex()
  if ('type' in index) return index
  const { plans, activePlanId, storedLast } = index
  const trimmed = name.trim().slice(0, PLAN_NAME_MAX_LENGTH).trim()
  if (trimmed === '') return { type: 'error', message: 'A plan needs a name.' }
  if (!plans.some(p => p.id === planId)) return GONE
  commitIndex(plans.map(p => (p.id === planId ? { ...p, name: trimmed } : p)), activePlanId, false, storedLast)
  return { type: 'ok' }
}

/**
 * Delete a plan, open or not. Deleting the open one opens the next (else previous) plan of
 * the whole list, which may belong to another data set (it then loads behind
 * the opening screen); deleting the only plan opens the library. An upload no plan uses any more is removed.
 */
export function deletePlan(planId: string): LoadAppStateResult {
  const index = currentIndex()
  if ('type' in index) return index
  const { plans, activePlanId, storedLast } = index
  const at = plans.findIndex(p => p.id === planId)
  if (at < 0) return GONE
  try {
    localStorage.removeItem(planKey(planId))
  } catch {
    // localStorage unavailable — ignore.
  }
  const deleted = plans[at]
  const wasActive = planId === activePlanId
  const next = plans.filter(p => p.id !== planId)
  const target = wasActive ? (next[at] ?? next[at - 1]) : undefined
  commitIndex(next, wasActive ? (target?.id ?? null) : activePlanId, wasActive, storedLast)
  if (wasActive && target) void openPlan(target.id, { saveCurrent: false, reloadBody: true })
  else if (wasActive) enterLibrary()
  if (deleted.dataSet !== null && isCustomSourceId(deleted.dataSet)) void releaseUnusedUpload(deleted.dataSet)
  return { type: 'ok' }
}

/**
 * Add an imported plan, named after `fileName` (or "Plan N"), and open it.
 * `sourceId` is the data set the plan was checked against. In the editor the
 * previously open plan is saved and left untouched; from the library the plan
 * is stored first, then listed, then opened. Ids are regenerated.
 */
export function importPlanAsNew(appState: AppState, sourceId: string, fileName: string): LoadAppStateResult {
  const blocked = guardActive(sourceId)
  if (blocked) return blocked
  const before = usePlansStore.getState().activePlanId
  if (before === null) return importIntoLibrary(appState, fileName)
  saveAppState()
  const index = currentIndex()
  if ('type' in index || index.activePlanId !== before) return GONE
  const { plans, sourceId: loaded, storedLast } = index
  const entry = freshEntry(planNameFromFileName(fileName) || nextPlanName(plans), loaded)
  commitIndex([...plans, entry], entry.id, true, storedLast)
  useBlockStore.getState().setAppState(clonePlan(appState))
  return { type: 'ok' }
}

function importIntoLibrary(appState: AppState, fileName: string): LoadAppStateResult {
  const index = currentIndex()
  if ('type' in index) return index
  const { plans, storedLast } = index
  const status = useGameDataStore.getState().status
  if (status.type !== 'loaded') return { type: 'error', message: 'Load game data first.' }
  const entry = freshEntry(planNameFromFileName(fileName) || nextPlanName(plans), normalizeDatasetId(status.sourceId))
  // The body goes first: a failure between the two writes must not list a plan with no body.
  try {
    localStorage.setItem(planKey(entry.id), JSON.stringify(clonePlan(appState)))
  } catch {
    return { type: 'error', message: 'Could not store the plan.' }
  }
  commitIndex([...plans, entry], null, false, storedLast)
  void openPlan(entry.id, { saveCurrent: false })
  return { type: 'ok' }
}

// ---------------------------------------------------------------------------
// Auto-save subscription
// ---------------------------------------------------------------------------

/**
 * Move older plan layouts into the plan list, then subscribe to block store
 * changes and auto-save to localStorage on each change, and merge the plan list
 * other tabs write (`storage` events on the list key). Returns an unsubscribe
 * function for cleanup.
 *
 * Call this once at app startup. It opens nothing: `openStartPlan` does, which
 * loads the plan's game data.
 */
export function initAppStatePersistence(): () => void {
  const { index, written } = migratePlanStorage()
  usePlansStore.setState({ sourceId: null, plans: index.plans, activePlanId: null, opening: null })
  startLastPlanId = index.lastPlanId
  if (!written) markUnwritten()

  const unsubBlocks = useBlockStore.subscribe((state, prevState) => {
    if (
      state.blocks !== prevState.blocks ||
      state.activeBlockId !== prevState.activeBlockId ||
      state.horizonTechnologyIds !== prevState.horizonTechnologyIds ||
      state.defaultMachineOverrides !== prevState.defaultMachineOverrides
    ) {
      saveAppState()
    }
  })

  const onStorage = (e: StorageEvent) => {
    if (e.storageArea === localStorage && e.key === PLAN_LIST_KEY) syncPlanIndex()
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)

  return () => {
    unsubBlocks()
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
    resetTabState()
  }
}
