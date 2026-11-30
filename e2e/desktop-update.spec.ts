import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { loadPlanFixture } from './support/loadPlan'
import { menuTrigger, openAppMenu } from './support/appMenu'

const FIXTURE = path.resolve('e2e/fixtures/block-connection.json')

type Checked =
  | { kind: 'upToDate' }
  | { kind: 'available'; version: string; notes: string | null; date: string | null }
  | { kind: 'failed'; message: string; detail: string | null }

const NOTES = ['## Highlights', '', '### Power generation', 'Set an Electricity product.', '- **Generators:** boilers and engines.', '', '**Full Changelog**: https://example.test'].join('\n')
const AVAILABLE: Checked = { kind: 'available', version: '0.22.0', notes: NOTES, date: '2026-12-01T10:00:00Z' }
const UP_TO_DATE: Checked = { kind: 'upToDate' }

interface Script {
  /** The answers to `check_for_update`, in order; the last one repeats. */
  checks: Checked[]
  /** What `install_update` does: streams `progress`, then never returns (the app restarted) or fails with `reject`. */
  install?: { progress: Array<{ downloaded: number; total: number | null }>; reject?: { message: string; detail: string | null } }
}

declare global {
  interface Window { __appCalls: Array<{ cmd: string }>; __appCallbacks: Record<number, (message: unknown) => void> }
}

/** Pretends to be the desktop app: the global its Rust side writes, and a Tauri `invoke` that answers from the script and records each command. */
async function actAsDesktop(page: Page, script: Script) {
  await page.addInitScript((s: Script) => {
    window.__appCalls = []
    window.__appCallbacks = {}
    let nextCallback = 1
    let checkIndex = 0
    ;(window as unknown as Record<string, unknown>).__FACTORIO_PLANNER_DESKTOP__ = { bridge: 'running' }
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      transformCallback: (callback: (message: unknown) => void) => {
        const id = nextCallback++
        window.__appCallbacks[id] = callback
        return id
      },
      unregisterCallback: (id: number) => { delete window.__appCallbacks[id] },
      invoke: async (cmd: string, args: { onProgress?: { id: number } }) => {
        window.__appCalls.push({ cmd })
        if (cmd === 'check_for_update') return s.checks[Math.min(checkIndex++, s.checks.length - 1)]
        if (cmd === 'install_update') {
          const channel = args.onProgress
          s.install?.progress.forEach((message, index) => window.__appCallbacks[channel!.id]({ index, message }))
          if (s.install?.reject) throw s.install.reject
          return new Promise(() => {}) // The app restarted; the page is gone.
        }
        throw new Error(`unexpected command ${cmd}`)
      },
    }
  }, script)
}

const calls = (page: Page, cmd: string) => page.evaluate(c => window.__appCalls.filter(x => x.cmd === c).length, cmd)

async function openApp(page: Page) {
  await page.clock.install()
  await loadPlanFixture(page, FIXTURE)
  await expect(page.getByTestId('block-tab')).toHaveCount(2)
}

const updatesItem = (page: Page) => page.getByRole('menuitem', { name: /^Updates/ })
const flyout = (page: Page) => page.getByRole('dialog', { name: 'Updates' })
const updateDialog = (page: Page) => page.getByRole('dialog', { name: 'App update' })

async function openFlyout(page: Page) {
  await openAppMenu(page)
  if (!(await flyout(page).isVisible())) await updatesItem(page).click()
  await expect(flyout(page)).toBeVisible()
  return flyout(page)
}

/** The launch check: the app asks a few seconds after it started. */
async function launchCheck(page: Page) {
  await page.clock.fastForward(5_000)
}

test.describe('Updates in a browser', () => {
  test('are not offered and nothing is asked', async ({ page }) => {
    await page.addInitScript(() => {
      window.__appCalls = []
      ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: (cmd: string) => { window.__appCalls.push({ cmd }); return Promise.resolve(null) } }
    })
    await openApp(page)
    await page.clock.fastForward(25 * 60 * 60 * 1000)
    await openAppMenu(page)
    await expect(updatesItem(page)).toHaveCount(0)
    expect(await calls(page, 'check_for_update')).toBe(0)
  })
})

