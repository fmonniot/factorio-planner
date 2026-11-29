// Dependency-free helpers for game data source ids and the plan storage keys
// derived from them. Kept apart from the stores so e2e support code can import
// them without pulling in the app.

const CUSTOM_PREFIX = 'custom:'

const LEGACY_PLAN_KEY_PREFIX = 'factorio-planner:app-state:'
const PLAN_INDEX_KEY_PREFIX = 'factorio-planner:plan-index:'

/** Prefix of the key of one saved plan (`<prefix><planId>`); the older per-data-set keys share it. */
export const PLAN_KEY_PREFIX = 'factorio-planner:plan:'

/**
 * Key of the list of every saved plan. It does not start with `PLAN_KEY_PREFIX`
 * (`plans` against `plan:`) but does start with `factorio-planner:plan`: match
 * keys exactly, never by that shorter prefix.
 */
export const PLAN_LIST_KEY = 'factorio-planner:plans'

/** Key of the data set the planner loads on start. */
export const GAME_DATA_SOURCE_KEY = 'factorio-planner:game-data-source'

/** Suffix of the key an unreadable stored value is moved to, so it stays recoverable. */
export const CORRUPT_SUFFIX = ':corrupt'

/** Source id of an uploaded data set, as shown by the data set selector. */
export function customSourceId(filename: string): string {
  return CUSTOM_PREFIX + filename
}

export function isCustomSourceId(sourceId: string): boolean {
  return sourceId.startsWith(CUSTOM_PREFIX)
}

/** The uploaded file name of a custom source id, or null for bundled data sets. */
export function customFilename(sourceId: string): string | null {
  return isCustomSourceId(sourceId) ? sourceId.slice(CUSTOM_PREFIX.length) : null
}

/** The 8-hex mod set fingerprint `customPlanSourceId` appends to a file name. */
const FINGERPRINT_RE = /#[0-9a-f]{8}$/

/** The uploaded file name of a custom source id without its fingerprint, or null for bundled data sets. */
export function customDisplayName(sourceId: string): string | null {
  const filename = customFilename(sourceId)
  return filename === null ? null : filename.replace(FINGERPRINT_RE, '')
}

/**
 * Source id under which a loaded custom data set is stored: the selector's id
 * plus a short fingerprint of its mod set, so two uploads that share a file
 * name but come from different mod sets do not share a plan.
 */
export function customPlanSourceId(filename: string, modSet: Record<string, string>): string {
  const canonical = Object.keys(modSet).sort().map(k => `${k}=${modSet[k]}`).join('\n')
  let hash = 5381
  for (let i = 0; i < canonical.length; i++) hash = ((hash * 33) ^ canonical.charCodeAt(i)) >>> 0
  return `${customSourceId(filename)}#${hash.toString(16).padStart(8, '0')}`
}

/** Data set id without trailing slashes (the Seablock id used to end in one). */
export function normalizeDatasetId(id: string): string {
  return id.replace(/\/+$/, '')
}

/**
 * Whether two data set ids denote the same game data. Bundled ids compare
 * after normalisation; two uploads compare by mod set fingerprint, so the file
 * name does not matter. A bundled id never matches an upload.
 */
export function isSameDataSet(a: string, b: string): boolean {
  const na = normalizeDatasetId(a)
  const nb = normalizeDatasetId(b)
  if (na === nb) return true
  if (!isCustomSourceId(na) || !isCustomSourceId(nb)) return false
  const fa = FINGERPRINT_RE.exec(na)
  const fb = FINGERPRINT_RE.exec(nb)
  return fa !== null && fb !== null && fa[0] === fb[0]
}

/** Key of one saved plan. */
export function planKey(planId: string): string {
  return PLAN_KEY_PREFIX + planId
}

/**
 * Key of the single plan a data set held before it could hold several (old
 * layout). Only read for migration. Trailing slashes are dropped so
 * `kompetenz-seablock/` and `kompetenz-seablock` share a plan.
 */
