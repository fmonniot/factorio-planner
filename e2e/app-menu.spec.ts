import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { loadPlanFixture } from './support/loadPlan'
import { appMenu, expectDataset, libraryView, menuTrigger, openAppMenu } from './support/appMenu'
import { detail, selectSlot } from './support/summary'

const FIXTURE = path.resolve('e2e/fixtures/block-connection.json')

async function setup(page: Page) {
  await loadPlanFixture(page, FIXTURE)
  await expect(page.locator('[data-testid="block-tab"] button[aria-label="Gears"]')).toBeVisible()
}

test.describe('workspace menu', () => {
  test('folds export, import and the data set selector into one button', async ({ page }) => {
    await setup(page)
    await expect(menuTrigger(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export plan' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Import plan' })).toHaveCount(0)
    await expect(page.getByRole('combobox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Factory overview' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0)
  })

  test('the trigger shows the plan name and the data set label', async ({ page }) => {
    await setup(page)
    await expect(menuTrigger(page)).toHaveText(/Nullius/)
    await expect(menuTrigger(page)).toHaveAccessibleName(/^Plan: /)
  })

  test('lists the plans with their game, then the actions, with the open plan checked', async ({ page }) => {
    await setup(page)
    const menu = await openAppMenu(page)
    const items = menu.locator('[role^="menuitem"]')
    await expect(items).toHaveText([
      /^✓?Plan 1Nullius$/, /^All plans$/, 'New', 'Rename', 'Duplicate', 'Delete', /In-game viewer/, /Default machines/, 'Export plan', 'Import plan…',
    ])
    const plan = menu.getByRole('menuitemradio', { name: 'Plan 1' })
    await expect(plan).toHaveAttribute('aria-checked', 'true')
    await expect(plan).toHaveAccessibleDescription('Nullius')
  })

  test('keyboard: Enter opens, arrows move, Escape closes and refocuses the button', async ({ page }) => {
    await setup(page)
    await menuTrigger(page).focus()
    await page.keyboard.press('Enter')
    const menu = appMenu(page)
    await expect(menu).toBeVisible()
    // Focus lands on the checked radio, the active plan.
    const plan = menu.getByRole('group', { name: 'Plans' }).getByRole('menuitemradio', { checked: true })
    await expect(plan).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: 'All plans' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: 'New plan' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(menuTrigger(page)).toBeFocused()
  })

  test('keyboard: ArrowRight opens the default machines flyout, Escape steps back out', async ({ page }) => {
    await setup(page)
    await menuTrigger(page).focus()
    await page.keyboard.press('Enter')
    const menu = appMenu(page)
    const defaults = menu.getByRole('menuitem', { name: 'Default machines' })
    await defaults.focus()
    await page.keyboard.press('ArrowRight')
    const flyout = page.getByRole('menu', { name: 'Default machines' })
    await expect(flyout).toBeVisible()
    await expect(flyout.getByRole('menuitemradio', { checked: true }).first()).toBeFocused()
    // Grid navigation: Down moves to another category row, Right stays within a row.
    const groups = flyout.getByRole('group')
    const firstGroup = groups.first()
    await page.keyboard.press('ArrowDown')
    await expect(groups.nth(1).locator(':focus')).toHaveCount(1)
    await page.keyboard.press('ArrowUp')
    await expect(firstGroup.getByRole('menuitemradio', { checked: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(flyout).toBeHidden()
    await expect(menu).toBeVisible()
    await expect(defaults).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(menuTrigger(page)).toBeFocused()
  })

  test('the table toolbar rate segment switches the slot rates and persists', async ({ page }) => {
    await setup(page)
    const perSecond = page.getByTestId('table-toolbar').getByRole('group', { name: 'Rate unit' }).getByRole('button', { name: '/sec' })
    await perSecond.click()
    await expect(perSecond).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^Iron gear, .* per second/ }).first()).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('table-toolbar').getByRole('button', { name: '/sec' })).toHaveAttribute('aria-pressed', 'true', { timeout: 10000 })
  })

  test('mouse open keeps focus on the button; ArrowUp opens on the last item', async ({ page }) => {
    await setup(page)
    await menuTrigger(page).click()
    await expect(appMenu(page)).toBeVisible()
    await expect(menuTrigger(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(appMenu(page)).toBeHidden()
    await page.keyboard.press('ArrowUp')
    await expect(appMenu(page).getByRole('menuitem', { name: 'Import plan' })).toBeFocused()
  })

  test('clicking outside closes the menu', async ({ page }) => {
    await setup(page)
    await openAppMenu(page)
    await page.locator('main').click({ position: { x: 5, y: 5 } })
    await expect(appMenu(page)).toBeHidden()
  })

  test('Escape closes only the menu and keeps the summary selection', async ({ page }) => {
    await setup(page)
    await selectSlot(page, 'Products', 'Iron gear')
    await openAppMenu(page)
    await page.keyboard.press('Escape')
    await expect(appMenu(page)).toBeHidden()
    await expect(detail(page, 'Products')).toHaveAttribute('data-state', 'selected')
  })

  test('first visit: New plan offers the data sets, nothing is checked, Import plan is enabled', async ({ page }) => {
    await page.goto('./')
    await libraryView(page).getByRole('button', { name: 'New plan', exact: true }).click()
    const picker = page.getByRole('group', { name: 'Game data sets' })
    await expect(picker.getByRole('button', { name: 'Nullius' })).toBeVisible()
    await expect(picker.getByRole('button', { name: 'Seablock' })).toBeVisible()
    // The versions show before anything is loaded.
    await expect(picker.getByRole('button', { name: 'Nullius' })).toContainText(/Factorio \d+\.\d+\.\d+ · \d+ mods · \d+ recipes/)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(menuTrigger(page)).toHaveAccessibleName('All plans')
    const menu = await openAppMenu(page)
    await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: 'Import plan' })).toBeEnabled()
  })

  test('the New plan modal is a named dialog that holds the focus and gives it back', async ({ page }) => {
    await page.goto('./')
    const button = libraryView(page).getByRole('button', { name: 'New plan', exact: true })
    await button.click()
    const dialog = page.getByRole('dialog', { name: 'New plan' })
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    await expect(dialog).toBeFocused()
    // Tab never leaves the dialog.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab')
      await expect(dialog.locator(':focus')).toHaveCount(1)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(button).toBeFocused()
  })

  test('a dialog opened from a menu item gives the focus back to the menu trigger', async ({ page }) => {
    await setup(page)
    const menu = await openAppMenu(page)
    await menu.getByRole('menuitem', { name: 'Rename' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(menuTrigger(page)).toBeFocused()
  })

  test('the Add recipe picker is a named dialog that keeps Tab inside and gives the focus back', async ({ page }) => {
    await setup(page)
    await page.keyboard.press('r')
    const dialog = page.getByRole('dialog', { name: 'Add recipe' })
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      await expect(dialog.locator(':focus')).toHaveCount(1)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('New plan on Seablock from the library loads it and checks it in the menu', async ({ page }) => {
    await page.goto('./')
    await libraryView(page).getByRole('button', { name: 'New plan', exact: true }).click()
    await page.getByRole('group', { name: 'Game data sets' }).getByRole('button', { name: 'Seablock' }).click()
    await expectDataset(page, 'Seablock')
    await page.reload()
    await expect(menuTrigger(page)).toHaveAccessibleName(/^Plan: /)
  })
})
