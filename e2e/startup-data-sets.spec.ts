import { test, expect, type Page, type Route } from '@playwright/test'
import path from 'path'
import { selectDataset, expectDataset, expectPlanOpen, openAppMenu, closeAppMenu, menuTrigger, newPlan, appStarted, libraryView } from './support/appMenu'
import { renameActivePlan, planNames, switchToPlan, deleteActivePlan } from './support/planMenu'
import {
  clearUploads, seedUpload, seedLegacyUpload, storedUploads, uploadFile, nulliusJson, fixtureGameJson, withVersion, withExtraMod,
} from './support/uploads'
import { PLAN_LIST_KEY, planKey, customPlanSourceId } from '../src/store/sourceId'

const GAME_DATA_PATH = path.resolve('public/data/nullius/game-data.json')
const FILENAME = path.basename(GAME_DATA_PATH)
const SOURCE_KEY = 'factorio-planner:game-data-source'
const T0 = '2026-01-01T00:00:00.000Z'

const opening = (page: Page) => page.getByTestId('plan-opening')

/** Seed the plan list (plans without a body open empty) and reload, so the app starts on it. */
async function seedList(page: Page, plans: { id: string; name: string; dataSet: string | null; updatedAt?: string }[], lastPlanId: string | null): Promise<void> {
  await page.evaluate(({ key, list }) => localStorage.setItem(key, JSON.stringify(list)), {
    key: PLAN_LIST_KEY,
    list: { lastPlanId, plans: plans.map(p => ({ updatedAt: T0, ...p })) },
  })
  await page.reload()
}

/** Hold the bundle of a data set back until `release()`. */
async function gateBundle(page: Page, id: 'nullius' | 'kompetenz-seablock'): Promise<{ release: () => void }> {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(`**/data/${id}/game-data.json`, async (route: Route) => {
    await gate
    await route.continue()
  })
  return { release }
}

