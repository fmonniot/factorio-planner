import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import { loadPlanFixture } from './support/loadPlan'
import { menuTrigger, openAppMenu, pickPlanFile, selectDataset } from './support/appMenu'
import { openLibrary, libraryRow } from './support/planMenu'
import { DESKTOP_HOST_KEY } from '../src/viewer/desktop'
import { fixtureMessage, startFakeBridge, type FakeBridge, type Received } from './support/fakeBridge'

const FIXTURE = path.resolve('e2e/fixtures/block-connection.json')
const schema = JSON.parse(readFileSync(path.resolve('contract/snapshot.schema.json'), 'utf8')) as object

const NO_GAME = fixtureMessage('status-no-mod')

const connectedStatus = (extra: Record<string, unknown> = {}) => ({
  type: 'status',
  protocol: 1,
  bridge: '0.1.0',
  mod: { link: 'connected', protocol: 1, stored: 'a'.repeat(16), unknownIds: 0 },
  ...extra,
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const viewerItem = (page: Page) => page.getByRole('menuitem', { name: /^In-game viewer/ })
const viewerDialog = (page: Page) => page.getByRole('dialog', { name: 'In-game viewer' })
const badge = (page: Page) => viewerDialog(page).getByTestId('viewer-badge')
const troubleshootDialog = (page: Page) => page.getByRole('dialog', { name: 'Troubleshoot the in-game viewer' })

async function openApp(page: Page) {
  await loadPlanFixture(page, FIXTURE)
  await expect(page.getByTestId('block-tab')).toHaveCount(2)
}

async function openViewer(page: Page) {
  await openAppMenu(page)
  if (!(await viewerDialog(page).isVisible())) await viewerItem(page).click()
  await expect(viewerDialog(page)).toBeVisible()
  return viewerDialog(page)
}

/** Types the bridge address, switches the connection on and leaves the dialog open. */
async function switchOn(page: Page, bridge: FakeBridge) {
  await setAddress(page, bridge.url)
  await (await openViewer(page)).getByLabel('Connect to the bridge').check()
}

/**
 * Types the bridge address through the flyout's Change link and submits it with Enter. Not the Save button: the form is
 * taller than the row that replaces it, so after a click on Save the pointer is outside the flyout, the flyout closes
 * 200 ms later (FLYOUT_CLOSE_DELAY_MS), and a test whose next step is slower than that (anything under load) finds it gone.
 * Enter leaves the pointer on the Change link, which is inside the flyout both before and after.
 */
async function setAddress(page: Page, url: string) {
  const dialog = await openViewer(page)
  await dialog.getByRole('button', { name: 'Change' }).click()
  await dialog.getByLabel('Bridge address').fill(url)
  await dialog.getByLabel('Bridge address').press('Enter')
  await expect(dialog.getByTestId('viewer-address')).toHaveText(url)
}

/** Opens the Troubleshoot dialog from the flyout (which closes the menu behind it). */
async function openTroubleshoot(page: Page) {
  await (await openViewer(page)).getByRole('button', { name: 'Troubleshoot…' }).click()
  await expect(troubleshootDialog(page)).toBeVisible()
  return troubleshootDialog(page)
}

/** The connection says nothing on the workspace menu's trigger. */
async function expectViewerOff(page: Page) {
  await expect(menuTrigger(page)).not.toHaveAccessibleName(/In-game viewer/)
  await expect(page.getByTestId('viewer-dot')).toHaveCount(0)
}

async function expectBadge(page: Page, label: string, timeout = 5000) {
  await openViewer(page)
  await expect(badge(page)).toHaveText(label, { timeout })
}

/** Edits the plan: a goal of 250 for the first item in the picker. */
async function addGoal(page: Page) {
  const overlay = page.locator('.fixed.inset-0')
  await page.getByRole('button', { name: 'Add product', exact: true }).click()
  await overlay.getByLabel('Amount').fill('250')
  await overlay.locator('[data-testid="item-slot"]').first().click()
  await expect(overlay).not.toBeVisible()
}

/**
 * The planner sends in order on one socket, so every frame it sent before this Send is in `bridge.received` once the
 * Send's snapshot is. That says nothing of a frame it sends later (a pending 300 ms rebuild debounce), so the barrier
 * is followed by a quiet window. Returns every frame received other than the barrier snapshot.
 */
async function flushFrames(page: Page, bridge: FakeBridge): Promise<Received[]> {
  const before = bridge.snapshots().length
  await (await openViewer(page)).getByRole('button', { name: 'Send to Factorio' }).click()
  await expect.poll(() => bridge.snapshots().length).toBe(before + 1)
  // A late duplicate announce or snapshot would land after the barrier: only waiting can show it.
  await page.waitForTimeout(QUIET_MS)
  const barrier = bridge.snapshots()[before]
  return bridge.received.filter(r => r !== barrier)
}

/** How long a negative check waits where nothing ordered can say "it would have happened by now": the wait is the assertion. */
const QUIET_MS = 500

/**
 * Stops the bridge, waits until the planner has noticed (so its 5 s retry timer is armed), restarts it and jumps the
 * page's fake clock past the retry. Clears what the bridge recorded unless `clear` is false. The describe blocks that
 * use it install `page.clock` in a `beforeEach`, before the page loads.
 */
async function restartBridge(page: Page, status: Record<string, unknown>, { clear = true }: { clear?: boolean } = {}) {
  await bridge.stop()
  await expectBadge(page, 'No bridge')
  if (clear) bridge.clear()
  await bridge.restart(status)
  await page.clock.fastForward(5_000)
}

let bridge: FakeBridge
test.beforeEach(async () => { bridge = await startFakeBridge(NO_GAME) })
test.afterEach(async () => { await bridge.stop().catch(() => {}) })

// ---------------------------------------------------------------------------

test.describe('In-game viewer connection', () => {
  test('is off by default and opens no connection', async ({ page }) => {
    // Point the saved address at the fake bridge: only switching the connection on may reach it.
    await page.addInitScript(url => localStorage.setItem('factorio-planner:ui', JSON.stringify({ bridgeUrl: url, summaryCollapsed: false })), bridge.url)
    await openApp(page)
    await expectViewerOff(page)
    await addGoal(page)
    // Off means no timer is armed and no frame is sent, so there is no positive signal to wait for.
    await page.waitForTimeout(QUIET_MS)
    expect(bridge.connections).toBe(0)
  })

  test('connects, announces the plan, and shows no game', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expectBadge(page, 'Bridge, no game')
    await expect.poll(() => bridge.connections).toBe(1)
    await expect.poll(() => bridge.announces().length).toBe(1)
    expect(bridge.announces()[0].protocol).toBe(1)
    expect(bridge.snapshots()).toHaveLength(0)
    await expect(menuTrigger(page)).toHaveAccessibleName(/\. In-game viewer: Bridge, no game$/)
  })

  test('sends nothing while the library is shown', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    bridge.clear()
    await openLibrary(page)
    // The 300 ms viewer debounce armed by closing the plan, its rebuild and the round trip must all fit: keep a full second.
    await page.waitForTimeout(1000)
    expect(bridge.announces()).toHaveLength(0)
    expect(bridge.snapshots()).toHaveLength(0)

    await libraryRow(page, 'Plan 1').getByRole('button', { name: 'Open Plan 1', exact: true }).click()
    await expect(page.getByTestId('block-tab')).toHaveCount(2)
    await addGoal(page)
    await expect.poll(() => bridge.announces().length).toBeGreaterThan(0)
  })

  test('the badge follows the bridge status', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expectBadge(page, 'Bridge, no game')

    bridge.broadcast(connectedStatus())
    await expectBadge(page, 'Connected')

    bridge.broadcast(fixtureMessage('status-delivered'))
    await expectBadge(page, 'Data set mismatch')
    await expect(await openTroubleshoot(page)).toContainText('does not know 2')
    await troubleshootDialog(page).getByRole('button', { name: 'Done' }).click()

    bridge.broadcast(fixtureMessage('status-stalled'))
    await expectBadge(page, 'Game quiet')

    bridge.broadcast(fixtureMessage('status-mismatch'))
    await expectBadge(page, 'Mod version mismatch')

    bridge.broadcast(connectedStatus())
    await expectBadge(page, 'Connected')
  })

  test('another protocol version: says so and sends nothing', async ({ page }) => {
    bridge.initialStatus = { ...NO_GAME, protocol: 2 }
    await openApp(page)
    await switchOn(page, bridge)
    await expectBadge(page, 'Version mismatch')
    await expect(viewerDialog(page).getByRole('button', { name: 'Send to Factorio' })).toBeDisabled()
    await expect(await openTroubleshoot(page)).toContainText('Update the planner and the bridge together')
    await troubleshootDialog(page).getByRole('button', { name: 'Done' }).click()
    await addGoal(page)
    // Nothing is sent in this state, so there is no positive signal to wait for.
    await page.waitForTimeout(QUIET_MS)
    expect(bridge.received).toHaveLength(0)
    expect(bridge.connections).toBe(1)
  })

  test('Send to Factorio sends a snapshot whose id is the hash of its bytes', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    const announced = bridge.announces()[0].id

    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    const sent = bridge.snapshots()[0]
    expect(sent.idMatchesBytes).toBe(true)
    expect(sent.id).toBe(announced)

    const snapshot = JSON.parse(sent.bytes.toString('utf8')) as { v: number; blocks: { name: string }[] }
    const validate = new Ajv2020({ strict: false }).compile(schema)
    expect(validate(snapshot), JSON.stringify(validate.errors)).toBe(true)
    expect(snapshot.v).toBe(1)
    expect(snapshot.blocks.map(b => b.name)).toEqual(['Plates', 'Gears'])
  })

  test('without auto-send an edit is announced, not sent', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    bridge.clear()

    await addGoal(page)
    await expect.poll(() => bridge.announces().length).toBe(1)
    expect(bridge.announces()[0].id).not.toBe('')
    // A regression could announce and then send the snapshot, so seeing the announce proves nothing yet.
    await page.waitForTimeout(300)
    expect(bridge.snapshots()).toHaveLength(0)
  })

  test('with auto-send an edit is sent after the solve', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    await viewerDialog(page).getByLabel('Send after every change').check()
    bridge.clear()

    await addGoal(page)
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    const sent = bridge.snapshots()[0]
    expect(sent.idMatchesBytes).toBe(true)
    expect(bridge.announces()).toHaveLength(0)
    expect(JSON.parse(sent.bytes.toString('utf8')).blocks).toHaveLength(2)
  })

  test('the address, auto-send and the switch persist: a reload reconnects', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await viewerDialog(page).getByLabel('Send after every change').check()
    await expect.poll(() => bridge.connections).toBe(1)
    await page.reload()
    await expect(page.getByTestId('block-tab').first()).toBeVisible()
    await expect.poll(() => bridge.connections).toBe(2)
    const dialog = await openViewer(page)
    await expect(dialog.getByLabel('Connect to the bridge')).toBeChecked()
    await expect(dialog.getByTestId('viewer-address')).toHaveText(bridge.url)
    await expect(dialog.getByLabel('Send after every change')).toBeChecked()
  })

  test('switching off is remembered: a reload stays off', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.connections).toBe(1)
    await viewerDialog(page).getByLabel('Connect to the bridge').uncheck()
    await expectViewerOff(page)
    await page.reload()
    await expect(page.getByTestId('block-tab').first()).toBeVisible()
    await expectViewerOff(page)
    // A startup reconnect would be a handshake in flight with nothing ordered to wait for.
    await page.waitForTimeout(300)
    expect(bridge.connections).toBe(1)
  })

  test('switching off closes the connection and stops the retries', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expectBadge(page, 'Bridge, no game')
    await viewerDialog(page).getByLabel('Connect to the bridge').uncheck()
    await expectViewerOff(page)
    bridge.clear()
    await addGoal(page)
    // A surviving timer or listener would send after the edit debounce; nothing ordered to wait for.
    await page.waitForTimeout(300)
    expect(bridge.received).toHaveLength(0)
  })
})