export function legacyPlanStorageKey(sourceId: string): string {
  return LEGACY_PLAN_KEY_PREFIX + normalizeDatasetId(sourceId)
}

/** Key of a data set's plan index in the old layout (its plan list and active plan). */
export function legacyPlanIndexKey(sourceId: string): string {
  return PLAN_INDEX_KEY_PREFIX + normalizeDatasetId(sourceId)
}

/** Prefix shared by the keys of all plans of one data set in the old layout; ends in `/`. */
export function legacyPlanKeyPrefix(sourceId: string): string {
  return PLAN_KEY_PREFIX + normalizeDatasetId(sourceId) + '/'
}

/** Key of one saved plan of a data set in the old layout. */
export function legacyPlanKey(sourceId: string, planId: string): string {
  return legacyPlanKeyPrefix(sourceId) + planId
}

/** Prefixes shared by the storage keys of all custom-upload plans. */
export const CUSTOM_LEGACY_PLAN_KEY_PREFIX = legacyPlanStorageKey(CUSTOM_PREFIX)
export const CUSTOM_PLAN_INDEX_KEY_PREFIX = legacyPlanIndexKey(CUSTOM_PREFIX)
export const CUSTOM_PLAN_KEY_PREFIX = PLAN_KEY_PREFIX + CUSTOM_PREFIX

/**
 * Whether `key` is one of the old-layout plan storage keys of `sourceId`: its
 * single plan, its index (or a `:corrupt` copy of either), or one of its plans
 * (or a `:corrupt` copy). Exact matching, so an upload whose file name merely starts
 * like another's is not mistaken for it.
 */
export function isStorageKeyOf(key: string, sourceId: string): boolean {
  const bare = key.endsWith(CORRUPT_SUFFIX) ? key.slice(0, -CORRUPT_SUFFIX.length) : key
  return bare === legacyPlanStorageKey(sourceId)
    || bare === legacyPlanIndexKey(sourceId)
    || key.startsWith(legacyPlanKeyPrefix(sourceId))
}

/** An old-layout plan storage key, classified; `sourceId` is normalised. */
export type LegacyPlanStorageKey =
  | { kind: 'single'; sourceId: string }                                  // app-state:<sid>
  | { kind: 'index'; sourceId: string; corrupt: boolean }                 // plan-index:<sid>[:corrupt]
  | { kind: 'plan'; sourceId: string; planId: string; corrupt: boolean }  // plan:<sid>/<id>[:corrupt]

/**
 * Classify `key` as an old-layout plan storage key; null for every other key
 * (including the new `plan:<id>` keys, which have no `/`, a corrupt copy of a
 * single plan, and the bare global `app-state` key).
 */
export function parseLegacyPlanStorageKey(key: string): LegacyPlanStorageKey | null {
  const corrupt = key.endsWith(CORRUPT_SUFFIX)
  const bare = corrupt ? key.slice(0, -CORRUPT_SUFFIX.length) : key
  if (bare.startsWith(LEGACY_PLAN_KEY_PREFIX)) {
    const sid = normalizeDatasetId(bare.slice(LEGACY_PLAN_KEY_PREFIX.length))
    return corrupt || sid === '' ? null : { kind: 'single', sourceId: sid }
  }
  if (bare.startsWith(PLAN_INDEX_KEY_PREFIX)) {
    const sid = normalizeDatasetId(bare.slice(PLAN_INDEX_KEY_PREFIX.length))
    return sid === '' ? null : { kind: 'index', sourceId: sid, corrupt }
  }
  if (bare.startsWith(PLAN_KEY_PREFIX)) {
    const rest = bare.slice(PLAN_KEY_PREFIX.length)
    const slash = rest.indexOf('/')
    if (slash < 0) return null
    const sid = normalizeDatasetId(rest.slice(0, slash))
    const planId = rest.slice(slash + 1)
    return sid === '' || planId === '' ? null : { kind: 'plan', sourceId: sid, planId, corrupt }
  }
  return null
}
