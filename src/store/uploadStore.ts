// The uploaded game-data files, kept in IndexedDB under their source id
// (`custom:<file>#<fingerprint>`), several side by side. Imports no plan
// storage: persistence.ts calls in here, never the other way round.

import { loadGameDataFromJson, parseModSet, GameDataLoadError } from '../data/loader'
import { StoredUploadSchema } from '../data/schema'
import type { StoredUpload } from '../data/types'
import { customPlanSourceId, customDisplayName, customFingerprint, isCustomSourceId } from './sourceId'

export const UPLOAD_DB_NAME = 'factorio-planner'
export const UPLOAD_STORE_NAME = 'game-data'
export const UPLOAD_DB_VERSION = 2
/** Key of the single upload version 1 of the database held. */
export const LEGACY_UPLOAD_KEY = 'custom'

/** Source id an upload is stored under. Validates the whole file: throws what `loadGameDataFromJson` throws. */
export function uploadSourceId(json: string, filename: string): string {
  return customPlanSourceId(filename, loadGameDataFromJson(json).modSet)
}

/**
 * Version 1 kept one upload at key `custom`. Re-key it by its source id so the
 * plans already stamped with that id keep matching. Anything unreadable is left
 * where it is: nothing is lost, the entry is just no longer listed. Runs inside
 * the upgrade transaction, where an exception would abort the whole upgrade.
 */
export function migrateLegacyUpload(store: IDBObjectStore): void {
  // A request that fails would abort the upgrade, and every later open would
  // retry it and fail: keep the failure from reaching the transaction.
  const keep = (event: Event) => { event.preventDefault() }
  const req = store.get(LEGACY_UPLOAD_KEY)
  req.onerror = keep
  req.onsuccess = () => {
    try {
      const parsed = StoredUploadSchema.pick({ json: true, filename: true }).safeParse(req.result)
      if (!parsed.success) return
      const { json, filename } = parsed.data
      const id = customPlanSourceId(filename, parseModSet(json))
      const put = store.put({ json, filename, uploadedAt: new Date().toISOString() }, id)
      put.onerror = keep
      // Only a stored copy lets the old entry go.
      put.onsuccess = () => {
        try {
          store.delete(LEGACY_UPLOAD_KEY).onerror = keep
        } catch {
          // Leave the old entry alone.
        }
      }
    } catch {
      // Leave the old entry alone.
    }
  }
}

/** The upgrade waits on another tab that still holds the database open. */
export class UploadsBlockedError extends Error {
  constructor() {
    super('Close the other Factorio Planner tabs to update the stored uploads.')
    this.name = 'UploadsBlockedError'
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(UPLOAD_DB_NAME, UPLOAD_DB_VERSION)
    // Once rejected (blocked), a later success has no one waiting: close it.
    let settled = false
    req.onupgradeneeded = (event) => {
      const db = req.result
      if (!db.objectStoreNames.contains(UPLOAD_STORE_NAME)) db.createObjectStore(UPLOAD_STORE_NAME)
      const tx = req.transaction
      if (tx && event.oldVersion === 1) migrateLegacyUpload(tx.objectStore(UPLOAD_STORE_NAME))
    }
    req.onsuccess = () => {
      const db = req.result
      if (settled) { db.close(); return }
      settled = true
      db.onversionchange = () => db.close()
      resolve(db)
    }
    req.onerror = () => {
      if (settled) return
      settled = true
      reject(req.error ?? new Error('Could not open the stored uploads'))
    }
    req.onblocked = () => {
      if (settled) return
      settled = true
      reject(new UploadsBlockedError())
    }
  })
}

/** Run `work` in one transaction on a fresh connection, closed however it ends. */
async function withStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore, resolve: (value: T) => void, reject: (err: unknown) => void) => void,
  done: () => T | undefined,
): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction
    try {
      tx = db.transaction(UPLOAD_STORE_NAME, mode)
    } catch (err) {
      db.close()
      reject(err)
      return
    }
    tx.oncomplete = () => { db.close(); resolve(done() as T) }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Storage error')) }
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Storage aborted')) }
    work(tx.objectStore(UPLOAD_STORE_NAME), resolve, reject)
  })
}

