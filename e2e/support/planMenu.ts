import { expect, type Locator, type Page } from '@playwright/test'
import { menuTrigger, appMenu, openAppMenu, libraryView } from './appMenu'

export { newPlan } from './appMenu'

export const planTrigger = (page: Page): Locator => menuTrigger(page)
export const planMenu = (page: Page): Locator => appMenu(page)

/** Open the workspace menu (no-op when already open) and return it. */
export const openPlanMenu = openAppMenu

/** Names of all plans, of every data set, in menu order (none in an empty library); leaves the menu closed. */
export async function planNames(page: Page): Promise<string[]> {
  const menu = await openPlanMenu(page)
  // An empty library has no Plans group.
  const names = await menu.getByRole('group', { name: 'Plans' }).getByRole('menuitemradio').evaluateAll(els => els.map(el => el.getAttribute('aria-label') ?? ''))
  await page.keyboard.press('Escape')
  await expect(planMenu(page)).toBeHidden()
  return names
}

/** Assert, with the menu open, that the Plans group is absent (an empty library); leaves the menu closed. */
export async function expectNoPlans(page: Page): Promise<void> {
  const menu = await openPlanMenu(page)
  await expect(menu.getByRole('menuitem', { name: 'Import plan…' })).toBeVisible()
  await expect(menu.getByRole('group', { name: 'Plans' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(planMenu(page)).toBeHidden()
}

/** Wait until the plan names match (for changes made by another tab). */
export const expectPlanNames = (page: Page, names: string[]) => expect.poll(() => planNames(page)).toEqual(names)

export async function switchToPlan(page: Page, name: string): Promise<void> {
  const menu = await openPlanMenu(page)
  await menu.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(planTrigger(page)).toHaveAccessibleName(`Plan: ${name}`)
}

export async function renameActivePlan(page: Page, name: string): Promise<void> {
  const menu = await openPlanMenu(page)
  await menu.getByRole('menuitem', { name: 'Rename plan' }).click()
  await page.getByRole('textbox', { name: 'Plan name' }).fill(name)
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(planTrigger(page)).toHaveAccessibleName(`Plan: ${name}`)
}

/** Run the plan-menu item that needs no dialog (Duplicate plan); New plan asks which game, see `newPlan`. */
export async function runPlanAction(page: Page, item: 'Duplicate plan'): Promise<void> {
  const menu = await openPlanMenu(page)
  await menu.getByRole('menuitem', { name: item, exact: true }).click()
}

/** Delete the active plan through the confirmation dialog. */
export async function deleteActivePlan(page: Page): Promise<void> {
  const menu = await openPlanMenu(page)
  await menu.getByRole('menuitem', { name: 'Delete plan' }).click()
  await page.getByRole('button', { name: 'Delete plan' }).click()
}

/** Go to the plan library through the menu's All plans item. */
export async function openLibrary(page: Page): Promise<void> {
  const menu = await openPlanMenu(page)
  await menu.getByRole('menuitem', { name: 'All plans' }).click()
  await expect(libraryView(page)).toBeVisible()
}

/** A row of the plan library, by plan name. */
export const libraryRow = (page: Page, name: string): Locator =>
  page.getByTestId('plan-row').filter({ has: page.getByRole('button', { name: `Open ${name}`, exact: true }) })