test.describe('In-game viewer in the workspace menu', () => {
  test('the entry shows the status and the trigger carries a dot', async ({ page }) => {
    await openApp(page)
    const menu = await openAppMenu(page)
    await expect(viewerItem(page)).toContainText('Off')
    await page.keyboard.press('Escape')
    await expectViewerOff(page)

    await switchOn(page, bridge)
    await expectBadge(page, 'Bridge, no game')
    await expect(viewerItem(page)).toContainText('No game')
    await expect(page.getByTestId('viewer-dot')).toBeVisible()
    await expect(menuTrigger(page)).toHaveAccessibleName(/^Plan: .*\. In-game viewer: Bridge, no game$/)
    await expect(menu).toBeVisible()
  })

  test('the Save button stores the address', async ({ page }) => {
    await openApp(page)
    const dialog = await openViewer(page)
    await dialog.getByRole('button', { name: 'Change' }).click()
    await dialog.getByLabel('Bridge address').fill('ws://127.0.0.1:1/')
    await dialog.getByRole('button', { name: 'Save' }).click()
    // The flyout may close once the pointer has left it (see setAddress), so the stored setting is read, not the flyout.
    await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('factorio-planner:ui') ?? '{}') as { bridgeUrl?: string }).bridgeUrl)).toBe('ws://127.0.0.1:1/')
  })

  test('the flyout opens from the keyboard and Escape steps back to the entry', async ({ page }) => {
    await openApp(page)
    await menuTrigger(page).focus()
    await page.keyboard.press('Enter')
    await viewerItem(page).focus()
    await page.keyboard.press('ArrowRight')
    await expect(viewerDialog(page).getByRole('switch', { name: 'Connect to the bridge' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(viewerItem(page)).toBeFocused()
    await expect(viewerDialog(page)).toBeHidden()
  })

  test('Troubleshoot walks the bridge, the game and the plan', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    const dialog = await openTroubleshoot(page)
    await expect(dialog.getByTestId('troubleshoot-bridge')).toContainText('Running')
    const game = dialog.getByTestId('troubleshoot-game')
    await expect(game).toContainText('No game answered')
    await expect(game).toContainText('--enable-lua-udp 34198')
    await expect(dialog.getByTestId('troubleshoot-plan')).toContainText('Waiting')

    // The planner keeps listening while the dialog is open.
    bridge.broadcast(connectedStatus())
    await expect(game).toContainText('Answering')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(troubleshootDialog(page)).toBeHidden()
  })

  test('Troubleshoot shows the game port the bridge reports', async ({ page }) => {
    const custom = await startFakeBridge(fixtureMessage('status-game-port'))
    try {
      await openApp(page)
      await switchOn(page, custom)
      await expectBadge(page, 'Bridge, no game')
      const game = (await openTroubleshoot(page)).getByTestId('troubleshoot-game')
      await expect(game).toContainText('--enable-lua-udp 40000')
      await expect(game).not.toContainText('34198')
    } finally {
      await custom.stop()
    }
  })

  test('Troubleshoot falls back to 34198 for a bridge that does not report a port', async ({ page }) => {
    bridge.initialStatus = { type: 'status', protocol: 1, bridge: '0.1.0', mod: { link: 'none' } }
    await openApp(page)
    await switchOn(page, bridge)
    const game = (await openTroubleshoot(page)).getByTestId('troubleshoot-game')
    await expect(game).toContainText('--enable-lua-udp 34198')

    bridge.broadcast({ ...NO_GAME, gamePort: 41000 })
    await expect(game).toContainText('--enable-lua-udp 41000')
  })

  test('changing the address while connected reconnects to the new bridge', async ({ page }) => {
    const other = await startFakeBridge(NO_GAME)
    try {
      await openApp(page)
      await switchOn(page, bridge)
      await expect.poll(() => bridge.connections).toBe(1)
      await setAddress(page, other.url)
      await expect.poll(() => other.connections).toBe(1)
      await expectBadge(page, 'Bridge, no game')
    } finally {
      await other.stop()
    }
  })
})

