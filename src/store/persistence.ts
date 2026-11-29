import { useBlockStore, makeEmptyBlock, selectAppState, clonePlan } from './blockStore'
import { useGameDataStore } from './gameDataStore'
import { usePlansStore, plansOfDataSet } from './plansStore'
import { parseAppState, parsePlanIndex, parseLegacyPlanIndex, parsePlanDataSetStamp, AppStateLoadError } from '../data/loader'
import {
  planKey, parseLegacyPlanStorageKey, normalizeDatasetId, isCustomSourceId, isStorageKeyOf, isSameDataSet,
  CORRUPT_SUFFIX, CUSTOM_LEGACY_PLAN_KEY_PREFIX, CUSTOM_PLAN_INDEX_KEY_PREFIX, CUSTOM_PLAN_KEY_PREFIX,
  PLAN_KEY_PREFIX, PLAN_LIST_KEY, GAME_DATA_SOURCE_KEY,
} from './sourceId'
import { SERVER_DATASETS } from './dataSets'
import { flattenBlock } from '../solver/index'
import type { AppState, GameData, LegacyPlanIndex, PlanDataSetStamp, PlanEntry, PlanIndex, SubPlan } from '../data/types'

// Every saved plan is listed in one stored list (`PLAN_LIST_KEY`: the plans in
// library order, each with its data set and last-change time, and the plan the
// last tab opened) and has one key for its content (`planKey(id)`). The menu
// shows the loaded data set's plans. The key the autosave writes to is derived
// from usePlansStore, so switching plans means moving the active plan id there
// before the block store is replaced. Several tabs share the list: every plan
// action first merges the stored list into the tab's (syncPlanIndex), and the
// stored `lastPlanId` is the last tab's that opened a plan. Older layouts (one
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
/** The stored list as last read or written, so an unchanged one is not parsed again on every autosave. */
let lastSynced: { raw: string; lastPlanId: string | null } | null = null
/** Another tab removed this custom upload's plans; nothing of this data set may be written back. */
let dataSetRemoved = false
/** The plan this tab last had open in each data set it activated. */
const lastOpened = new Map<string, string>()

function resetTabState(): void {
  pending.clear()
  lastSynced = null
  dataSetRemoved = false
  lastOpened.clear()
}

/** Key the autosave writes to; null until a data set has been activated. */
function activePlanKey(): string | null {
  const { sourceId, activePlanId } = usePlansStore.getState()
  return sourceId !== null && activePlanId !== null ? planKey(activePlanId) : null
}

// ---------------------------------------------------------------------------
// Plan names
// ---------------------------------------------------------------------------

