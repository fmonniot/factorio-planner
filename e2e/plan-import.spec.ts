import { test, expect, type Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { selectDataset, exportPlan, pickPlanFile, libraryView, expectPlanOpen, expectDataset } from './support/appMenu'
import { planTrigger, planNames, switchToPlan, deleteActivePlan } from './support/planMenu'
import { uploadFile, nulliusJson, withExtraMod, storedUploads } from './support/uploads'

const FIXTURE = path.resolve('e2e/fixtures/block-connection.json')

type PlanFile = { name: string; mimeType: string; buffer: Buffer }

/** `file` with the stamp of the data set `id` (the exported file's shape); the file name is kept. */
function stamped(file: string | PlanFile, id: string, name?: string): PlanFile {
  const fileName = typeof file === 'string' ? path.basename(file) : file.name
  const plan = JSON.parse(typeof file === 'string' ? fs.readFileSync(file, 'utf8') : file.buffer.toString('utf8'))
  return { name: fileName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...plan, dataSet: { id, ...(name ? { name } : {}) } })) }
}

/** A one-block plan with a goal for `itemId`, as an unstamped file. */
function minimalPlan(fileName: string, itemId: string): PlanFile {
  const plan = {
    blocks: [{
      id: 'min-block', name: 'Min block', goals: [{ id: 'g1', itemId, rate: 10 }], noImportItems: [],
      rootPlan: { id: 'rp', name: 'Main', subPlans: [], nodes: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    }],
    activeBlockId: 'min-block',
  }
  return { name: fileName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)) }
}

const tab = (page: Page, name: string) => page.locator(`[data-testid="block-tab"] button[aria-label="${name}"]`)
const tabCount = (page: Page) => page.getByTestId('block-tab')
// An import into another game waits for that game's data set to load and parse (a few MB), which on a loaded machine takes
// far more than the 5 s default; the same budget as expectPlanOpen. Passed only to the waits that depend on such a load.
const LOAD_MS = 30_000
const expectPlan = (page: Page, name: string, opts: { timeout?: number } = {}) => expect(planTrigger(page)).toHaveAccessibleName(`Plan: ${name}`, opts)
const expectUnknownIds = (page: Page) => expect(page.getByTestId('import-unknown-ids'), 'the unknown-ids warning, once the stamped data set has loaded')

/** Add a goal of `amount` for the first item in the picker. */
async function addGoal(page: Page, amount: string) {
  const overlay = page.locator('.fixed.inset-0')
  await page.getByRole('button', { name: 'Add product', exact: true }).click()
  await overlay.getByLabel('Amount').fill(amount)
  await overlay.locator('[data-testid="item-slot"]').first().click()
  await expect(overlay).not.toBeVisible()
}

async function expectFixtureTabs(page: Page) {
  await expect(tab(page, 'Plates')).toBeVisible()
  await expect(tab(page, 'Gears')).toBeVisible()
  await expect(tabCount(page)).toHaveCount(2)
}

/** Plan 1 with two blocks and a 250 goal, so it is distinguishable from the fixture. */
async function expectPlanOne(page: Page) {
  await expectPlan(page, 'Plan 1')
  await expect(tabCount(page)).toHaveCount(2)
  await expect(tab(page, 'Factory')).toBeVisible()
  await tab(page, 'Factory').click()
  await expect(page.locator('main')).toContainText('250')
}

