import { test as base, expect } from '@playwright/test'
import { PLAN_LIST_KEY, customPlanSourceId } from '../../src/store/sourceId'
import { UPLOAD_DB_NAME, UPLOAD_DB_VERSION, UPLOAD_STORE_NAME } from '../../src/store/uploadStore'

export interface SeededUpload { filename: string; json: string }

/**
 * `test` with a `seededUpload` option: the browser context starts with that game data file stored (as the app stores an
 * upload, in IndexedDB) and a plan "Plan 1" of it as the plan the last tab opened, so the app opens it at start.
 * It skips the upload dialog, which a test of something else need not click through; a test of the upload keeps
 * `uploadFile`. Without the option the context is as the config has it.
 *
 *     test.use({ seededUpload: { filename: 'game-data-horizon.json', json: fixtureGameJson() } })
 */
export const test = base.extend<{ seededUpload: SeededUpload | undefined }>({
  seededUpload: [undefined, { option: true }],
  storageState: async ({ storageState, seededUpload, baseURL }, provide) => {
    if (!seededUpload) {
      await provide(storageState)
      return
    }
    if (typeof storageState !== 'object' || storageState === undefined) throw new Error('seededUpload needs the config\'s storageState object')
    const { filename, json } = seededUpload
    const id = customPlanSourceId(filename, JSON.parse(json).modSet)
    const origin = new URL(baseURL!).origin
    // The plan has no stored body on purpose: a plan without a body opens empty.
    const list = {
      lastPlanId: 'seeded',
      plans: [{ id: 'seeded', name: 'Plan 1', dataSet: id, updatedAt: '2026-01-01T00:00:00.000Z' }],
    }
    const rest = storageState.origins.filter(o => o.origin !== origin)
    const mine = storageState.origins.find(o => o.origin === origin)
    // A variable, not a literal: the fixture's type predates `indexedDB`, which the context option takes.
    const seeded = {
      ...storageState,
      origins: [...rest, {
        origin,
        localStorage: [...(mine?.localStorage ?? []), { name: PLAN_LIST_KEY, value: JSON.stringify(list) }],
        indexedDB: [{
          name: UPLOAD_DB_NAME,
          version: UPLOAD_DB_VERSION,
          stores: [{
            name: UPLOAD_STORE_NAME,
            autoIncrement: false,
            indexes: [],
            records: [{ key: id, value: { json, filename, uploadedAt: '2026-01-01T00:00:00.000Z' } }],
          }],
        }],
      }],
    }
    await provide(seeded)
  },
})

export { expect }
