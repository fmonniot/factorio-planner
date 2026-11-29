import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'fs'
import { PLAN_LIST_KEY, planKey } from '../src/store/sourceId'
import { selectDataset, newPlan, expectPlanOpen, libraryView, menuTrigger, openAppMenu } from './support/appMenu'
import { openLibrary, libraryRow, planNames } from './support/planMenu'

const T0 = '2026-01-01T00:00:00.000Z'

async function cleanProfile(page: Page) {
  await page.goto('./')
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('factorio-planner:ui', JSON.stringify({ summaryCollapsed: false })) })
  await page.reload()
}

const readList = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as { lastPlanId: string | null; plans: { id: string; name: string; dataSet: string | null; updatedAt: string }[] }, PLAN_LIST_KEY)

test.describe('plan library', () => {
  test.beforeEach(async ({ page }) => {
    await cleanProfile(page)
  })

  test('rows show the name, the game and the last edit; the row opens its plan', async ({ page }) => {
    await newPlan(page, 'Nullius')
    await newPlan(page, 'Seablock')
    await openLibrary(page)
    const rows = page.getByTestId('plan-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).getByTestId('plan-row-data-set')).toHaveText('Nullius')
    await expect(rows.nth(1).getByTestId('plan-row-data-set')).toHaveText('Seablock')
    await expect(rows.nth(0).getByTestId('plan-row-edited')).toHaveText(/^Edited /)

    await libraryRow(page, 'Plan 1').getByRole('button', { name: 'Open Plan 1', exact: true }).click()
    await expectPlanOpen(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 1')
  })

  test('All plans opens the library and changes nothing that is stored', async ({ page }) => {
    await selectDataset(page, 'Nullius')
    const before = await readList(page)
    const bodyKey = planKey(before.plans[0].id)
    const body = await page.evaluate((key) => localStorage.getItem(key), bodyKey)
    await openLibrary(page)
    await expect(menuTrigger(page)).toHaveAccessibleName('All plans')
    await expect(page.getByTestId('block-tab')).toHaveCount(0)
    const menu = await openAppMenu(page)
    await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    // `openLibrary` saves synchronously; only the 150 ms solver debounce could write later, so 500 ms covers it.
    await page.waitForTimeout(500)
    const after = await readList(page)
    expect(after.plans[0].updatedAt).toBe(before.plans[0].updatedAt)
    expect(after.lastPlanId).toBe(before.lastPlanId)
    expect(await page.evaluate((key) => localStorage.getItem(key), bodyKey)).toBe(body)

    // A reload reopens the last plan.
    await page.reload()
    await expectPlanOpen(page)
  })

  test('plans of both games can be made from the library and switched between from the menu', async ({ page }) => {
    await newPlan(page, 'Seablock')
    await openLibrary(page)
    await newPlan(page, 'Nullius')
    await openLibrary(page)
    await expect(page.getByTestId('plan-row-data-set')).toHaveText(['Seablock', 'Nullius'])
    await selectDataset(page, 'Seablock')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 1')
    await selectDataset(page, 'Nullius')
    await expect(menuTrigger(page)).toHaveAccessibleName('Plan: Plan 2')
  })

  test.describe('actions on a plan whose game is not loaded', () => {
    test.beforeEach(async ({ page }) => {
      await page.evaluate(({ listKey, list }) => localStorage.setItem(listKey, JSON.stringify(list)), {
        listKey: PLAN_LIST_KEY,
        list: {
          lastPlanId: 'n',
          plans: [
            { id: 'n', name: 'Iron', dataSet: 'nullius', updatedAt: T0 },
            { id: 's', name: 'Sea', dataSet: 'kompetenz-seablock', updatedAt: T0 },
          ],
        },
      })
      await page.reload()
      await expectPlanOpen(page)
      await openLibrary(page)
    })

    test('rename shows the new name in the row and in the menu', async ({ page }) => {
      await libraryRow(page, 'Sea').getByRole('button', { name: 'Rename Sea', exact: true }).click()
      await page.getByRole('textbox', { name: 'Plan name' }).fill('Sea renamed')
      await page.getByRole('button', { name: 'Rename', exact: true }).click()
      await expect(libraryRow(page, 'Sea renamed')).toBeVisible()
      expect(await planNames(page)).toEqual(['Iron', 'Sea renamed'])
      await expect(libraryView(page)).toBeVisible()
    })

    test('duplicate puts the copy after it and stays in the library', async ({ page }) => {
      await libraryRow(page, 'Sea').getByRole('button', { name: 'Duplicate Sea', exact: true }).click()
      await expect(libraryRow(page, 'Sea (copy)')).toBeVisible()
      await expect(libraryView(page)).toBeVisible()
      expect(await planNames(page)).toEqual(['Iron', 'Sea', 'Sea (copy)'])
    })

    test('export is stamped for its game', async ({ page }) => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        libraryRow(page, 'Sea').getByRole('button', { name: 'Export Sea', exact: true }).click(),
      ])
      const parsed = JSON.parse(readFileSync((await download.path())!, 'utf8'))
      expect(parsed.dataSet.id).toBe('kompetenz-seablock')
      expect(parsed.dataSet.name).toBe('Seablock')
    })

    test('delete asks first, then removes the plan', async ({ page }) => {
      await libraryRow(page, 'Sea').getByRole('button', { name: 'Delete Sea', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Delete plan "Sea"?' })).toBeVisible()
      await page.getByRole('button', { name: 'Delete plan', exact: true }).click()
      await expect(page.getByTestId('plan-row')).toHaveCount(1)
      await expect(libraryRow(page, 'Iron')).toBeVisible()
    })
  })

  test('deleting every plan leaves the empty library, also after a reload', async ({ page }) => {
    await newPlan(page, 'Nullius')
    await openLibrary(page)
    await libraryRow(page, 'Plan 1').getByRole('button', { name: 'Delete Plan 1', exact: true }).click()
    await page.getByRole('button', { name: 'Delete plan', exact: true }).click()
    await expect(page.getByTestId('plan-library-empty')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('plan-library-empty')).toBeVisible()
  })
})