// Starts from a clean profile: the fixture helper re-seeds the old plan key on
// every navigation, which would add plans and hide what is persisted.
test.describe('Plan import', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('./')
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('factorio-planner:ui', JSON.stringify({ summaryCollapsed: false })) }) // a clean profile that has expanded the summary
    await page.reload()
    await selectDataset(page, 'Nullius')
    await addGoal(page, '250')
    await page.getByRole('button', { name: 'Add block', exact: true }).click()
    await expect(tabCount(page)).toHaveCount(2)
    await tab(page, 'Factory').click()
  })

  test('imports a file as a new plan and keeps the current one', async ({ page }) => {
    await pickPlanFile(page, stamped(FIXTURE, 'nullius'))
    await expectPlan(page, 'block-connection')
    await expectFixtureTabs(page)
    expect(await planNames(page)).toEqual(['Plan 1', 'block-connection'])

    await switchToPlan(page, 'Plan 1')
    await expectPlanOne(page)
  })

  test('an imported plan persists across a reload', async ({ page }) => {
    await pickPlanFile(page, stamped(FIXTURE, 'nullius'))
    await expectPlan(page, 'block-connection')

    await page.reload()
    await expectPlan(page, 'block-connection')
    await expectFixtureTabs(page)
    expect(await planNames(page)).toEqual(['Plan 1', 'block-connection'])
  })

  test('a plan exported from the app can be imported back as a second plan', async ({ page }) => {
    const download = await exportPlan(page)
    const exportedName = download.suggestedFilename()
    expect(exportedName).toMatch(/^factorio-plan-plan-1-\d{4}-\d{2}-\d{2}\.json$/)
    const buffer = fs.readFileSync((await download.path())!)

    await pickPlanFile(page, { name: exportedName, mimeType: 'application/json', buffer })
    const importedName = exportedName.replace(/\.json$/, '')
    await expectPlan(page, importedName)
    expect(await planNames(page)).toEqual(['Plan 1', importedName])
    await expect(tabCount(page)).toHaveCount(2)
    await expect(tab(page, 'Factory')).toBeVisible()
    await expect(page.locator('main')).toContainText('250')
  })

  test("a plan in the old shape that carries Don't make more here and Import off loads as Import off alone", async ({ page }) => {
    const plan = JSON.parse(fs.readFileSync(path.resolve('e2e/fixtures/item-sourcing.json'), 'utf8'))
    const oxygen = 'nullius-oxygen'
    plan.blocks[0].itemSourcing = { [oxygen]: 'byproducts-first' }
    plan.blocks[0].noImportItems = [oxygen]
    await pickPlanFile(page, stamped({ name: 'old-pair.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)) }, 'nullius'))
    await expectPlan(page, 'old-pair')

    const download = await exportPlan(page)
    const exported = JSON.parse(fs.readFileSync((await download.path())!, 'utf8'))
    const acid = exported.blocks.find((b: { name: string }) => b.name === 'Acid')
    expect(acid.sourceRules).toEqual({ [oxygen]: { importOff: true } })
    expect(acid.itemSourcing).toBeUndefined()
    expect(acid.noImportItems).toBeUndefined()
  })

  test('a Seablock-stamped file imports into Seablock while a Nullius plan is open', async ({ page }) => {
    const file = stamped(minimalPlan('sea-plan.json', 'iron-plate'), 'kompetenz-seablock', 'Seablock')
    await pickPlanFile(page, file)
    await expectPlanOpen(page)
    await expectPlan(page, 'sea-plan', { timeout: LOAD_MS })
    await expectDataset(page, 'Seablock', { timeout: LOAD_MS })
    expect(await planNames(page)).toEqual(['Plan 1', 'sea-plan'])
    await expect(page.getByRole('button', { name: 'Import anyway' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /^Import "/ })).toHaveCount(0)

    await switchToPlan(page, 'Plan 1')
    await expectDataset(page, 'Nullius')
    await expectPlanOne(page)
  })

  test("unknown ids are checked against the plan's own data set", async ({ page }) => {
    const file = stamped(minimalPlan('sea-ghost.json', 'nullius-iron-plate'), 'kompetenz-seablock', 'Seablock')
    await pickPlanFile(page, file)
    await expectUnknownIds(page).toContainText('nullius-iron-plate', { timeout: LOAD_MS })
    await expectUnknownIds(page).toContainText('Seablock')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expectPlanOne(page)
    await expectDataset(page, 'Nullius', { timeout: LOAD_MS })

    await pickPlanFile(page, file)
    await page.getByRole('button', { name: 'Import anyway' }).click()
    await expectPlanOpen(page)
    await expectPlan(page, 'sea-ghost', { timeout: LOAD_MS })
    await expectDataset(page, 'Seablock', { timeout: LOAD_MS })
  })

  test('an unstamped file asks which game', async ({ page }) => {
    const group = () => page.getByRole('group', { name: 'Game data sets' })
    await pickPlanFile(page, minimalPlan('plain-sea.json', 'nullius-iron-plate'))
    await expect(page.getByRole('heading', { name: 'Which game is the plan for?' })).toBeVisible()
    await group().getByRole('button', { name: 'Seablock', exact: true }).click()
    await expectUnknownIds(page).toContainText('another data set', { timeout: LOAD_MS })
    await page.getByRole('button', { name: 'Import anyway' }).click()
    await expectPlan(page, 'plain-sea', { timeout: LOAD_MS })
    await expectDataset(page, 'Seablock', { timeout: LOAD_MS })

    await pickPlanFile(page, minimalPlan('plain-nul.json', 'iron-plate'))
    await group().getByRole('button', { name: 'Nullius', exact: true }).click()
    await expectPlan(page, 'plain-nul')
    await expectDataset(page, 'Nullius')
  })

  test('an invalid file leaves the plans intact', async ({ page }) => {
    await pickPlanFile(page, { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"blocks": 5}') })
    await expect(page.getByText('Could not import "bad.json"')).toBeVisible()
    await expect(page.locator('pre')).toContainText('blocks')
    await page.getByRole('button', { name: 'Close' }).click()
    await expectPlanOne(page)

    await pickPlanFile(page, { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('not json') })
    await expect(page.locator('pre')).toContainText('Not a valid JSON file')
    await page.getByRole('button', { name: 'Close' }).click()
    await expectPlanOne(page)
    expect(await planNames(page)).toEqual(['Plan 1'])
  })

  test('unknown ids warn, Cancel adds nothing and Import anyway adds the plan', async ({ page }) => {
    const plan = {
      blocks: [{
        id: 'ghost-block', name: 'Ghost block', goals: [{ id: 'g1', itemId: 'nope-item', rate: 10 }], noImportItems: [],
        rootPlan: {
          id: 'rp', name: 'Main', subPlans: [],
          nodes: [{ kind: 'game-recipe', id: 'n1', recipeId: 'does-not-exist', modules: [], byproductPolicy: {} }],
          createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
        },
      }],
      activeBlockId: 'ghost-block',
    }
    const ghost = stamped({ name: 'ghost.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)) }, 'nullius')

    await pickPlanFile(page, ghost)
    await expect(page.getByTestId('import-unknown-ids')).toContainText('does-not-exist')
    await expect(page.getByTestId('import-unknown-ids')).toContainText('nope-item')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expectPlanOne(page)
    expect(await planNames(page)).toEqual(['Plan 1'])

    await pickPlanFile(page, ghost)
    await page.getByRole('button', { name: 'Import anyway' }).click()
    await expect(tab(page, 'Ghost block')).toBeVisible()
    await expectPlan(page, 'ghost')
  })

  test('the same file can be imported twice in a row', async ({ page }) => {
    await pickPlanFile(page, stamped(FIXTURE, 'nullius'))
    await expectPlan(page, 'block-connection')
    await pickPlanFile(page, stamped(FIXTURE, 'nullius'))
    await expect.poll(() => planNames(page)).toEqual(['Plan 1', 'block-connection', 'block-connection'])
  })
})

test.describe('Plan import from the library', () => {
  const planFile = (id?: string) => {
    const file = { name: 'library-plan.json', mimeType: 'application/json', buffer: fs.readFileSync(FIXTURE) }
    return id ? stamped(file, id, id === 'nullius' ? 'Nullius' : 'Seablock') : file
  }

  test.beforeEach(async ({ page }) => {
    await page.goto('./')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await expect(libraryView(page)).toBeVisible()
  })

  /** Click the library's Import plan… and hand the chooser `file`; with `expectQuestion` wait for the game question. */
  async function importFromLibrary(page: Page, file: PlanFile, opts: { expectQuestion: boolean }) {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      libraryView(page).getByRole('button', { name: 'Import plan…', exact: true }).click(),
    ])
    await chooser.setFiles(file)
    if (opts.expectQuestion) await expect(page.getByRole('heading', { name: 'Which game is the plan for?' })).toBeVisible()
  }

  test('asks which game an unstamped plan is for, loads it, and opens the plan named after the file', async ({ page }) => {
    await importFromLibrary(page, planFile(), { expectQuestion: true })
    await page.getByRole('group', { name: 'Game data sets' }).getByRole('button', { name: 'Nullius', exact: true }).click()
    await expectPlanOpen(page)
    await expectPlan(page, 'library-plan')
    await expectFixtureTabs(page)
  })

  test('a Nullius-stamped file imports straight into Nullius with no question', async ({ page }) => {
    await importFromLibrary(page, planFile('nullius'), { expectQuestion: false })
    await expectPlanOpen(page)
    await expect(page.getByRole('heading', { name: 'Which game is the plan for?' })).toHaveCount(0)
    await expectPlan(page, 'library-plan')
    await expectFixtureTabs(page)
    await expectDataset(page, 'Nullius')
  })

  test('a Seablock-stamped file imports into Seablock', async ({ page }) => {
    await importFromLibrary(page, stamped(minimalPlan('sea-library.json', 'iron-plate'), 'kompetenz-seablock', 'Seablock'), { expectQuestion: false })
    await expectPlanOpen(page)
    await expectPlan(page, 'sea-library')
    await expectDataset(page, 'Seablock')
  })

  test('Cancel on the game question imports nothing', async ({ page }) => {
    await importFromLibrary(page, planFile(), { expectQuestion: true })
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Which game is the plan for?' })).toBeHidden()
    await expect(page.getByTestId('plan-library-empty')).toBeVisible()
  })

  test('Cancel while the game data loads imports nothing', async ({ page }) => {
    // The response is held until the test has cancelled, so the load cannot finish first.
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    await page.route('**/data/kompetenz-seablock/game-data.json', async route => {
      await gate
      await route.continue()
    })
    try {
      await importFromLibrary(page, planFile(), { expectQuestion: true })
      await page.getByRole('group', { name: 'Game data sets' }).getByRole('button', { name: 'Seablock', exact: true }).click()
      await expect(page.getByRole('status')).toContainText('Reading the game data')
      const response = page.waitForResponse('**/data/kompetenz-seablock/game-data.json')
      response.catch(() => {})
      await page.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('status')).toBeHidden()
      release()
      await (await response).finished()
    } finally {
      release()
    }
    // Cancel only drops the result, so the fetch completes: the body is in once `finished()` resolves. Parsing it and
    // landing a stale result is the negative, and only waiting shows it, so keep a margin as long as the old test's.
    await page.waitForTimeout(1000)
    await expect(libraryView(page)).toBeVisible()
    await expect(page.getByTestId('plan-row')).toHaveCount(0)
  })
})

test.describe('Plan import with uploaded game data', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('./')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await expect(libraryView(page)).toBeVisible()
  })

  const fileInput = (page: Page) => page.locator('input[type="file"][accept=".json"]')

  test('a stamp naming an upload that is not stored asks for the file', async ({ page }) => {
    await uploadFile(page, 'mine.json', nulliusJson())
    const download = await exportPlan(page)
    const exported = { name: 'mine-plan.json', mimeType: 'application/json', buffer: fs.readFileSync((await download.path())!) }
    await deleteActivePlan(page)
    await expect(libraryView(page)).toBeVisible()
    await expect.poll(async () => (await storedUploads(page)).length).toBe(0)

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      libraryView(page).getByRole('button', { name: 'Import plan…', exact: true }).click(),
    ])
    await chooser.setFiles(exported)
    await expect(page.getByText('needs the game data file "mine.json"')).toBeVisible()

    await fileInput(page).setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(nulliusJson()) })
    await expect(page.getByRole('alert')).toContainText('the file you picked is called "other.json"')
    await fileInput(page).setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(withExtraMod(nulliusJson(), 'extra-mod')) })
    await expect(page.getByRole('alert')).toContainText('has a different mod set')
    expect(await storedUploads(page)).toEqual([])

    await fileInput(page).setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(nulliusJson()) })
    await expectPlanOpen(page)
    await expectPlan(page, 'mine-plan')
    expect(await storedUploads(page)).toHaveLength(1)
  })

  test('a stamp naming a stored upload imports into it', async ({ page }) => {
    await uploadFile(page, 'mine.json', nulliusJson())
    const download = await exportPlan(page)
    const exported = { name: 'mine-plan.json', mimeType: 'application/json', buffer: fs.readFileSync((await download.path())!) }
    await selectDataset(page, 'Nullius')
    await expectDataset(page, 'Nullius')

    await pickPlanFile(page, exported)
    await expectPlanOpen(page)
    await expectPlan(page, 'mine-plan')
    await expectDataset(page, 'mine.json')
  })
})