test.describe('In-game viewer connection, after switching off', () => {
  test('announces only the plan edited while it was off, never the stale one', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    const stale = bridge.announces()[0].id

    await viewerDialog(page).getByLabel('Connect to the bridge').uncheck()
    await expectViewerOff(page)
    await addGoal(page)
    bridge.clear()

    await (await openViewer(page)).getByLabel('Connect to the bridge').check()
    await expect.poll(() => bridge.announces().length).toBeGreaterThan(0)
    const before = (await flushFrames(page, bridge)).filter(r => r.kind === 'announce')
    expect(before).toHaveLength(1)
    expect((before[0] as { id: string }).id).not.toBe(stale)
  })
})

test.describe('In-game viewer errors', () => {
  // `restartBridge` and the reconnect tests jump the fake clock past the planner's 5 s retry; time still flows meanwhile.
  test.beforeEach(async ({ page }) => { await page.clock.install() })

  test('says so when the bridge sends a status it cannot read, and does not hang on Connecting', async ({ page }) => {
    await bridge.stop()
    await bridge.restart({ type: 'status', protocol: 1, mod: 'oops' })
    await openApp(page)
    await switchOn(page, bridge)
    await expectBadge(page, 'Unreadable status')
    await expect(viewerDialog(page).getByRole('button', { name: 'Send to Factorio' })).toBeDisabled()
    // A readable status recovers.
    bridge.broadcast(NO_GAME)
    await expectBadge(page, 'Bridge, no game')
  })

  test('the alert about a refused plan goes away when the bridge does', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    bridge.answerWithError = 'too-large'
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect(viewerDialog(page).getByTestId('viewer-notice')).toContainText('too large for the in-game viewer')
    await bridge.stop()
    await expectBadge(page, 'No bridge', 10_000)
    await expect(viewerDialog(page).getByTestId('viewer-notice')).toHaveCount(0)
  })

  test('shows a bridge error in plain words and forgets the refused bytes', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)

    bridge.answerWithError = 'bad-envelope'
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    await expect(viewerDialog(page).getByTestId('viewer-notice')).toContainText('could not read the snapshot')
    // Nothing is resent by itself. A barrier Send would be refused too and muddy the next step, so wait.
    await page.waitForTimeout(300)
    expect(bridge.snapshots()).toHaveLength(1)

    // A restart gives an empty bridge, and the refused bytes are not restored onto it.
    bridge.answerWithError = null
    await restartBridge(page, NO_GAME, { clear: false })
    await expect.poll(() => bridge.connections, { timeout: 10_000 }).toBe(2)
    await expectBadge(page, 'Bridge, no game', 12_000)
    await expect.poll(() => bridge.announces().length).toBeGreaterThan(1)
    expect(bridge.snapshots()).toHaveLength(1)
  })

  test('says the bridge refused a plan as too large', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    bridge.answerWithError = 'too-large'
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect(viewerDialog(page).getByTestId('viewer-notice')).toContainText('too large for the in-game viewer')
  })

  /** A restore snapshot and an announce go out back to back after a reconnect; `refuse` sets what the bridge refuses. */
  async function reconnectWithRestoreAndAnnounce(page: Page, refuse: () => void) {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    const first = bridge.snapshots()[0]

    await bridge.stop()
    await addGoal(page)
    await expectBadge(page, 'No bridge')
    bridge.clear()
    refuse()
    await bridge.restart(NO_GAME)
    await page.clock.fastForward(5_000)
    await expect.poll(() => bridge.received.length, { timeout: 12_000 }).toBe(2)
    expect(bridge.snapshots()).toHaveLength(1)
    expect(bridge.announces()).toHaveLength(1)
    expect(bridge.snapshots()[0].id).toBe(first.id)
    return first
  }

  test('a refused announce after a restore keeps the restore bytes', async ({ page }) => {
    const first = await reconnectWithRestoreAndAnnounce(page, () => {
      bridge.answerWithError = 'bad-message'
      bridge.errorOnlyFor = 'announce'
    })
    await expect((await openViewer(page)).getByTestId('viewer-notice')).toContainText('could not understand a message')

    bridge.answerWithError = null
    await restartBridge(page, NO_GAME)
    await expect.poll(() => bridge.snapshots().length, { timeout: 12_000 }).toBe(1)
    expect(bridge.snapshots()[0].id).toBe(first.id)
  })

  test('a refused restore snapshot is forgotten (regression guard for the tagged-snapshot path)', async ({ page }) => {
    await reconnectWithRestoreAndAnnounce(page, () => {
      bridge.answerWithError = 'too-large'
      bridge.errorOnlyFor = 'snapshot'
    })
    await expect((await openViewer(page)).getByTestId('viewer-notice')).toContainText('too large')

    bridge.answerWithError = null
    await restartBridge(page, NO_GAME)
    await expect.poll(() => bridge.announces().length, { timeout: 12_000 }).toBeGreaterThan(0)
    // A wrongly resent restore snapshot could follow the announce, so seeing the announce proves nothing yet.
    await page.waitForTimeout(300)
    expect(bridge.snapshots()).toHaveLength(0)
  })

  test('with a bridge that does not name the frame, it stays conservative and forgets the bytes', async ({ page }) => {
    await reconnectWithRestoreAndAnnounce(page, () => {
      bridge.tagErrors = false
      bridge.answerWithError = 'bad-message'
    })
    await expect((await openViewer(page)).getByTestId('viewer-notice')).toContainText('could not understand a message')

    bridge.answerWithError = null
    await restartBridge(page, NO_GAME)
    await expect.poll(() => bridge.announces().length, { timeout: 12_000 }).toBeGreaterThan(0)
    // A wrongly resent restore snapshot could follow the announce, so seeing the announce proves nothing yet.
    await page.waitForTimeout(300)
    expect(bridge.snapshots()).toHaveLength(0)
  })

  test('a plan above the size limit is announced, not sent, and the player is told', async ({ page }) => {
    // Block names go into the snapshot, so two long names make a snapshot above 8,000,000 bytes. The characters take
    // three bytes each in the snapshot but one in the stored plan, which the import must fit in local storage.
    const plan = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { blocks: { name: string }[] }
    for (const block of plan.blocks) block.name = '€'.repeat(1_400_000)
    await page.goto('./')
    await selectDataset(page, 'Nullius')

    await switchOn(page, bridge)
    await expectBadge(page, 'Bridge, no game')
    await viewerDialog(page).getByLabel('Send after every change').check()
    await page.keyboard.press('Escape')
    bridge.clear()

    await pickPlanFile(page, { name: 'huge.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...plan, dataSet: { id: 'nullius' } })) })
    await expect.poll(() => bridge.announces().length, { timeout: 20_000 }).toBeGreaterThan(0)
    const dialog = await openViewer(page)
    await expect(dialog.getByTestId('viewer-notice')).toContainText('too large for the in-game viewer')
    // The import may pass through a small plan first (auto-send is on); the large one is never sent.
    const sentSizes = () => bridge.snapshots().map(s => s.bytes.length)
    expect(Math.max(0, ...sentSizes())).toBeLessThan(1_000_000)
    // Send announces too, it never sends the bytes.
    const announced = bridge.announces().length
    await dialog.getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.announces().length).toBe(announced + 1)
    expect(Math.max(0, ...sentSizes())).toBeLessThan(1_000_000)
  })
})