test.describe('startup and data sets', () => {
  // Each test runs in a fresh context: a first visit, with no stored choice (not even the summary's), and no uploads.
  // The page is on the app's origin for the seeds that write to its storage.
  test.use({ storageState: { cookies: [], origins: [] } })
  test.beforeEach(async ({ page }) => {
    await page.goto('./')
  })

  test('first visit lands on the empty library', async ({ page }) => {
    await appStarted(page)
    await expect(libraryView(page)).toBeVisible()
    await expect(page.getByTestId('plan-library-empty')).toBeVisible()
    await expect(libraryView(page).getByRole('button', { name: 'New plan', exact: true })).toBeVisible()
    await expect(libraryView(page).getByRole('button', { name: 'Import plan…', exact: true })).toBeVisible()
    await expect(menuTrigger(page)).toHaveAccessibleName('All plans')
    await expectDataset(page, null)
    const menu = await openAppMenu(page)
    await expect(menu.getByRole('menuitem', { name: 'Import plan…' })).toBeEnabled()
    await expect(menu.getByRole('menuitem', { name: 'Export plan' })).toBeDisabled()
    await closeAppMenu(page)
    expect(await page.evaluate((key) => localStorage.getItem(key), PLAN_LIST_KEY)).toBeNull()
  })

  test('New plan on the library makes "Plan 1" and never writes game-data-source', async ({ page }) => {
    await selectDataset(page, 'Nullius')
    await expectDataset(page, 'Nullius')
    expect(await planNames(page)).toEqual(['Plan 1'])
    expect(await page.evaluate((key) => localStorage.getItem(key), SOURCE_KEY)).toBeNull()
  })

  test('reload opens the plan the last tab had open and loads its data set', async ({ page }) => {
    await seedList(page, [{ id: 'n', name: 'Iron', dataSet: 'nullius' }], 'n')
    await expectPlanOpen(page)
    await expectDataset(page, 'Nullius')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Iron')
  })

  test('a plan stamped with the old kompetenz-seablock/ id still loads Seablock', async ({ page }) => {
    await seedList(page, [{ id: 's', name: 'Sea', dataSet: 'kompetenz-seablock/' }], 's')
    await expectPlanOpen(page)
    await expectDataset(page, 'Seablock')
    await expect(page.getByText('Error loading data')).not.toBeVisible()
  })

  test('without a last plan the most recently changed one opens', async ({ page }) => {
    await seedList(page, [
      { id: 'a', name: 'Old', dataSet: 'nullius', updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', name: 'Newer', dataSet: 'kompetenz-seablock', updatedAt: '2026-02-01T00:00:00.000Z' },
    ], null)
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Newer')
  })

  test('a stored layout of the previous version opens its last plan and leaves game-data-source alone', async ({ page }) => {
    await page.evaluate((key) => localStorage.setItem(key, 'nullius'), SOURCE_KEY)
    await seedList(page, [
      { id: 'n', name: 'Iron', dataSet: 'nullius' },
      { id: 's', name: 'Sea', dataSet: 'kompetenz-seablock' },
    ], 's')
    await expectPlanOpen(page)
    await expectDataset(page, 'Seablock')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Sea')
    expect(await page.evaluate((key) => localStorage.getItem(key), SOURCE_KEY)).toBe('nullius')
  })

  test('New plan on another game shows its loading screen, and reload reopens the last plan', async ({ page }) => {
    await selectDataset(page, 'Nullius')
    const seablock = await gateBundle(page, 'kompetenz-seablock')
    const menu = await openAppMenu(page)
    await menu.getByRole('menuitem', { name: 'New plan', exact: true }).click()
    await page.getByRole('group', { name: 'Game data sets' }).getByRole('button', { name: 'Seablock', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText(/Loading Seablock…/)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 2, loading')
    seablock.release()
    await expectPlanOpen(page)
    await expectDataset(page, 'Seablock')
    expect(await planNames(page)).toEqual(['Plan 1', 'Plan 2'])

    const nullius = await gateBundle(page, 'nullius')
    await openAppMenu(page).then(m => m.getByRole('menuitemradio', { name: 'Plan 1', exact: true }).click())
    await expect(page.getByRole('status')).toHaveText(/Loading Nullius…/)
    nullius.release()
    await expectPlanOpen(page)
    await expectDataset(page, 'Nullius')

    await page.reload()
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 1')
  })

  test('upload through the library — the plan is stored with its file under its source id', async ({ page }) => {
    await uploadFile(page, FILENAME, nulliusJson())
    await expectDataset(page, FILENAME)
    const stored = await storedUploads(page)
    expect(stored).toHaveLength(1)
    expect(stored[0].id).toMatch(/^custom:game-data\.json#[0-9a-f]{8}$/)
    expect(stored[0].filename).toBe(FILENAME)
  })

  test('reload with a plan of a stored upload — loads it from IndexedDB', async ({ page }) => {
    const json = fixtureGameJson()
    const id = customPlanSourceId(FILENAME, JSON.parse(json).modSet)
    await seedUpload(page, id, json, FILENAME)
    await seedList(page, [{ id: 'u', name: 'Upload plan', dataSet: id }], 'u')
    await expectPlanOpen(page)
    await expectDataset(page, FILENAME)
  })

  test('a version 1 entry is migrated and keeps its plan', async ({ page }) => {
    const json = fixtureGameJson()
    const id = customPlanSourceId(FILENAME, JSON.parse(json).modSet)
    await seedLegacyUpload(page, json, FILENAME)
    await page.evaluate(({ listKey, key, id }) => {
      const now = new Date().toISOString()
      localStorage.setItem(listKey, JSON.stringify({ lastPlanId: 'legacy', plans: [{ id: 'legacy', name: 'Legacy plan', dataSet: id, updatedAt: now }] }))
      localStorage.setItem(key, JSON.stringify({ blocks: [], activeBlockId: null }))
    }, { listKey: PLAN_LIST_KEY, key: planKey('legacy'), id })
    await page.reload()
    await expectPlanOpen(page)
    await expectDataset(page, FILENAME)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Legacy plan')
    const stored = await storedUploads(page)
    expect(stored.map(r => r.id)).toEqual([id])
  })

  test('switching to Nullius keeps the upload and its plan, and the plan can be opened again', async ({ page }) => {
    await uploadFile(page, 'mine.json', fixtureGameJson())
    await expectDataset(page, 'mine.json')
    await renameActivePlan(page, 'Mine plan')
    await selectDataset(page, 'Nullius')
    expect(await storedUploads(page)).toHaveLength(1)
    await switchToPlan(page, 'Mine plan')
    await expectDataset(page, 'mine.json')
  })

  test('two uploads, a plan each: after a reload both are listed and each opens its own game data', async ({ page }) => {
    const json = fixtureGameJson()
    await uploadFile(page, 'a.json', json)
    await renameActivePlan(page, 'Plan A')
    await uploadFile(page, 'b.json', json)
    await renameActivePlan(page, 'Plan B')

    await page.reload()
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan B')
    await expectDataset(page, 'b.json')
    expect(await planNames(page)).toEqual(['Plan A', 'Plan B'])

    await switchToPlan(page, 'Plan A')
    await expectDataset(page, 'a.json')
    await switchToPlan(page, 'Plan B')
    await expectDataset(page, 'b.json')
    expect(await storedUploads(page)).toHaveLength(2)
  })

  test('uploading the same name and mod set again replaces the file and adds a plan on it', async ({ page }) => {
    const json = fixtureGameJson()
    await uploadFile(page, FILENAME, json)
    await expectDataset(page, FILENAME)
    await renameActivePlan(page, 'Kept plan')
    await uploadFile(page, FILENAME, withVersion(json, '9.9.9'))
    await expect.poll(async () => (await storedUploads(page)).map(r => JSON.parse(r.json).factorioVersion)).toEqual(['9.9.9'])
    expect(await planNames(page)).toEqual(['Kept plan', 'Plan 2'])
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 2')
    await expectDataset(page, FILENAME)
  })

  test('the same name with another mod set is a second upload, told apart by a fingerprint', async ({ page }) => {
    const json = fixtureGameJson()
    await uploadFile(page, FILENAME, json)
    await uploadFile(page, FILENAME, withExtraMod(json, 'extra-mod'))
    await expect.poll(async () => (await storedUploads(page)).length).toBe(2)
    const menu = await openAppMenu(page)
    await menu.getByRole('menuitem', { name: 'New plan', exact: true }).click()
    await expect(page.getByRole('button', { name: /^game-data\.json \([0-9a-f]{8}\)$/ })).toHaveCount(2)
    await page.getByRole('button', { name: 'Cancel' }).click()
  })

  test('a plan whose upload is gone names the file, refuses other files, and opens with the right one', async ({ page }) => {
    const json = fixtureGameJson()
    await uploadFile(page, 'mine.json', json)
    await renameActivePlan(page, 'Mine plan')
    await clearUploads(page)
    await page.reload()
    await expect(opening(page)).toBeVisible()
    await expect(opening(page)).toContainText('needs the game data file "mine.json"')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Mine plan, game data file needed')

    const pick = async (name: string, content: string) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), opening(page).getByRole('button', { name: 'Upload file…' }).click()])
      await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) })
    }
    await pick('mine.json', withExtraMod(json, 'extra-mod'))
    await expect(opening(page).getByRole('alert')).toContainText('has a different mod set')
    await pick('other.json', json)
    await expect(opening(page).getByRole('alert')).toContainText('the file you picked is called "other.json"')
    expect(await storedUploads(page)).toHaveLength(0)

    await pick('mine.json', json)
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Mine plan')
    expect(await storedUploads(page)).toHaveLength(1)
  })

  test('a failed load shows Retry and the other plans; retrying works once the bundle is back', async ({ page }) => {
    await page.route('**/data/kompetenz-seablock/game-data.json', route => route.abort())
    await seedList(page, [
      { id: 'n', name: 'Iron', dataSet: 'nullius', updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 's', name: 'Sea', dataSet: 'kompetenz-seablock', updatedAt: '2026-02-01T00:00:00.000Z' },
    ], 's')
    await expect(opening(page).getByRole('alert')).toBeVisible({ timeout: 15000 })
    await expect(opening(page).getByRole('button', { name: 'Retry' })).toBeVisible()
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Sea, error loading data')

    await opening(page).getByRole('button', { name: /^Iron/ }).click()
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Iron')

    await openAppMenu(page).then(m => m.getByRole('menuitemradio', { name: 'Sea', exact: true }).click())
    await expect(opening(page).getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 15000 })
    await page.unroute('**/data/kompetenz-seablock/game-data.json')
    await opening(page).getByRole('button', { name: 'Retry' }).click()
    await expectPlanOpen(page)
    await expectDataset(page, 'Seablock')
  })

  test('a failed load offers All plans, which lands on the library with every plan listed', async ({ page }) => {
    await page.route('**/data/kompetenz-seablock/game-data.json', route => route.abort())
    await seedList(page, [
      { id: 'n', name: 'Iron', dataSet: 'nullius', updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 's', name: 'Sea', dataSet: 'kompetenz-seablock', updatedAt: '2026-02-01T00:00:00.000Z' },
    ], 's')
    await expect(opening(page).getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 15000 })
    await opening(page).getByRole('button', { name: 'All plans' }).click()
    await expect(libraryView(page)).toBeVisible()
    await expect(menuTrigger(page)).toHaveAccessibleName('All plans')
    await expect(page.getByTestId('plan-row')).toHaveCount(2)
  })

  test('deleting the last plan of a second game opens the neighbour and removes the upload', async ({ page }) => {
    await selectDataset(page, 'Nullius')
    await uploadFile(page, 'mine.json', fixtureGameJson())
    expect(await storedUploads(page)).toHaveLength(1)
    await deleteActivePlan(page)
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 1')
    await expect.poll(async () => (await storedUploads(page)).length).toBe(0)
  })

  test('a plan with no game asks which one and is stamped by the pick', async ({ page }) => {
    await seedList(page, [{ id: 'u', name: 'Old plan', dataSet: null }], null)
    await expect(opening(page).getByRole('heading', { name: 'Which game is this plan for?' })).toBeVisible()
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Old plan, choose its game')
    await opening(page).getByRole('group', { name: 'Game data sets' }).getByRole('button', { name: 'Nullius', exact: true }).click()
    await expectPlanOpen(page)
    await expectDataset(page, 'Nullius')
    const dataSets = await page.evaluate((key) => (JSON.parse(localStorage.getItem(key)!) as { plans: { dataSet: string | null }[] }).plans.map(p => p.dataSet), PLAN_LIST_KEY)
    expect(dataSets).toEqual(['nullius'])
  })

  test('newPlan helper makes a second plan for the same game', async ({ page }) => {
    await selectDataset(page, 'Nullius')
    await newPlan(page, 'Nullius')
    expect(await planNames(page)).toEqual(['Plan 1', 'Plan 2'])
  })

  test('the open helpers fail when the bundle cannot be loaded', async ({ page }) => {
    await page.route('**/data/kompetenz-seablock/game-data.json', route => route.fulfill({ status: 404, body: 'nope' }))
    await seedList(page, [{ id: 's', name: 'Sea', dataSet: 'kompetenz-seablock' }], 's')
    await expect(opening(page).getByRole('alert')).toBeVisible({ timeout: 15000 })
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Sea, error loading data')
    // The checked menu item still reads Seablock, and the old waits passed here; the positive wait must not.
    // The state is settled, so a short timeout fails the positive waits; run one after the other so each is evaluated
    // on its own, and name the step that failed so a slow poll is not mistaken for it.
    await expect(expectPlanOpen(page, { timeout: 1000 })).rejects.toThrow(/the plan opens/)
    await expect(expectDataset(page, 'Seablock', { timeout: 1000 })).rejects.toThrow(/the plan opens/)
    // The menu's own check does read Seablock; only the plan-open step above is what fails.
    const menu = await openAppMenu(page)
    await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveAccessibleDescription('Seablock')
    await closeAppMenu(page)
  })
})
