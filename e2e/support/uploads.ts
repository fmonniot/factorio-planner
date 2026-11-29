import { readFileSync } from 'fs'
import path from 'path'
import { expect, type FileChooser, type Page } from '@playwright/test'
import { openNewPlanDialog, appStarted, expectPlanOpen } from './appMenu'

const DB_NAME = 'factorio-planner'
const STORE = 'game-data'

const NULLIUS_PATH = path.resolve('public/data/nullius/game-data.json')

/** The bundled Nullius game data, as an uploadable file's text. */
export const nulliusJson = (): string => readFileSync(NULLIUS_PATH, 'utf-8')

export const FIXTURE_GAME_DATA_PATH = path.resolve('e2e/fixtures/game-data-horizon.json')

/** A small game data file (one mod set, a handful of recipes), as an uploadable file's text: for tests whose subject is not the data. */
export const fixtureGameJson = (): string => readFileSync(FIXTURE_GAME_DATA_PATH, 'utf-8')

/** The same file with another Factorio version (same name and mod set: re-uploading replaces). */
export function withVersion(json: string, factorioVersion: string): string {
  return JSON.stringify({ ...JSON.parse(json), factorioVersion })
}

/** The same file with an extra mod (another mod set: a different upload). */
export function withExtraMod(json: string, mod: string): string {
  const data = JSON.parse(json) as { modSet: Record<string, string> }
  return JSON.stringify({ ...data, modSet: { ...data.modSet, [mod]: '1.0.0' } })
}

/**
 * Upload a game data file as a plan's game through the New plan dialog (from the library or the menu). A plan of the
 * file is created and opened; resolves once it is. `files` is anything a file chooser takes: a path or a payload.
 */
export async function uploadGameData(page: Page, files: Parameters<FileChooser['setFiles']>[0]): Promise<void> {
  await appStarted(page)
  await openNewPlanDialog(page)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Upload game data…' }).click(),
  ])
  await chooser.setFiles(files)
  // The dialog closes once the new plan's open has ended, so the plan open before it cannot satisfy the wait below.
  await expect(page.getByRole('heading', { name: 'New plan' })).toBeHidden({ timeout: 30000 })
  await expectPlanOpen(page)
}

/** `uploadGameData` for a file given by name and text. */
export async function uploadFile(page: Page, name: string, json: string): Promise<void> {
  await uploadGameData(page, { name, mimeType: 'application/json', buffer: Buffer.from(json) })
}

/** Delete the uploads database. The page must not have it open (a reload follows). */
export async function clearUploads(page: Page): Promise<void> {
  await page.evaluate((name) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    req.onblocked = () => resolve()
  }), DB_NAME)
}

/** Put an upload in a version 2 database, as the app stores it. */
export async function seedUpload(page: Page, id: string, json: string, filename: string): Promise<void> {
  await page.evaluate(({ name, store, id, json, filename }) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, 2)
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store) }
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(store, 'readwrite')
      tx.objectStore(store).put({ json, filename, uploadedAt: new Date().toISOString() }, id)
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  }), { name: DB_NAME, store: STORE, id, json, filename })
}

/** Leave a version 1 database with the single `custom` entry the app used to write. */
export async function seedLegacyUpload(page: Page, json: string, filename: string): Promise<void> {
  await clearUploads(page)
  await page.evaluate(({ name, store, json, filename }) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(store)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(store, 'readwrite')
      tx.objectStore(store).put({ json, filename }, 'custom')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  }), { name: DB_NAME, store: STORE, json, filename })
}

export interface StoredUploadRecord { id: string; filename: string; json: string }

/** Every record of the uploads database by its raw key; empty when there is none. */
export async function storedUploads(page: Page): Promise<StoredUploadRecord[]> {
  return page.evaluate(({ name, store }) => new Promise<StoredUploadRecord[]>((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onsuccess = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(store)) { db.close(); resolve([]); return }
      const tx = db.transaction(store, 'readonly')
      const out: StoredUploadRecord[] = []
      const cursor = tx.objectStore(store).openCursor()
      cursor.onsuccess = () => {
        const c = cursor.result
        if (c) { out.push({ id: String(c.key), filename: c.value.filename, json: c.value.json }); c.continue() }
      }
      tx.oncomplete = () => { db.close(); resolve(out) }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  }), { name: DB_NAME, store: STORE })
}