test.describe('Updates in the desktop app', () => {
  test('a launch check that finds an update puts a dot on the menu and the version on its row', async ({ page }) => {
    await actAsDesktop(page, { checks: [AVAILABLE] })
    await openApp(page)
    expect(await calls(page, 'check_for_update')).toBe(0)
    await expect(page.getByTestId('update-dot')).toHaveCount(0)
    await launchCheck(page)
    await expect(page.getByTestId('update-dot')).toBeVisible()
    await expect(menuTrigger(page)).toHaveAccessibleName(/\. Update 0\.22\.0 available$/)
    await openAppMenu(page)
    await expect(page.getByTestId('updates-menu-status')).toHaveText('0.22.0 available')
    expect(await calls(page, 'check_for_update')).toBe(1)
  })

  test('a launch check that finds nothing, or fails, says nothing', async ({ page }) => {
    await actAsDesktop(page, { checks: [{ kind: 'failed', message: 'Could not check for updates.', detail: 'offline' }, UP_TO_DATE] })
    await openApp(page)
    await launchCheck(page)
    await expect.poll(() => calls(page, 'check_for_update')).toBe(1)
    await page.clock.fastForward(24 * 60 * 60 * 1000)
    await expect.poll(() => calls(page, 'check_for_update')).toBe(2)
    await expect(page.getByTestId('update-dot')).toHaveCount(0)
    await expect(updateDialog(page)).toHaveCount(0)
    await expect(menuTrigger(page)).not.toHaveAccessibleName(/Update/)
  })

  test('the dialog shows the notes and the install streams its progress, and cannot be closed meanwhile', async ({ page }) => {
    await actAsDesktop(page, {
      checks: [AVAILABLE],
      install: { progress: [{ downloaded: 50, total: 200 }] },
    })
    await openApp(page)
    await launchCheck(page)
    const menu = await openFlyout(page)
    await menu.getByRole('button', { name: 'Update to 0.22.0…' }).click()

    const dialog = updateDialog(page)
    await expect(dialog.getByRole('heading', { name: 'Version 0.22.0 is ready' })).toBeVisible()
    await expect(dialog.getByTestId('update-notes')).toContainText('Set an Electricity product.')
    await expect(dialog.getByTestId('update-notes')).toContainText('Generators: boilers and engines.')
    await expect(dialog.getByTestId('update-notes')).not.toContainText('Full Changelog')
    await expect(dialog).toContainText('Your plans are kept.')

    await dialog.getByRole('button', { name: 'Update and restart' }).click()
    await expect(dialog.getByRole('heading', { name: 'Updating to 0.22.0' })).toBeVisible()
    await expect(dialog.getByRole('progressbar', { name: 'Download' })).toHaveAttribute('aria-valuenow', '25')
    await expect(dialog).toContainText('Downloading… 25%')
    expect(await calls(page, 'install_update')).toBe(1)

    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Later' })).toHaveCount(0)
  })

  test('Later keeps the update waiting', async ({ page }) => {
    await actAsDesktop(page, { checks: [AVAILABLE] })
    await openApp(page)
    await launchCheck(page)
    await (await openFlyout(page)).getByRole('button', { name: 'Update to 0.22.0…' }).click()
    await updateDialog(page).getByRole('button', { name: 'Later' }).click()
    await expect(updateDialog(page)).toHaveCount(0)
    await expect(page.getByTestId('update-dot')).toBeVisible()
    expect(await calls(page, 'install_update')).toBe(0)
  })

  test('a failed install says what to do, and Try again installs again', async ({ page }) => {
    const message = 'Factorio Planner cannot update itself from here. Move it to the Applications folder, then open it again.'
    await actAsDesktop(page, {
      checks: [AVAILABLE],
      install: { progress: [], reject: { message, detail: 'ReadOnlyFilesystem' } },
    })
    await openApp(page)
    await launchCheck(page)
    await (await openFlyout(page)).getByRole('button', { name: 'Update to 0.22.0…' }).click()
    const dialog = updateDialog(page)
    await dialog.getByRole('button', { name: 'Update and restart' }).click()
    await expect(dialog.getByRole('heading', { name: 'Could not update' })).toBeVisible()
    await expect(dialog.getByTestId('update-failure')).toHaveText(message)
    await expect(dialog).toContainText('ReadOnlyFilesystem')

    await dialog.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => calls(page, 'install_update')).toBe(2)
    await expect(dialog.getByRole('heading', { name: 'Could not update' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    // The update is still waiting.
    await expect(page.getByTestId('update-dot')).toBeVisible()
  })

  test('Check for updates answers up to date, or says it could not check', async ({ page }) => {
    await actAsDesktop(page, {
      checks: [UP_TO_DATE, { kind: 'failed', message: 'Could not check for updates.', detail: 'status 404' }],
    })
    await openApp(page)
    await (await openFlyout(page)).getByRole('button', { name: 'Check for updates…' }).click()
    const dialog = updateDialog(page)
    await expect(dialog).toContainText('Factorio Planner is up to date.')
    await dialog.getByRole('button', { name: 'Done' }).click()
    await expect(dialog).toHaveCount(0)

    await (await openFlyout(page)).getByRole('button', { name: 'Check for updates…' }).click()
    await expect(dialog.getByRole('heading', { name: 'Could not check for updates' })).toBeVisible()
    await expect(dialog.getByTestId('update-failure')).toHaveText('Could not check for updates.')
    await expect(dialog).toContainText('status 404')
    expect(await calls(page, 'check_for_update')).toBe(2)
  })

  test('turning the automatic check off stops the requests and is remembered', async ({ page }) => {
    await actAsDesktop(page, { checks: [UP_TO_DATE] })
    await openApp(page)
    const menu = await openFlyout(page)
    const automatic = menu.getByRole('switch', { name: 'Check for updates automatically' })
    await expect(automatic).toBeChecked()
    await expect(menu).toContainText('Asks github.com for the newest version number')
    await automatic.click()
    await expect(automatic).not.toBeChecked()
    await page.clock.fastForward(48 * 60 * 60 * 1000)
    expect(await calls(page, 'check_for_update')).toBe(0)

    await page.reload()
    await expect(page.getByTestId('block-tab')).toHaveCount(2)
    await page.clock.fastForward(48 * 60 * 60 * 1000)
    expect(await calls(page, 'check_for_update')).toBe(0)
    const again = (await openFlyout(page)).getByRole('switch', { name: 'Check for updates automatically' })
    await expect(again).not.toBeChecked()
  })
})
