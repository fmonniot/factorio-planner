import { type Page } from '@playwright/test'
import { expectPlanOpen } from './appMenu'
import fs from 'fs'
import { normalizeDatasetId, planKey, PLAN_LIST_KEY } from '../../src/store/sourceId'

// Plans are stored as one list plus one key per plan (see src/store/persistence.ts).
const FIXTURE_PLAN_ID = 'e2e-fixture-plan'

/**
 * Load a plan fixture JSON into the app via localStorage injection.
 *
 * The fixture is seeded as the one plan, "Plan 1", of its data set and as the
 * plan the last tab opened; the app opens it at start and loads its data set.
 * The seed runs on every navigation, so a reload shows the fixture again as the
 * only plan and drops the edits made since (`loadPlanObject` with `once: true` is the helper that does not re-seed). Resolves once the plan is open.
 *
 * Plants localStorage with `addInitScript` so it is set before any page
 * script runs, then navigates once. Avoids the goto → evaluate → reload
 * race where Vite's HMR/module-loading can navigate the page between
 * the initial goto and a follow-up `page.evaluate`, destroying the
 * execution context.
 *
 * @param page             Playwright page object
 * @param planFixturePath  Absolute path to an exported plan JSON file
 * @param gameDataSource   The bundled data set the plan belongs to ('nullius'
 *                         or 'kompetenz-seablock'); null is the same as Nullius
 * @param opts             `waitForOpen: false` returns without waiting for the plan
 *                         to open (a test of a load that fails)
 */
export async function loadPlanFixture(
  page: Page,
  planFixturePath: string,
  gameDataSource: 'nullius' | 'kompetenz-seablock' | null = 'nullius',
  opts: { waitForOpen?: boolean } = {},
): Promise<void> {
  await loadPlanObject(page, JSON.parse(fs.readFileSync(planFixturePath, 'utf8')), gameDataSource, opts)
}

/**
 * `loadPlanFixture` for a plan built in the test (that one re-seeds on every navigation; this one does so only without `once`). With `once: true` the seed is written only while there is no plan
 * list yet, so a reload keeps the plans imported or edited since instead of showing the seed again.
 */
export async function loadPlanObject(
  page: Page,
  plan: object,
  gameDataSource: 'nullius' | 'kompetenz-seablock' | null = 'nullius',
  opts: { waitForOpen?: boolean; once?: boolean } = {},
): Promise<void> {
  const dataSet = gameDataSource ?? 'nullius'
  await page.addInitScript(
    ({ listKey, listJson, bodyKey, bodyJson, once }) => {
      if (once && (localStorage.getItem(listKey) !== null || localStorage.getItem(bodyKey) !== null)) return
      localStorage.setItem(listKey, listJson)
      localStorage.setItem(bodyKey, bodyJson)
    },
    {
      listKey: PLAN_LIST_KEY,
      listJson: JSON.stringify({
        lastPlanId: FIXTURE_PLAN_ID,
        plans: [{ id: FIXTURE_PLAN_ID, name: 'Plan 1', dataSet, updatedAt: '2026-01-01T00:00:00.000Z' }],
      }),
      bodyKey: planKey(FIXTURE_PLAN_ID),
      bodyJson: JSON.stringify(plan),
      once: opts.once === true,
    },
  )
  await page.goto('./')
  if (opts.waitForOpen !== false) await expectPlanOpen(page)
}

/** The plan the last tab opened, as saved in localStorage (parsed JSON); throws unless it belongs to `sourceId`. */
export async function readActivePlan(page: Page, sourceId: string): Promise<unknown> {
  return page.evaluate(
    ({ listKey, keyPrefix, dataSet }) => {
      const list = JSON.parse(localStorage.getItem(listKey)!) as { lastPlanId: string | null; plans: { id: string; dataSet: string | null }[] }
      const entry = list.plans.find(p => p.id === list.lastPlanId)
      if (!entry || entry.dataSet !== dataSet) throw new Error(`The plan last opened is not a plan of ${dataSet}`)
      return JSON.parse(localStorage.getItem(keyPrefix + entry.id)!)
    },
    { listKey: PLAN_LIST_KEY, keyPrefix: planKey(''), dataSet: normalizeDatasetId(sourceId) },
  )
}
