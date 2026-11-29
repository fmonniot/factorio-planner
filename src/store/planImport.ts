// Reading the data set a plan file is imported into, without touching the loaded game data. Writes no store.

import { findUnknownPlanIds } from './persistence'
import { SERVER_DATASETS } from './dataSets'
import { listUploadIds, loadUpload } from './uploadStore'
import { useGameDataStore, errorStatus } from './gameDataStore'
import { loadGameDataFromJson } from '../data/loader'
import { normalizeDatasetId, isCustomSourceId, customFingerprint } from './sourceId'
import type { AppState, GameData, PlanDataSetStamp } from '../data/types'

export type StampRoute =
  | { type: 'data-set'; dataSet: string }
  | { type: 'missing-upload'; dataSet: string }
  | { type: 'ask' }
  | { type: 'error'; message: string }

/** Which data set a file's stamp points at: a bundled one, a stored upload (exact id), an upload not stored, or nothing usable. */
export async function routePlanStamp(stamp: PlanDataSetStamp | null): Promise<StampRoute> {
  if (stamp === null) return { type: 'ask' }
  const id = normalizeDatasetId(stamp.id)
  if (SERVER_DATASETS.some(d => d.id === id)) return { type: 'data-set', dataSet: id }
  if (!isCustomSourceId(id) || customFingerprint(id) === null) return { type: 'ask' }
  try {
    return (await listUploadIds()).includes(id) ? { type: 'data-set', dataSet: id } : { type: 'missing-upload', dataSet: id }
  } catch (err) {
    return { type: 'error', message: err instanceof Error ? err.message : String(err) }
  }
}

export type ReadDataSetResult =
  | { type: 'ok'; gameData: GameData }
  | { type: 'missing-upload' }
  | { type: 'error'; message: string }

function failure(err: unknown): ReadDataSetResult {
  const status = errorStatus(err)
  return { type: 'error', message: status.type === 'error' ? status.message : String(err) }
}

/** Reads a data set into a value; never touches `useGameDataStore`. */
export async function readDataSet(dataSet: string): Promise<ReadDataSetResult> {
  try {
    const bundled = SERVER_DATASETS.find(d => d.id === dataSet)
    if (bundled) {
      const res = await fetch(bundled.url)
      if (!res.ok) return { type: 'error', message: `Could not load the game data (HTTP ${res.status})` }
      return { type: 'ok', gameData: loadGameDataFromJson(await res.text()) }
    }
    if (isCustomSourceId(dataSet)) {
      const up = await loadUpload(dataSet)
      if (up === null) return { type: 'missing-upload' }
      return { type: 'ok', gameData: loadGameDataFromJson(up.json) }
    }
    return { type: 'error', message: `Unknown game data "${dataSet}".` }
  } catch (err) {
    return failure(err)
  }
}

export type DataSetCheck = { type: 'ok'; unknownIds: string[] } | { type: 'error'; message: string }

/**
 * The ids of the plan that its own data set does not define. The loaded game data is reused when it is that data
 * set (unless `fresh`: the file was just stored again); otherwise the data set is read and dropped.
 */
export async function checkPlanAgainstDataSet(appState: AppState, dataSet: string, opts: { fresh?: boolean } = {}): Promise<DataSetCheck> {
  const status = useGameDataStore.getState().status
  if (!opts.fresh && status.type === 'loaded' && normalizeDatasetId(status.sourceId) === dataSet) {
    return { type: 'ok', unknownIds: findUnknownPlanIds(appState, status.gameData) }
  }
  const r = await readDataSet(dataSet)
  if (r.type === 'missing-upload') return { type: 'error', message: 'That game data file is not stored in this browser.' }
  if (r.type === 'error') return r
  return { type: 'ok', unknownIds: findUnknownPlanIds(appState, r.gameData) }
}
