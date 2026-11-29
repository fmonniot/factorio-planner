import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import fs from 'fs'
import { PLAN_LIST_KEY } from '../src/store/sourceId'
import { selectDataset, openAppMenu, closeAppMenu, libraryView } from './support/appMenu'
import { pane } from './support/summary'
import {
  planTrigger, planNames, expectPlanNames, switchToPlan, renameActivePlan, runPlanAction, newPlan, deleteActivePlan,
} from './support/planMenu'

/** Add a goal of `amount` for the first item in the picker. */
async function addGoal(page: Page, amount: string) {
  const overlay = page.locator('.fixed.inset-0')
  await page.getByRole('button', { name: 'Add product', exact: true }).click()
  await overlay.getByLabel('Amount').fill(amount)
  await overlay.locator('[data-testid="item-slot"]:not([aria-disabled])').first().click()
  await expect(overlay).not.toBeVisible()
}

const expectPlan = (page: Page, name: string) => expect(planTrigger(page)).toHaveAccessibleName(`Plan: ${name}`)

test.describe('multiple plans', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('./')
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('factorio-planner:ui', JSON.stringify({ summaryCollapsed: false })) }) // a clean profile that has expanded the summary
    await page.reload()
    await selectDataset(page, 'Nullius')
    await expectPlan(page, 'Plan 1')
  })

  test('creating a plan starts empty and switching back restores the first', async ({ page }) => {
    await addGoal(page, '250')
    await expect(page.locator('main')).toContainText('250')

    await newPlan(page, 'Nullius')
    await expectPlan(page, 'Plan 2')
    await expect(page.locator('main')).not.toContainText('250')

    await switchToPlan(page, 'Plan 1')
    await expect(page.locator('main')).toContainText('250')
  })

  test('a renamed plan keeps its name across a reload', async ({ page }) => {
    await renameActivePlan(page, 'Late game')
    await page.reload()
    await expectPlan(page, 'Late game')
  })

  test('a duplicate is independent of the original', async ({ page }) => {
    // Goal amounts are not rendered in the table; the Products slot count tells the plans apart.
    const goalSlots = pane(page, 'Products').getByTestId('summary-slot')

    await addGoal(page, '250')
    await runPlanAction(page, 'Duplicate plan')
    await expectPlan(page, 'Plan 1 (copy)')
    await expect(goalSlots).toHaveCount(1)

    await addGoal(page, '375')
    await expect(goalSlots).toHaveCount(2)

    await switchToPlan(page, 'Plan 1')
    await expect(goalSlots).toHaveCount(1)
  })

  test('deleting a plan activates another; deleting the last plan opens the library', async ({ page }) => {
    await addGoal(page, '250')
    await newPlan(page, 'Nullius')
    await deleteActivePlan(page)
    await expectPlan(page, 'Plan 1')
    await expect(page.locator('main')).toContainText('250')
    expect(await planNames(page)).toEqual(['Plan 1'])

    await deleteActivePlan(page)
    await expect(libraryView(page)).toBeVisible()
    await expect(page.getByTestId('plan-library-empty')).toBeVisible()
    await expect(planTrigger(page)).toHaveAccessibleName('All plans')
    await expect(page.getByTestId('block-tab')).toHaveCount(0)
    expect(await planNames(page)).toEqual([])

    await page.reload()
    await expect(libraryView(page)).toBeVisible()
    const list = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as { plans: unknown[] }, PLAN_LIST_KEY)
    expect(list.plans).toEqual([])
  })

  test('plans of every game share one list, each with its game beside it', async ({ page }) => {
    await renameActivePlan(page, 'Nullius run')
    await newPlan(page, 'Nullius')
    await expectPlan(page, 'Plan 2')

    await selectDataset(page, 'Seablock')
    await expectPlan(page, 'Plan 3')
    expect(await planNames(page)).toEqual(['Nullius run', 'Plan 2', 'Plan 3'])
    const menu = await openAppMenu(page)
    await expect(menu.getByTestId('plan-data-set')).toHaveText(['Nullius', 'Nullius', 'Seablock'])
    await closeAppMenu(page)

    await selectDataset(page, 'Nullius')
    await expectPlan(page, 'Nullius run')
  })
})