/** The ids of the stored uploads, by file name. Never reads their JSON. */
export async function listUploadIds(): Promise<string[]> {
  let keys: IDBValidKey[] = []
  await withStore<void>('readonly', (store, _res, reject) => {
    const req = store.getAllKeys()
    req.onsuccess = () => { keys = req.result }
    req.onerror = () => reject(req.error)
  }, () => undefined)
  return keys
    .filter((k): k is string => typeof k === 'string' && isCustomSourceId(k))
    .sort((a, b) => (customDisplayName(a) ?? '').localeCompare(customDisplayName(b) ?? '') || (a < b ? -1 : a > b ? 1 : 0))
}

/** One stored upload; null when missing or unreadable. */
export async function loadUpload(sourceId: string): Promise<StoredUpload | null> {
  let value: unknown = null
  await withStore<void>('readonly', (store, _res, reject) => {
    const req = store.get(sourceId)
    req.onsuccess = () => { value = req.result }
    req.onerror = () => reject(req.error)
  }, () => undefined)
  const parsed = StoredUploadSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Store an upload under its source id, replacing any earlier one with that id. */
export async function saveUpload(sourceId: string, json: string, filename: string): Promise<void> {
  await withStore<void>('readwrite', (store) => {
    store.put({ json, filename, uploadedAt: new Date().toISOString() }, sourceId)
  }, () => undefined)
}

/**
 * Delete an upload when `stillUnused()` says so. It is asked once, only when the
 * upload exists, and in the same task that issues the delete, so what it reads
 * cannot change in between. Resolves with whether the upload was deleted.
 */
export function removeUpload(sourceId: string, stillUnused: () => boolean): Promise<boolean> {
  let deleted = false
  return withStore<boolean>('readwrite', (store, _res, reject) => {
    const req = store.getKey(sourceId)
    req.onsuccess = () => {
      if (req.result === undefined || !stillUnused()) return
      store.delete(sourceId)
      deleted = true
    }
    req.onerror = () => reject(req.error)
  }, () => deleted)
}

/** Read, validate and store a file the user picked; resolves with the source id it is stored under. Throws what `uploadSourceId` or `saveUpload` throws. */
export async function storeUploadedFile(file: File): Promise<string> {
  const json = await file.text()
  const id = uploadSourceId(json, file.name)
  await saveUpload(id, json, file.name)
  return id
}

/** The text shown when a picked file could not be used. */
export function describeUploadError(err: unknown): string {
  if (err instanceof GameDataLoadError) return err.message
  if (err instanceof SyntaxError) return `Invalid JSON: ${err.message}`
  return `Could not store the uploaded file: ${err instanceof Error ? err.message : String(err)}`
}

/** Why the file `fileId` cannot stand in for the upload `neededId` a plan was made with; null when it is that very file. */
export function uploadMismatchReason(neededId: string, fileId: string): string | null {
  if (neededId === fileId) return null
  const needed = customDisplayName(neededId) ?? neededId
  const got = customDisplayName(fileId) ?? fileId
  if (needed !== got) return `This plan was made with "${needed}"; the file you picked is called "${got}".`
  if (customFingerprint(neededId) !== customFingerprint(fileId)) return `"${needed}" has a different mod set than the file this plan was made with.`
  return `"${needed}" is not the file this plan was made with.`
}

export type StoreNeededUploadResult = { type: 'stored' } | { type: 'refused'; message: string }

/** Validate the picked file against the upload `neededId`, then store it under that id. */
export async function storeNeededUpload(neededId: string, file: File): Promise<StoreNeededUploadResult> {
  try {
    const json = await file.text()
    const fileId = uploadSourceId(json, file.name)
    const reason = uploadMismatchReason(neededId, fileId)
    if (reason !== null) return { type: 'refused', message: reason }
    await saveUpload(fileId, json, file.name)
    return { type: 'stored' }
  } catch (err) {
    return { type: 'refused', message: describeUploadError(err) }
  }
}
