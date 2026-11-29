import { GameDataSchema, ModSetOnlySchema, AppStateSchema, PlanIndexSchema, LegacyPlanIndexSchema, PlanDataSetStampSchema } from './schema'
import type { GameData, AppState, PlanIndex, LegacyPlanIndex, PlanDataSetStamp } from './schema'

export class GameDataLoadError extends Error {
  readonly issues: { path: string; message: string }[]

  constructor(issues: { path: string; message: string }[]) {
    const summary = issues
      .slice(0, 5)
      .map(i => `${i.path}: ${i.message}`)
      .join('\n')
    super(`Invalid game data:\n${summary}${issues.length > 5 ? `\n…and ${issues.length - 5} more` : ''}`)
    this.name = 'GameDataLoadError'
    this.issues = issues
  }
}

export class AppStateLoadError extends Error {
  readonly issues: { path: string; message: string }[]

  constructor(issues: { path: string; message: string }[]) {
    const summary = issues
      .slice(0, 5)
      .map(i => `${i.path}: ${i.message}`)
      .join('\n')
    super(`Invalid app state data:\n${summary}${issues.length > 5 ? `\n…and ${issues.length - 5} more` : ''}`)
    this.name = 'AppStateLoadError'
    this.issues = issues
  }
}

function formatZodError(
  error: import('zod').ZodError,
): { path: string; message: string }[] {
  return error.issues.map(issue => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }))
}

/**
 * Parse and validate a raw JSON value as GameData.
 * Throws GameDataLoadError if validation fails.
 */
export function parseGameData(raw: unknown): GameData {
  const result = GameDataSchema.safeParse(raw)
  if (!result.success) {
    throw new GameDataLoadError(formatZodError(result.error))
  }
  return result.data
}

/**
 * Parse a JSON string, then validate as GameData.
 * Throws SyntaxError if the string is not valid JSON.
 * Throws GameDataLoadError if validation fails.
 */
export function loadGameDataFromJson(json: string): GameData {
  const raw: unknown = JSON.parse(json)
  return parseGameData(raw)
}

/**
 * Parse and validate a raw JSON value as AppState.
 * Throws AppStateLoadError if validation fails.
 */
export function parseAppState(raw: unknown): AppState {
  const result = AppStateSchema.safeParse(raw)
  if (!result.success) {
    throw new AppStateLoadError(formatZodError(result.error))
  }
  return result.data
}

/**
 * The data set stamp of an exported plan file, or null when the file has none
 * or it is malformed (the stamp is advisory, so it is never an error).
 */
export function parsePlanDataSetStamp(raw: unknown): PlanDataSetStamp | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !('dataSet' in raw)) return null
  const result = PlanDataSetStampSchema.safeParse(raw.dataSet)
  return result.success ? result.data : null
}

/**
 * Parse and validate a raw JSON value as a PlanIndex.
 * Throws AppStateLoadError if validation fails.
 */
export function parsePlanIndex(raw: unknown): PlanIndex {
  const result = PlanIndexSchema.safeParse(raw)
  if (!result.success) {
    throw new AppStateLoadError(formatZodError(result.error))
  }
  return result.data
}

/**
 * Parse and validate a raw JSON value as the per-data-set plan index of older versions.
 * Throws AppStateLoadError if validation fails.
 */
export function parseLegacyPlanIndex(raw: unknown): LegacyPlanIndex {
  const result = LegacyPlanIndexSchema.safeParse(raw)
  if (!result.success) {
    throw new AppStateLoadError(formatZodError(result.error))
  }
  return result.data
}

/**
 * Parse a JSON string, then validate as AppState.
 * Throws SyntaxError if the string is not valid JSON.
 * Throws AppStateLoadError if validation fails.
 */
export function loadAppStateFromJson(json: string): AppState {
  const raw: unknown = JSON.parse(json)
  return parseAppState(raw)
}

/** The mod set of a game-data file, without validating the rest of it. Throws when the file has none. */
export function parseModSet(json: string): Record<string, string> {
  return ModSetOnlySchema.parse(JSON.parse(json)).modSet
}