test('a stored layout from the previous version migrates', async ({ page }) => {
  const read = (name: string) => fs.readFileSync(path.resolve('e2e/fixtures', name), 'utf8')
  const gears = read('block-connection.json')
  const seablock = read('block-tabs-seablock.json')
  await page.goto('./')
  await page.evaluate(({ gears, seablock }) => {
    localStorage.clear()
    localStorage.setItem('factorio-planner:ui', JSON.stringify({ summaryCollapsed: false }))
    localStorage.setItem('factorio-planner:game-data-source', 'nullius')
    localStorage.setItem('factorio-planner:plan-index:nullius', JSON.stringify({ activePlanId: 'b', plans: [{ id: 'a', name: 'Iron' }, { id: 'b', name: 'Gears' }] }))
    localStorage.setItem('factorio-planner:plan:nullius/a', gears)
    localStorage.setItem('factorio-planner:plan:nullius/b', gears)
    localStorage.setItem('factorio-planner:app-state:kompetenz-seablock', seablock)
  }, { gears, seablock })
  await page.reload()

  await expectPlan(page, 'Gears')
  await expect(page.locator('[data-testid="block-tab"] button[aria-label="Gears"]')).toBeVisible()
  expect(await planNames(page)).toEqual(['Iron', 'Gears', 'Plan 1'])
  const keys = await page.evaluate(() => Object.keys(localStorage))
  expect(keys.filter(k => k.startsWith('factorio-planner:plan-index:') || k.startsWith('factorio-planner:app-state'))).toEqual([])
  expect(keys.filter(k => k.startsWith('factorio-planner:plan:nullius/'))).toEqual([])
  const readList = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as { lastPlanId: string | null; plans: { name: string; dataSet: string | null }[] }, PLAN_LIST_KEY)
  const list = await readList()
  expect(list.plans.map(p => [p.name, p.dataSet])).toEqual([['Iron', 'nullius'], ['Gears', 'nullius'], ['Plan 1', 'kompetenz-seablock']])
  expect(list.lastPlanId).toBe('b')

  // The migration reads the old game data choice, but nothing writes it any more.
  expect(await page.evaluate(() => localStorage.getItem('factorio-planner:game-data-source'))).toBe('nullius')
  await selectDataset(page, 'Seablock')
  await expectPlan(page, 'Plan 1')
  await page.reload()
  expect((await readList()).plans).toHaveLength(3)
})

test.describe('two tabs', () => {
  test('plan list changes reach the other tab and active plans stay per tab', async ({ page, context }) => {
    await page.goto('./')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await selectDataset(page, 'Nullius')
    await expectPlan(page, 'Plan 1')
    const other = await context.newPage()
    await other.goto('./')
    await expectPlan(other, 'Plan 1')

    await newPlan(page, 'Nullius')
    await expectPlan(page, 'Plan 2')
    await expectPlanNames(other, ['Plan 1', 'Plan 2'])
    await expectPlan(other, 'Plan 1')

    await renameActivePlan(other, 'Mine')
    await page.reload()
    await expectPlanNames(page, ['Mine', 'Plan 2'])

    await deleteActivePlan(page)
    await expectPlan(page, 'Mine')
    await expectPlanNames(other, ['Mine'])
    await expectPlan(other, 'Mine')
    await newPlan(other, 'Nullius')
    await expectPlan(other, 'Plan 2')
    await expectPlanNames(page, ['Mine', 'Plan 2'])

    await switchToPlan(page, 'Plan 2')
    await deleteActivePlan(page)
    await expectPlan(page, 'Mine')
    await expectPlan(other, 'Mine')
  })

  test('the last plan deleted in one tab sends the other to the library, and a plan made there is listed without opening', async ({ page, context }) => {
    await page.goto('./')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await selectDataset(page, 'Nullius')
    await expectPlan(page, 'Plan 1')
    const other = await context.newPage()
    await other.goto('./')
    await expectPlan(other, 'Plan 1')

    await deleteActivePlan(other)
    await expect(libraryView(other)).toBeVisible()
    await expect(libraryView(page)).toBeVisible()
    await expect(planTrigger(page)).toHaveAccessibleName('All plans')

    await newPlan(other, 'Nullius')
    await expectPlan(other, 'Plan 1')
    await expect(libraryView(page)).toBeVisible()
    await expect(page.getByTestId('plan-row')).toHaveCount(1)
    await expect(libraryView(page).getByRole('button', { name: 'Open Plan 1' })).toBeVisible()
  })
})