test.describe('In-game viewer reconnection', () => {
  test.beforeEach(async ({ page }) => { await page.clock.install() })

  test('retries until the bridge is there', async ({ page }) => {
    const down = await startFakeBridge(NO_GAME)
    const url = down.url
    await down.stop()
    await openApp(page)
    await setAddress(page, url)
    await (await openViewer(page)).getByLabel('Connect to the bridge').check()
    await expectBadge(page, 'No bridge')
    await expect(await openTroubleshoot(page)).toContainText('uBlock')
    await troubleshootDialog(page).getByRole('button', { name: 'Done' }).click()

    const back = await startFakeBridge(NO_GAME, down.port)
    try {
      await page.clock.fastForward(5_000)
      await expectBadge(page, 'Bridge, no game', 12_000)
      expect(back.connections).toBe(1)
    } finally {
      await back.stop()
    }
  })

  test('restores the last bytes sent onto an empty bridge after a restart', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    const first = bridge.snapshots()[0]

    await restartBridge(page, NO_GAME)

    await expect.poll(() => bridge.snapshots().length, { timeout: 12_000 }).toBe(1)
    const restored = bridge.snapshots()[0]
    expect(restored.id).toBe(first.id)
    expect(restored.bytes.equals(first.bytes)).toBe(true)
    // The plan did not change, so nothing is announced after the restore.
    const earlier = await flushFrames(page, bridge)
    expect(earlier.filter(r => r.kind === 'announce')).toHaveLength(0)
  })

  test('announces a plan edited since the bytes it restores', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)
    const first = bridge.snapshots()[0]

    await bridge.stop()
    await addGoal(page)
    await expectBadge(page, 'No bridge')
    bridge.clear()
    await bridge.restart(NO_GAME)
    await page.clock.fastForward(5_000)

    await expect.poll(() => bridge.received.length, { timeout: 12_000 }).toBe(2)
    expect(bridge.received[0]).toMatchObject({ kind: 'snapshot', id: first.id })
    expect(bridge.received[1]).toMatchObject({ kind: 'announce' })
    expect((bridge.received[1] as { id: string }).id).not.toBe(first.id)
  })

  test('does not restore onto a bridge that holds something', async ({ page }) => {
    await openApp(page)
    await switchOn(page, bridge)
    await expect.poll(() => bridge.announces().length).toBe(1)
    await viewerDialog(page).getByRole('button', { name: 'Send to Factorio' }).click()
    await expect.poll(() => bridge.snapshots().length).toBe(1)

    // The restarted bridge already holds a snapshot another planner sent.
    await restartBridge(page, connectedStatus({
      newest: 'b'.repeat(16),
      transfer: { id: 'b'.repeat(16), state: 'delivered', sent: 1, count: 1 },
    }))

    await expectBadge(page, 'Connected', 12_000)
    // It never restores; and since the bridge holds another plan than this one, it announces ours,
    // so the game does not keep showing the other plan while the badge says Connected.
    await expect.poll(() => bridge.announces().length).toBe(1)
    const earlier = await flushFrames(page, bridge)
    expect(earlier.map(r => r.kind)).toEqual(['announce'])
  })
})

