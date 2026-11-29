# Backlog

Single list of planned and possible work. When an item grows a design doc,
promote it to its own folder under `initiatives/` and link it here. The
initiative's folder then holds all of its state: the items it covers leave
this list, which keeps work without an initiative and follow-ups to one. Shipped
initiatives are indexed in [README.md](README.md); smaller shipped items are
in `git log`. For the timeless system specification, see [../spec/](../spec/).

Markers: `[ ]` not started · `[~]` partly done (the item says what is missing)

---

## Bugs


- [ ] **Modals have no dialog semantics.** `Modal.tsx` has no `role="dialog"`, `aria-modal` or `aria-labelledby`, and focus neither moves into a modal nor stays inside it. Applies to every modal, the New plan dialog included.

## Tests and CI

- [ ] **Flaky and slow tests.** The suite is about 6,100 unit tests and 612 e2e tests in 96 specs, and under the default parallel load a different handful of e2e tests fail on every full run (`in-game-viewer`, `narrow-screens`, `contrast`, `area-matrix`, `block-graph-matrix`, `source-rule-marker`, `startup-data-sets`, `recipe-drag-stability`, `area-partners`), as does the `blockGraphLayout` 120-block timing test; each passes alone. Reproduced on an 8-core laptop only at 12 to 16 workers (the default 4 did not fail in two full runs, and the `blockGraphLayout` timing test was fixed by #465): the `in-game-viewer` failures (19 of 306 runs at 12 workers, all in the 160-odd viewer tests) came from the bridge address's Save button, whose click shrinks the flyout from under the pointer so that its 200 ms close timer outran a loaded test, and three `plan-import` tests (Seablock-stamped imports) waited 5 s for a data set to load. Both are fixed, and a full run at 16 workers went from 4 failures to 612 passed, 1 skipped, 0 failed. The other viewer races (the 300 ms rebuild debounce, bridge connection) did not show up in those traces and are not otherwise checked. The other eight named specs (`narrow-screens`, `contrast`, `area-matrix`, `block-graph-matrix`, `source-rule-marker`, `startup-data-sets`, `recipe-drag-stability`, `area-partners`) did not fail in 3 repeats at 12 workers or in the full runs, on a small sample; if one fails, record it here with its trace. Agents and people re-run them and move on, and the list of "known flakes" they pass around (in run prompts and notes, not in the repo) keeps growing. Fix the causes instead of re-running, and make the suite faster, since load is both what exposes the races and what makes a full run take most of an hour on a laptop. Measure before and after (wall-clock of `npm run test:unit` and of a full `E2E_SERVER=dev npm run test:e2e`, and the number of failures over a few repeated runs).
  - [~] *Speed up the e2e suite:* find where the time goes (per-spec and per-test durations, the 3.5-4.8 MB data sets parsed in every test, `selectDataset`/upload helpers that go through the UI when a seeded `localStorage` plan or a stored upload would do, the dev server's on-demand transforms versus `vite preview`, worker count against cores) and cut it: seed state instead of clicking to it, share setup that is read-only, move checks that need no browser into unit tests, split or drop specs that cover the same path twice. Keep the coverage: say in the PR what each removed or moved test is still covered by.
    - Done (long tail only): measured on an 8-core laptop with `E2E_SERVER=dev` and the default 4 workers. Baseline: 612 tests, 3.8 min wall-clock, 0 failures, median test 1.2 s, summed test time 876 s, effective parallelism about 3.9. The "most of an hour" above was not reproduced in that run. The 18 fixed waits add up to about 8 s; the real tail was the planner's 5 s reconnect back-off (`PLANNER_RETRY_MS`), which eight in-game-viewer tests waited out (70.8 s of that spec's 107.8 s). They now run on Playwright's fake clock (`page.clock.install()`, then `fastForward(5_000)` once the badge says "No bridge" and the bridge is back; the 5 s constant itself is pinned to the wire fixture by `src/viewer/protocol.test.ts`, so these tests prove only that the retry fires within 5 s, not that it waits that long). Negative-check waits in the viewer spec became a flush barrier (a "Send to Factorio" snapshot arrives after every frame sent earlier, followed by a quiet window for frames sent later) where an ordered signal exists, and a named `QUIET_MS` where none does; `plan-import` holds the data-set response behind a gate until Cancel; `tech-tree` waits two frames (`e2e/support/frames.ts`); `startup-data-sets` fails its two settled waits in 500 ms. `nulliusJson()` costs milliseconds (14 calls), so it was left alone.
    - Measured after: wall-clock 3.0 min and 2.7 min in two full runs (611 passed, 1 skipped, 0 failures), summed test time 692 s and 640 s, median test 1.0 s and 0.9 s. Spec totals, baseline then the two runs: in-game-viewer 107.8, 39.9, 37.8 s; plan-import 42.5, 25.8, 25.0 s; startup-data-sets 35.6, 34.6, 29.7 s; tech-tree 22.9, 21.9, 20.4 s; item-sourcing 17.2, 13.1, 12.1 s; plan-library 16.2, 10.4, 9.9 s. The unchanged `narrow-screens` also fell from 20.2 to 13.2 and 12.7 s, so part of the gain is run-to-run machine noise, not these edits. The viewer spec alone with `--repeat-each=5`: 55 s against 131 s on `main` at 4 workers, 53 s against 98 s at 6 workers.
    - Load limit: with `--repeat-each=5` and 8 or 12 workers on 8 cores the viewer spec times out (30 s, a click the page keeps intercepting while it re-renders), 9 to 11 failures of 165 against 1 on `main`. Which tests failed is not recorded: the kept traces were overwritten by later runs, so it is not known whether any is one of the eight fake-clock tests. Removing the idle waits packs the work tighter, so the machine is overcommitted sooner; at 4 and 6 workers there were none. Rerun with `--trace=retain-on-failure` and name the tests before raising the worker count. Worth a look under "Stop re-running by habit".
    - Remains: seed `localStorage`/IndexedDB instead of clicking in `plan-import`, `plan-horizon`, `startup-data-sets` and `tech-tree`, move browser-free checks into unit tests, merge specs that cover the same path, and compare worker counts for the whole suite (the whole suite is throughput-bound by many 1-2 s tests dominated by page load and data-set parse; `vite preview` against the dev server is also untried).
  - [ ] *Speed up the unit suite:* the same measurement for Vitest (the slowest files, repeated game-data imports and `localStorage`/IndexedDB fakes rebuilt per test, projects `dom`/`node`/`scripts` and their environment start-up) and fix the biggest costs.
  - [ ] *Stop re-running by habit:* once the above lands, say in [CLAUDE.md](../CLAUDE.md) what to do with a test that fails under load (fix it, or record it in this backlog with its trace) and that a failing test is never re-run until it passes, in the `backlog-task` skill and the `task-implementer` agent too, so a flaky test cannot sit in the suite unrecorded.

## Sharing

- [ ] **Share a plan by URL.** Encode a plan in a link so it can be shared without exchanging a file; import would open it as a new plan, with the same data-set check as a file import. Size measurements and a proposed design are in [share-by-url/](share-by-url/plan.md).

## Integrations

- [ ] **In-game viewer local end-to-end script.** A script that runs a real game with the real bridge and checks: a full snapshot arrives right after a save load on a fresh socket, a transfer started while the game is paused completes after unpausing, and the timing of `send_udp`. Not for CI (it needs Factorio). Only worth doing if automating the in-game mod becomes necessary; the manual `mod/CHECKLIST.md` covers it today. Source: the local end-to-end script in [Phase 5](archive/in-game-viewer/plan.md#phase-5--end-to-end-and-release).
- [ ] **In-game viewer: let the OS pick the UDP ports (Factorio 2.1.25).** Factorio 2.1.25 logs the address and port of every bound UDP socket, and accepts `--port 0`, `--bind ADDRESS:0` and `--enable-lua-udp 0` to let the system pick a free port. Investigate whether the bridge can use this instead of fixed ports (`--game-port` and the mod's UDP port): the bridge or the player would read the bound port from the game log, and the bridge's own sockets could bind to port 0 too. Check whether the log line is stable enough to parse, how the mod and the bridge learn the port before the first datagram, and what the [protocol](../spec/in-game-viewer-protocol.md) and the README's setup steps would change. Source: the Factorio 2.1.25 changelog.

## Desktop app

- [ ] **Desktop installers in the release.** `release-viewer.yml` attaches the mod and the bridge to a release; add the Tauri bundles (`.dmg`, `.msi`, `.AppImage`), which need a build per platform and, to avoid the system's unsigned-app warnings, signing certificates. `tauri.conf.json` takes the app's version from `package.json` (`0.0.0` in the tree), so the job must stamp the tag's version there before `tauri build`, as `scripts/package-viewer-mod.sh` does for the mod; otherwise every installer reports the same version and Windows Installer will not treat a newer MSI as an upgrade.
- [ ] **Save dialog for Export plan in the desktop app.** The wrapper saves exports to the downloads folder without telling the user; a native "Save as" would need `tauri-plugin-dialog` and a small branch in `WorkspaceMenu.tsx`.

## Planning features

- [ ] **Mining productivity research.** Extraction rows use the drill's base mining speed. Mining productivity research and a drill's base `effect_receiver` are ignored.
- [ ] **Wind turbines and other `electric-energy-interface` generators.** Seablock's `wind-turbine-2` (15 kW) and Nullius' wind turbines and Stirling engines are `electric-energy-interface` entities whose output is set by script (wind, altitude, heat). Decide an average per entity and export them as generation recipes.
- [ ] **Burnt results of fuels.** A fuel with a `burnt_result` is never offered. Model the burnt item as an output of the burner row.
- [ ] **Fluid-burning non-crafting machines.** Drills and pumps with a `burns_fluid` source are exported as `fluid-burner` but have no UI or tests.
- [ ] **Heat-powered crafting machines.** Crafting machines with a heat energy source are not tied to the `power:heat` item.
- [ ] **Fusion and Space Age generators.** Fusion reactors and generators, lightning attractors and per-surface solar power are not exported; neither bundle has them.
- [ ] **Optimization mode.** Minimize machines or power through the LP objective. Two real plans show the objective matters more than the unit: the solver leaves rows at zero and lets an unwanted output pile up. The options (machines, priced surplus, required rows) and the measurements are in [surplus-aware-objective/](surplus-aware-objective/plan.md).

## Data sets

- [ ] **A way out of the needs-file dialog.** Importing a plan stamped with an upload asks for that very file (the match is on the exact upload id, name included). A player who has the same mod set stored under another file name (say `game-data (1).json` against the stamped `game-data.json`) can only upload the right-named file or Cancel; the dialog offers neither "use the stored upload" nor a way back to the which-game question. Offer one: use that stored upload, or a "Choose another game" escape to the question.
- [ ] **Icon layers with 0 < `tint` alpha < 1 are composited as opaque.** `compositeIconLayers` ignores a fractional tint alpha, so such layers are drawn too strongly (565 items, 588 recipes, 119 fluids and 24 technologies in the Seablock dump). Fixing it changes the `nullius-ethylene` golden (layer 0 has alpha 0.7) and needs a re-export of the affected icons.
- [ ] **More bundled data sets.** Nullius and Seablock are bundled. Candidates: vanilla Factorio 2.0.

## Phone support

- [ ] **Touch alternatives for right-click menus.** The row, product, block tab and connection menus open on right-click only; add a long-press or a visible "..." button.
- [ ] **Touch drag-and-drop.** Row and block-tab reordering relies on mouse drag events and has no touch path.
- [ ] **Hover-only UI on touch.** `IconButton` tooltips and `useHoverPopup` popups appear on hover and focus only; make them reachable on tap.
- [ ] **Enlarge small touch targets.** `ReorderCell`, the expand chevron, colour swatches and the add-product button are under 24px.
- [ ] **Sticky Recipe column.** Keep the Recipe column visible while the table scrolls sideways on narrow screens.
- [ ] **Recipe picker detail panel below `xl`.** The hover detail panel floats beside the picker and is hidden below 1280px, so on tablets and narrow windows hovering a recipe shows nothing; show it under the grid or in a bottom sheet (and on tap for touch).
- [ ] **Short viewports.** A collapsible summary strip when the viewport is short (landscape phones).
- [ ] **Playwright touch/mobile project.** Run a subset of the e2e suite with touch emulation.

## Nullius

Items that need a Nullius game to check or regenerate. Nullius is not the priority right now, so they are parked here.

- [ ] **Script-driven and non-burning heat and steam sources.** Nullius geothermal reactors (void, 10 / 25 / 60 MW), thermal tanks (electric, heat storage), solar collectors (void, 150-600 W, bonus 0.1) and electric or non-burning-fluid boilers (none in the bundles) are skipped by `scripts/power.js`. Decide an average output per entity, as for wind turbines.
- [ ] **Nullius bundle: re-dump and patch.** One re-dump unlocks every item below; nothing in them can start without it. Switch to the Nullius mod set (the bundle is stamped nullius 2.0.4; the only dump came from 2.0.3 and the local mod is 2.0.12, so the patches refuse the current dump), run `factorio --dump-data` and `factorio --dump-prototype-locale` (the latter also writes `recipe-category-locale.json`), then the patch modes of `scripts/build-game-data.js` (see the README, *Exporting game data*), in this order. Today `public/data/nullius/game-data.json` has no `technologies`, `startingRecipes`, `categoryNames`, temperatures or fuel data.
  - [ ] *Technologies* (`--patch-technologies --output public/data/nullius/game-data.json`): research cost and technology icons; until then the horizon button is hidden for Nullius. Check that recipes unlocked only by scripts are acceptable as outside every horizon. The same patch must also write `placeResult` (Nullius needs it for machine gating; 63 of its 136 machines have no same-id item).
  - [ ] *Names* (`--patch-names`): the bundle's names contain Factorio placeholders (12 items, 12 recipes, e.g. `bob-storage-tank-2` shows `__ENTITY__storage-tank__ 2`). Run it with a dump and mod list matching the bundle's mod set, then empty the Nullius list in `scripts/__tests__/bundle-names.test.js`.
  - [ ] *Extraction* (`--patch-extraction`): the bundle has no mining or offshore-pump recipes yet, so its ores have no producer.
  - [ ] *Icons*: patch modes do not rewrite item icons. Check the dump for layers with tint alpha 0 (light layers, see `spec/tech-stack.md`), do a full icon export into a scratch directory and copy back only those.
  - [ ] *Category names* (`--patch-category-names`): the Seablock bundle has `categoryNames`, but the game and its mods name almost no crafting category (1 of 169), so check how many Nullius defines; if it is also few, derive a label from the machines that craft the category instead.
  - [ ] *Fuel* (`--patch-fuel`): its 2 burner furnaces are hidden and a burner without fuel data keeps its ⚡ draw, so nothing changes until then. It also fills the fluid `fuelValueKj` and the `fluid-burner` machines (combustion chambers, chimneys), whose rows keep ⚡ today; fluid-burning crafting machines are modelled and the Seablock bundle has the data.
  - [ ] *Temperatures* (`--patch-temperatures`): Nullius steam temperatures cannot be checked until the bundle has power and temperature data.
  - [ ] *Power* (`--patch-power`): `scripts/power.js` handles the Nullius prototypes (script-placed turbine generators: `nullius-energy` → 1 / 2.5 / 6 MW; solar panels at 70 %) and will also export `nullius-reactor` (burner, `nullius-nuclear`, 50 MW, bonus 0.5), skipping the void and electric reactors. Then check in the app: the generators' names, whether the backup / standard / exhaust variants (identical numbers, different priority) should collapse to one, and the turbine and generator row counts for a 10 MW goal.
  - [ ] *Additional crafting categories* (`--patch-additional-categories`): first check whether Nullius uses `additional_categories` at all; if it does not, nothing changes.
  - [ ] *Module categories* (`--patch-module-categories`): until then the bundle accepts every module category and `module-not-allowed` only reports effect misfits.
  - [ ] *Machine drain* (`--patch-machine-drain`) and *beacon energy* (`--patch-beacon-energy`): until then only the 8 Nullius machines without an explicit drain, and all 19 beacons (no fields), are under-reported and a row's power leaves the beacons out. The Seablock bundle is patched; Nullius needs a dump matching the bundle's mod set, which we do not have (the mod-set check refuses the local one).
