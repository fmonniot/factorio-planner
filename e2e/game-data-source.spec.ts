import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { selectDataset, expectDataset, openAppMenu, closeAppMenu, appMenu, menuTrigger } from './support/appMenu'
import { renameActivePlan, planNames } from './support/planMenu'
import {
  clearUploads, seedUpload, seedLegacyUpload, storedUploads, uploadFile, nulliusJson, withVersion, withExtraMod,
} from './support/uploads'
import { PLAN_LIST_KEY, planKey, customPlanSourceId } from '../src/store/sourceId'

const GAME_DATA_PATH = path.resolve('public/data/nullius/game-data.json')
const STORAGE_KEY = 'factorio-planner:game-data-source'
const FILENAME = path.basename(GAME_DATA_PATH)

const mainHint = (page: Page, text: string) =>
  page.getByText(text)

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe('game data source selector', () => {
  // Each test starts with a clean slate.
  test.beforeEach(async ({ page }) => {
    await page.goto('./')
    await page.evaluate(() => localStorage.clear())
    await clearUploads(page)
    await page.reload()
  })

  test('first visit — shows placeholder, nothing loaded', async ({ page }) => {
    await expectDataset(page, null)
    await expect(mainHint(page, 'Load game data to begin')).toBeVisible()
  })

  test('select Nullius — fetches data, persists to localStorage', async ({ page }) => {
    // Waits for loading to finish (hint disappears).
    await selectDataset(page, 'Nullius')
    await expectDataset(page, 'Nullius')
    const stored = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
    expect(stored).toBe('nullius')
  })

  test('reload with persisted server selection — auto-loads Nullius', async ({ page }) => {
    // Seed localStorage before navigating.
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [STORAGE_KEY, 'nullius'] as [string, string],
    )
    await page.reload()
    await expect(mainHint(page, 'Load game data to begin')).not.toBeVisible({ timeout: 10000 })
    await expectDataset(page, 'Nullius')
  })

  test('legacy stored kompetenz-seablock/ still loads Seablock', async ({ page }) => {
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [STORAGE_KEY, 'kompetenz-seablock/'] as [string, string],
    )
    await page.reload()
    await expect(mainHint(page, 'Load game data to begin')).not.toBeVisible({ timeout: 10000 })
    await expectDataset(page, 'Seablock')
    await expect(page.getByText('Error loading data')).not.toBeVisible()
    const stored = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
    expect(stored).toBe('kompetenz-seablock')
  })

  test('upload custom file — the menu shows its name, it is saved to IndexedDB under its source id', async ({ page }) => {
    await page.locator('input[type="file"]').setInputFiles(GAME_DATA_PATH)
    await expect(mainHint(page, 'Load game data to begin')).not.toBeVisible({ timeout: 10000 })
    await expectDataset(page, FILENAME)
    const stored = await storedUploads(page)
    expect(stored).toHaveLength(1)
    expect(stored[0].id).toMatch(/^custom:game-data\.json#[0-9a-f]{8}$/)
    expect(stored[0].filename).toBe(FILENAME)
  })

  test('reload with a stored upload — auto-loads it, the menu checks it', async ({ page }) => {
    const json = nulliusJson()
    await seedUpload(page, customPlanSourceId(FILENAME, JSON.parse(json).modSet), json, FILENAME)
    await page.reload()
    await expect(mainHint(page, 'Load game data to begin')).not.toBeVisible({ timeout: 10000 })
    await expectDataset(page, FILENAME)
  })

  test('a version 1 entry is migrated and keeps its plan', async ({ page }) => {
    const json = nulliusJson()
    const id = customPlanSourceId(FILENAME, JSON.parse(json).modSet)
    await seedLegacyUpload(page, json, FILENAME)
    await page.evaluate(({ listKey, key, id }) => {
      const now = new Date().toISOString()
      localStorage.setItem(listKey, JSON.stringify({ lastPlanId: 'legacy', plans: [{ id: 'legacy', name: 'Legacy plan', dataSet: id, updatedAt: now }] }))
      localStorage.setItem(key, JSON.stringify({ blocks: [], activeBlockId: null }))
    }, { listKey: PLAN_LIST_KEY, key: planKey('legacy'), id })
    await page.reload()
    await expect(mainHint(page, 'Load game data to begin')).not.toBeVisible({ timeout: 10000 })
    await expectDataset(page, FILENAME)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Legacy plan')
    const stored = await storedUploads(page)
    expect(stored.map(r => r.id)).toEqual([id])
  })

  test('switching to Nullius keeps the upload and its plan, and it can be picked again', async ({ page }) => {
    await uploadFile(page, 'mine.json', nulliusJson())
    await expectDataset(page, 'mine.json')
    await renameActivePlan(page, 'Mine plan')
    await selectDataset(page, 'Nullius')
    expect(await storedUploads(page)).toHaveLength(1)
    expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe('nullius')
    const dataSets = await page.evaluate((key) => {
      const list = JSON.parse(localStorage.getItem(key) ?? '{"plans":[]}') as { plans: { dataSet: string | null }[] }
      return list.plans.map(p => p.dataSet)
    }, PLAN_LIST_KEY)
    expect(dataSets.filter(d => d?.startsWith('custom:'))).toHaveLength(1)
    const menu = await openAppMenu(page)
    const item = menu.getByRole('menuitemradio', { name: 'mine.json', exact: true })
    await expect(item).toHaveAttribute('aria-checked', 'false')
    await item.click()
    await expectDataset(page, 'mine.json')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Mine plan')
  })

  test('two uploads keep one plan each and are listed side by side', async ({ page }) => {
    const json = nulliusJson()
    await uploadFile(page, 'a.json', json)
    await expectDataset(page, 'a.json')
    await renameActivePlan(page, 'Plan A')
    await uploadFile(page, 'b.json', json)
    await expectDataset(page, 'b.json')
    await renameActivePlan(page, 'Plan B')

    await page.reload()
    await expect(mainHint(page, 'Load game data to begin')).not.toBeVisible({ timeout: 10000 })
    await expectDataset(page, 'b.json')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan B')
    const menu = await openAppMenu(page)
    const radios = await menu.getByRole('group', { name: 'Game data' }).getByRole('menuitemradio').evaluateAll(els => els.map(e => e.getAttribute('aria-label')))
    expect(radios).toEqual(['Nullius', 'Seablock', 'a.json', 'b.json'])

    await menu.getByRole('menuitemradio', { name: 'a.json', exact: true }).click()
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan A')
    await expectDataset(page, 'a.json')
    expect(await planNames(page)).toEqual(['Plan A'])
    await (await openAppMenu(page)).getByRole('menuitemradio', { name: 'b.json', exact: true }).click()
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan B')
    expect(await storedUploads(page)).toHaveLength(2)
  })

  test('uploading the same name and mod set replaces the content for its plans', async ({ page }) => {
    const json = nulliusJson()
    await uploadFile(page, FILENAME, json)
    await expectDataset(page, FILENAME)
    await renameActivePlan(page, 'Kept plan')
    await uploadFile(page, FILENAME, withVersion(json, '9.9.9'))
    await expect.poll(async () => (await storedUploads(page)).map(r => JSON.parse(r.json).factorioVersion)).toEqual(['9.9.9'])
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Kept plan')
    expect(await planNames(page)).toEqual(['Kept plan'])
    const menu = await openAppMenu(page)
    await expect(menu.getByText(/^Factorio 9\.9\.9/)).toBeVisible()
    await closeAppMenu(page)
  })

  test('the same name with another mod set is a second upload, told apart by a fingerprint', async ({ page }) => {
    const json = nulliusJson()
    await uploadFile(page, FILENAME, json)
    await expectDataset(page, FILENAME)
    await uploadFile(page, FILENAME, withExtraMod(json, 'extra-mod'))
    await expect.poll(async () => (await storedUploads(page)).length).toBe(2)
    const menu = await openAppMenu(page)
    await expect(menu.getByRole('menuitemradio', { name: /^game-data\.json \([0-9a-f]{8}\)$/ })).toHaveCount(2)
    await expect(appMenu(page)).toBeVisible()
  })
})