test.describe('In-game viewer inside the desktop app', () => {
  /** What the app's Rust side writes before the page loads. */
  const asDesktop = (page: Page, value: unknown) =>
    page.addInitScript(([key, v]) => Object.assign(window, { [key as string]: v }), [DESKTOP_HOST_KEY, value])

  test('with a running built-in bridge, the viewer connects and no command is offered', async ({ page }) => {
    await asDesktop(page, { bridge: 'running' })
    await openApp(page)
    await switchOn(page, bridge)
    await expectBadge(page, 'Bridge, no game')
    bridge.broadcast(connectedStatus())
    await expectBadge(page, 'Connected')

    await bridge.stop()
    await expectBadge(page, 'No bridge')
    const dialog = await openTroubleshoot(page)
    await expect(dialog).toContainText('built-in bridge')
    await expect(dialog).not.toContainText('factorio-planner-bridge')
  })

  test('with a built-in bridge that could not start, the host\'s message replaces the command', async ({ page }) => {
    await asDesktop(page, { bridge: { error: 'Port 34199 is already in use, probably by something else.' } })
    await openApp(page)
    const unused = bridge.url
    await bridge.stop()
    await setAddress(page, unused)
    await (await openViewer(page)).getByLabel('Connect to the bridge').check()
    await expectBadge(page, 'No bridge')
    const dialog = await openTroubleshoot(page)
    await expect(dialog).toContainText('Port 34199 is already in use, probably by something else.')
    await expect(dialog).not.toContainText('factorio-planner-bridge')
    await expect(dialog.getByRole('button', { name: /^Copy/ })).toHaveCount(0)
  })

  test('in a browser, the bridge command is still shown', async ({ page }) => {
    await openApp(page)
    const unused = bridge.url
    await bridge.stop()
    await setAddress(page, unused)
    await (await openViewer(page)).getByLabel('Connect to the bridge').check()
    await expectBadge(page, 'No bridge')
    await expect(await openTroubleshoot(page)).toContainText('factorio-planner-bridge')
  })
})
