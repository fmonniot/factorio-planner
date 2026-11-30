import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { loadPlanFixture } from './support/loadPlan'
import { openAppMenu } from './support/appMenu'

const FIXTURE = path.resolve('e2e/fixtures/block-connection.json')

type Call = { cmd: string; args: { fileName: string; contents: string } }
declare global {
  interface Window { __calls: Call[] }
}

/** Pretends to be the desktop app: the global its Rust side writes, and a Tauri `invoke` that records the call and answers `reply`. */
async function actAsDesktop(page: Page, reply: { resolve: null } | { reject: string }) {
  await page.addInitScript((r) => {
    window.__calls = []
    ;(window as unknown as Record<string, unknown>).__FACTORIO_PLANNER_DESKTOP__ = { bridge: 'running' }
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args: Call['args']) => {
        window.__calls.push({ cmd, args })
        return 'reject' in r ? Promise.reject(r.reject) : Promise.resolve(null)
      },
    }
  }, reply)
}

test.describe('Plan export in the desktop app', () => {
  test('Export plan asks the app to save the file and starts no download', async ({ page }) => {
    await actAsDesktop(page, { resolve: null })
    let downloads = 0
    page.on('download', () => { downloads++ })
    await loadPlanFixture(page, FIXTURE)
    const menu = await openAppMenu(page)
    await menu.getByRole('menuitem', { name: 'Export plan' }).click()

    await expect.poll(() => page.evaluate(() => window.__calls.length)).toBe(1)
    const [call] = await page.evaluate(() => window.__calls)
    expect(call.cmd).toBe('save_plan_file')
    expect(call.args.fileName).toMatch(/^factorio-plan-.*\.json$/)
    expect(JSON.parse(call.args.contents)).toHaveProperty('blocks')
    expect(downloads).toBe(0)
  })

  test('a write failure is shown in the Plan action failed dialog', async ({ page }) => {
    await actAsDesktop(page, { reject: 'Could not write /x/plan.json: Permission denied' })
    await loadPlanFixture(page, FIXTURE)
    const menu = await openAppMenu(page)
    await menu.getByRole('menuitem', { name: 'Export plan' }).click()

    await expect(page.getByText('Plan action failed')).toBeVisible()
    await expect(page.getByText('Could not write /x/plan.json: Permission denied')).toBeVisible()
  })
})