/** "Plan N" for the first N (count + 1 upwards) not already used in `plans` (callers pass one data set's plans). */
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
export function makeDataSetStamp(sourceId: string, name: string, factorioVersion: string): PlanDataSetStamp {
  return { id: normalizeDatasetId(sourceId), name, factorioVersion }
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
 * No-op while no data set is active or while game data is loading. Silently ignores QuotaExceededError and
 * other write failures.
 */
export function saveAppState(): void {
  if (activePlanKey() === null) return
  // While a data set is loading, the plan list still points at the one being replaced; writing now could recreate keys that were just removed.
  if (useGameDataStore.getState().status.type === 'loading') return
  // Another tab may have deleted this plan (or removed the whole upload) since the last action; writing first would bring its key back.
  const storedLast = syncPlanIndex()
  if (dataSetRemoved) return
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

function resetToEmptyPlan(): void {
  const block = makeEmptyBlock('Factory')
  useBlockStore.getState().setAppState({
    blocks: [block],
    activeBlockId: block.id,
    horizonTechnologyIds: [],
    defaultMachineOverrides: {},
  })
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
  const plans = [...stored]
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

/** Write the in-memory plan list with `lastPlanId`; false when storage refused it or this tab's upload was removed. */
function writeIndex(lastPlanId: string | null): boolean {
  if (usePlansStore.getState().sourceId === null || dataSetRemoved) return false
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
  if (writeIndex(lastPlanId)) pending.clear()
  // A removed upload's plans are not memory-only: nothing may write them back.
  else if (!dataSetRemoved) markUnwritten()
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
// Activation
// ---------------------------------------------------------------------------

/**
 * Remove the plans stored for custom uploads, except those of `keepSourceId`.
 * Only one upload exists at a time, so its predecessors' plans can never be
 * reached again. Covers the old-layout keys an unfinished migration may have
 * left and the plans of the stored list (written back without them, then their
 * keys removed). Does not touch the plans store: this tab's next sync merges
 * the change, or finds its own upload removed.
 */
export function removeCustomPlans(keepSourceId?: string): void {
  const keep = keepSourceId === undefined ? undefined : normalizeDatasetId(keepSourceId)
  const prefixes = [CUSTOM_LEGACY_PLAN_KEY_PREFIX, CUSTOM_PLAN_INDEX_KEY_PREFIX, CUSTOM_PLAN_KEY_PREFIX]
  const drops = (p: PlanEntry) => p.dataSet !== null && isCustomSourceId(p.dataSet) && p.dataSet !== keep
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key === null || !prefixes.some(p => key.startsWith(p))) continue
      if (keep === undefined || !isStorageKeyOf(key, keep)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
    // Plans of a removed upload are never memory-only plans, whatever the stored list says.
    for (const p of usePlansStore.getState().plans) if (drops(p)) pending.delete(p.id)

    const raw = localStorage.getItem(PLAN_LIST_KEY)
    const stored = raw === null ? null : parseStoredIndex(raw)
    if (stored === null) return
    const dropped = stored.plans.filter(drops)
    if (dropped.length === 0) return
    const lastPlanId = dropped.some(p => p.id === stored.lastPlanId) ? null : stored.lastPlanId
    localStorage.setItem(PLAN_LIST_KEY, JSON.stringify({ lastPlanId, plans: stored.plans.filter(p => !drops(p)) }))
    for (const p of dropped) {
      localStorage.removeItem(planKey(p.id))
      localStorage.removeItem(planKey(p.id) + CORRUPT_SUFFIX)
    }
  } catch {
    // localStorage unavailable — ignore.
  }
}

/**
 * Make `sourceId` the loaded data set: the menu lists its plans, later
 * autosaves write to the plan opened here (this tab's last one there, else the
 * stored `lastPlanId`, else the most recently edited), and the block store is
 * replaced by that plan (or an empty one if it is missing or unreadable). Does
 * nothing if that data set is already active. Plans that belong to no data set
 * yet join it; a data set without plans gets an empty "Plan 1".
 *
 * The key is switched before the store is replaced, so the previous data
 * set's plan is never written under the new key (and is not saved first:
 * removed custom-upload keys must not come back).
 */
export function activateDataSet(sourceId: string): void {
  const id = normalizeDatasetId(sourceId)
  if (id === usePlansStore.getState().sourceId) return
  // Only one custom upload exists at a time; drop plans of replaced ones.
  if (isCustomSourceId(id)) removeCustomPlans(id)
  if (dataSetRemoved) {
    // The tab's upload was removed elsewhere: its plans must not come back through `pending`.
    const left = usePlansStore.getState().sourceId
    for (const p of usePlansStore.getState().plans) if (p.dataSet === left) pending.delete(p.id)
  }
  dataSetRemoved = false
  lastSynced = null

  let plans = usePlansStore.getState().plans
  let storedLast: string | null = null
  try {
    const raw = localStorage.getItem(PLAN_LIST_KEY)
    const stored = raw === null ? null : parseStoredIndex(raw)
    if (stored) {
      plans = mergeStored(stored.plans, plans)
      storedLast = stored.lastPlanId
    }
  } catch {
    // localStorage unavailable — keep the in-memory list.
  }
  plans = plans.map(p => (p.dataSet === null ? { ...p, dataSet: id } : p))
  let mine = plansOfDataSet(plans, id)
  if (mine.length === 0) {
    const entry = freshEntry('Plan 1', id)
    plans = [...plans, entry]
    mine = [entry]
  }
  const has = (planId: string | null | undefined): planId is string => !!planId && mine.some(p => p.id === planId)
  const remembered = lastOpened.get(id)
  let activePlanId: string
  if (has(remembered)) activePlanId = remembered
  else if (has(storedLast)) activePlanId = storedLast
  else activePlanId = mine.reduce((best, p) => (p.updatedAt > best.updatedAt ? p : best)).id
  usePlansStore.setState({ sourceId: id, plans, activePlanId })
  lastOpened.set(id, activePlanId)
  persistIndex(activePlanId)
  loadActivePlan()
}

// ---------------------------------------------------------------------------
// Plan actions
// ---------------------------------------------------------------------------

/**
 * Error unless game data is loaded, the plan list belongs to it and (when
 * given) `sourceId` is the data set the caller's input was checked against.
 */
function guardActive(sourceId?: string): LoadAppStateResult | null {
  const status = useGameDataStore.getState().status
  const listed = usePlansStore.getState().sourceId
  if (status.type !== 'loaded' || listed === null) return { type: 'error', message: 'Load game data first.' }
  const loaded = normalizeDatasetId(status.sourceId)
  if (loaded !== listed || (sourceId !== undefined && normalizeDatasetId(sourceId) !== loaded)) {
    return { type: 'error', message: 'The loaded game data changed; pick the file again.' }
  }
  return null
}

/**
 * Merge the plan list stored by other tabs into this tab's. The stored list
 * (membership, order, names, times) wins, so a plan missing from it was
 * deleted elsewhere, except plans only in memory because storage refused their
 * write (`pending`). The open plan is per tab: it only changes when another
 * tab deleted it, and then the next (else previous) surviving plan of the data
 * set is loaded without saving the deleted one. Does nothing without a
 * readable stored list (an unreadable one is only recovered at startup) or
 * unless the data set is loaded, and never writes the list. When the stored
 * list has no plan of this tab's custom upload, another tab removed it: later
 * writes are suppressed. Returns the stored `lastPlanId`, null when unknown.
 */
export function syncPlanIndex(): string | null {
  const { sourceId, plans: memory, activePlanId } = usePlansStore.getState()
  if (sourceId === null || activePlanId === null) return null
  const status = useGameDataStore.getState().status
  if (status.type !== 'loaded' || normalizeDatasetId(status.sourceId) !== sourceId) return null
  if (dataSetRemoved) return null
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
  // Plans of no data set (a rebuilt list) join the one loaded here, as activation does; the next write stores that.
  const stored = { ...parsed, plans: parsed.plans.map(p => (p.dataSet === null ? { ...p, dataSet: sourceId } : p)) }

  const mineMem = plansOfDataSet(memory, sourceId)
  if (!stored.plans.some(p => p.dataSet === sourceId)) {
    if (isCustomSourceId(sourceId)) {
      // Another tab removed this upload (its plans are gone from the list).
      if (mineMem.some(p => !pending.has(p.id))) {
        dataSetRemoved = true
        return null
      }
    } else {
      // A bundled data set's plans only vanish by tampering: keep them and write them back.
      for (const p of mineMem) pending.add(p.id)
    }
  }
  let merged = mergeStored(stored.plans, memory)

  const listed = new Set(merged.map(p => p.id))
  const activeDeleted = !listed.has(activePlanId)
  let nextActive = activePlanId
  if (activeDeleted) {
    const at = mineMem.findIndex(p => p.id === activePlanId)
    const around = [...mineMem.slice(at + 1), ...mineMem.slice(0, Math.max(at, 0)).reverse()]
    let next = around.find(p => listed.has(p.id)) ?? plansOfDataSet(merged, sourceId)[0]
    if (!next) {
      next = freshEntry('Plan 1', sourceId)
      merged = [...merged, next]
    }
    nextActive = next.id
  }
  if (samePlans(merged, memory) && !activeDeleted) return stored.lastPlanId
  usePlansStore.setState({ plans: merged, activePlanId: nextActive })
  if (activeDeleted) {
    lastOpened.set(sourceId, nextActive)
    loadActivePlan()
  }
  return stored.lastPlanId
}

/** The plan list after merging what other tabs stored (call `saveAppState()` first, it rewrites the list), and the stored `lastPlanId` (null when unknown). */
function currentIndex(): { plans: PlanEntry[]; activePlanId: string; sourceId: string; storedLast: string | null } {
  const storedLast = syncPlanIndex()
  const { plans, activePlanId, sourceId } = usePlansStore.getState()
  if (sourceId === null || activePlanId === null) throw new Error('No plan list is active')
  return { plans, activePlanId, sourceId, storedLast }
}

/**
 * Make `plans` the plan list and `activePlanId` this tab's open plan, and
 * persist it. The stored `lastPlanId` is the last tab's that opened a plan, so
 * it is kept (when still listed) unless `activeChanged`.
 */
function commitIndex(plans: PlanEntry[], activePlanId: string, activeChanged: boolean, storedLast: string | null): void {
  const { sourceId } = usePlansStore.getState()
  usePlansStore.setState({ plans, activePlanId })
  if (sourceId !== null) lastOpened.set(sourceId, activePlanId)
  const lastPlanId = !activeChanged && storedLast !== null && plans.some(p => p.id === storedLast) ? storedLast : activePlanId
  persistIndex(lastPlanId)
}

/** Switch to another plan of the loaded data set. */
export function switchPlan(planId: string): LoadAppStateResult {
  const blocked = guardActive()
  if (blocked) return blocked
  const before = usePlansStore.getState().activePlanId
  saveAppState()
  const { plans, activePlanId, sourceId, storedLast } = currentIndex()
  if (planId === activePlanId) {
    // The sync already moved this tab onto the clicked plan (its own was deleted elsewhere): still record the choice.
    if (before !== planId) commitIndex(plans, planId, true, storedLast)
    return { type: 'ok' }
  }
  if (!plansOfDataSet(plans, sourceId).some(p => p.id === planId)) return { type: 'error', message: 'That plan no longer exists.' }
  commitIndex(plans, planId, true, storedLast)
  loadActivePlan()
  return { type: 'ok' }
}

/** Add an empty plan ("Plan N") and make it active. */
export function createPlan(): LoadAppStateResult {
  const blocked = guardActive()
  if (blocked) return blocked
  saveAppState()
  const { plans, sourceId, storedLast } = currentIndex()
  const entry = freshEntry(nextPlanName(plansOfDataSet(plans, sourceId)), sourceId)
  commitIndex([...plans, entry], entry.id, true, storedLast)
  resetToEmptyPlan()
  return { type: 'ok' }
}

/** Copy the active plan (with fresh ids) right after it and make the copy active. */
export function duplicatePlan(): LoadAppStateResult {
  const blocked = guardActive()
  if (blocked) return blocked
  const before = usePlansStore.getState().activePlanId
  saveAppState()
  const { plans, activePlanId, sourceId, storedLast } = currentIndex()
  // The sync moved this tab off a plan deleted elsewhere: what is on screen is no longer the plan the user clicked.
  if (activePlanId !== before) return { type: 'error', message: 'That plan no longer exists.' }
  const copy = clonePlan(selectAppState(useBlockStore.getState()))
  const at = plans.findIndex(p => p.id === activePlanId)
  const entry = freshEntry(`${plans[at].name} (copy)`.slice(0, PLAN_NAME_MAX_LENGTH), sourceId)
  commitIndex([...plans.slice(0, at + 1), entry, ...plans.slice(at + 1)], entry.id, true, storedLast)
  useBlockStore.getState().setAppState(copy)
  return { type: 'ok' }
}

/** Rename a plan; the name is trimmed and cut to the length limit, and must not end up empty. A rename is not a content change: `updatedAt` stays. */
export function renamePlan(planId: string, name: string): LoadAppStateResult {
  const blocked = guardActive()
  if (blocked) return blocked
  const { plans, activePlanId, sourceId, storedLast } = currentIndex()
  const trimmed = name.trim().slice(0, PLAN_NAME_MAX_LENGTH).trim()
  if (trimmed === '') return { type: 'error', message: 'A plan needs a name.' }
  if (!plansOfDataSet(plans, sourceId).some(p => p.id === planId)) return { type: 'error', message: 'That plan no longer exists.' }
  commitIndex(plans.map(p => (p.id === planId ? { ...p, name: trimmed } : p)), activePlanId, false, storedLast)
  return { type: 'ok' }
}

/**
 * Delete a plan of the loaded data set. Deleting the open one opens the next
 * (else previous) plan of that data set; deleting the data set's only plan
 * leaves a fresh empty "Plan 1" in its place.
 */
export function deletePlan(planId: string): LoadAppStateResult {
  const blocked = guardActive()
  if (blocked) return blocked
  const { plans, activePlanId, sourceId, storedLast } = currentIndex()
  const mine = plansOfDataSet(plans, sourceId)
  const at = mine.findIndex(p => p.id === planId)
  if (at < 0) return { type: 'error', message: 'That plan no longer exists.' }
  try {
    localStorage.removeItem(planKey(planId))
  } catch {
    // localStorage unavailable — ignore.
  }
  const position = plans.findIndex(p => p.id === planId)
  let next = plans.filter(p => p.id !== planId)
  if (mine.length === 1) next = [...next.slice(0, position), freshEntry('Plan 1', sourceId), ...next.slice(position)]
  const wasActive = planId === activePlanId
  const mineAfter = plansOfDataSet(next, sourceId)
  const nextActive = wasActive ? (mineAfter[at] ?? mineAfter[at - 1] ?? mineAfter[0]).id : activePlanId
  commitIndex(next, nextActive, wasActive, storedLast)
  if (wasActive) loadActivePlan()
  return { type: 'ok' }
}

/**
 * Add an imported plan as a new active plan, named after `fileName` (or "Plan N").
 * `sourceId` is the data set the plan was checked against. The previously
 * active plan is saved and left untouched; ids are regenerated.
 */
export function importPlanAsNew(appState: AppState, sourceId: string, fileName: string): LoadAppStateResult {
  const blocked = guardActive(sourceId)
  if (blocked) return blocked
  saveAppState()
  const { plans, sourceId: loaded, storedLast } = currentIndex()
  const entry = freshEntry(planNameFromFileName(fileName) || nextPlanName(plansOfDataSet(plans, loaded)), loaded)
  commitIndex([...plans, entry], entry.id, true, storedLast)
  useBlockStore.getState().setAppState(clonePlan(appState))
  return { type: 'ok' }
}

// ---------------------------------------------------------------------------
// Auto-save subscription
// ---------------------------------------------------------------------------

/**
 * Move older plan layouts into the plan list, then subscribe to block store
 * changes and auto-save to localStorage on each change, activate a data set's
 * plans whenever it finishes loading, and merge the plan list other tabs write
 * (`storage` events on the list key). Returns an unsubscribe function for
 * cleanup.
 *
 * Call this once at app startup. No plan is loaded until game data is.
 */
export function initAppStatePersistence(): () => void {
  const { index, written } = migratePlanStorage()
  usePlansStore.setState({ sourceId: null, plans: index.plans, activePlanId: null })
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
  const unsubGameData = useGameDataStore.subscribe((state) => {
    if (state.status.type === 'loaded') {
      activateDataSet(state.status.sourceId)
      // Re-loading the active data set skips activation; catch up with what other tabs stored meanwhile.
      syncPlanIndex()
    }
  })
  const { status } = useGameDataStore.getState()
  if (status.type === 'loaded') activateDataSet(status.sourceId)

  const onStorage = (e: StorageEvent) => {
    if (e.storageArea === localStorage && e.key === PLAN_LIST_KEY) syncPlanIndex()
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)

  return () => {
    unsubBlocks()
    unsubGameData()
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
    resetTabState()
  }
}
