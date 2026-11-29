import { expect, type Download, type FileChooser, type Locator, type Page } from '@playwright/test'

/** The workspace button: named after the shown plan, or "All plans" in the plan library. */
// Scoped to the top bar: the opening screens have an All plans button of their own.
export const menuTrigger = (page: Page) => page.getByTestId('top-bar').getByRole('button', { name: /^(Plan: |All plans)/ })
/** The plan library, shown while no plan is open. */
export const libraryView = (page: Page) => page.getByTestId('plan-library')
export const appMenu = (page: Page) => page.getByRole('menu', { name: 'Plan and game data' })

/** Open the workspace menu (no-op when already open) and return it. */
export async function openAppMenu(page: Page): Promise<Locator> {
  if ((await menuTrigger(page).getAttribute('aria-expanded')) !== 'true') await menuTrigger(page).click()
  await expect(appMenu(page)).toBeVisible()
  return appMenu(page)
}

export async function closeAppMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(appMenu(page)).toBeHidden()
}

/** Wait until the start has settled on the plan library or on a plan (it may still be loading its data set). */
export async function appStarted(page: Page): Promise<void> {
  await expect(libraryView(page).or(page.getByRole('button', { name: /^Plan: / }))).toBeVisible({ timeout: 15000 })
}

/** The trigger's label suffixes of a plan that has not opened (see `WorkspaceMenu`). */
const NOT_OPEN_SUFFIX = /, (loading|error loading data|game data file needed|choose its game)(\. .*)?$/

/**
 * Wait for the positive signal that a plan is open: the workspace trigger reads `Plan: <name>` without a loading,
 * error, file-needed or choose-its-game suffix, and the opening screen is gone. Waiting for something to disappear
 * is not enough: it also passes before the plan has begun to open, and on a failed open.
 */
export async function expectPlanOpen(page: Page, opts: { timeout?: number } = {}): Promise<void> {
  const timeout = opts.timeout ?? 30000
  await expect.poll(async () => {
    const trigger = page.getByRole('button', { name: /^Plan: / })
    if (await trigger.count() === 0) return 'no plan trigger'
    const label = (await trigger.first().getAttribute('aria-label')) ?? ''
    return NOT_OPEN_SUFFIX.test(label) ? label : 'open'
  }, { message: 'the plan opens', timeout }).toBe('open')
  await expect(page.getByTestId('plan-opening')).toBeHidden({ timeout })
}

const expectOpened = (page: Page) => expectPlanOpen(page)

/**
 * Work on a plan of a bundled data set and wait for it to load: opens the first plan of that game from the menu,
 * and makes a new one when there is none (the menu lists no plan in an empty library).
 */
export async function selectDataset(page: Page, label: 'Nullius' | 'Seablock'): Promise<void> {
  await appStarted(page)
  const menu = await openAppMenu(page)
  const item = menu.getByRole('menuitemradio').filter({ has: page.locator('[data-testid="plan-data-set"]', { hasText: new RegExp(`^${label}$`) }) }).first()
  if (await item.count() > 0) {
    await item.click()
    await expect(menu).toBeHidden()
  } else {
    await closeAppMenu(page)
    await newPlan(page, label)
  }
  await expectOpened(page)
}

/** Open the New plan dialog: from the library's button when it is shown, else from the menu's tile. */
export async function openNewPlanDialog(page: Page): Promise<void> {
  if (await libraryView(page).isVisible()) {
    await libraryView(page).getByRole('button', { name: 'New plan', exact: true }).click()
  } else {
    const menu = await openAppMenu(page)
    await menu.getByRole('menuitem', { name: 'New plan', exact: true }).click()
  }
  await page.getByRole('heading', { name: 'New plan' }).waitFor()
}

/** Make a new plan for a game (a bundled data set's label, or a stored upload's file name) through the New plan dialog, and wait for it to open. */
export async function newPlan(page: Page, label: string): Promise<void> {
  await openNewPlanDialog(page)
  await page.getByRole('group', { name: 'Game data sets' }).getByRole('button', { name: label, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'New plan' })).toBeHidden({ timeout: 15000 })
  await expectOpened(page)
}

/**
 * Assert the data set of the open plan (null: no plan is open) through the menu: the checked plan's data set badge reads
 * `name`. Leaves the menu closed.
 */
export async function expectDataset(page: Page, name: string | null, opts?: { timeout?: number }): Promise<void> {
  if (name) await expectPlanOpen(page, opts)
  const menu = await openAppMenu(page)
  if (name) {
    await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveAccessibleDescription(name, opts)
  } else {
    await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveCount(0)
  }
  await closeAppMenu(page)
}

export async function exportPlan(page: Page): Promise<Download> {
  const menu = await openAppMenu(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    menu.getByRole('menuitem', { name: 'Export plan' }).click(),
  ])
  return download
}

export async function pickPlanFile(page: Page, files: Parameters<FileChooser['setFiles']>[0]): Promise<void> {
  const menu = await openAppMenu(page)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.getByRole('menuitem', { name: 'Import plan…' }).click(),
  ])
  await chooser.setFiles(files)
}
