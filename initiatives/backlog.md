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

## Integrations

- [ ] **In-game viewer local end-to-end script.** A script that runs a real game with the real bridge and checks: a full snapshot arrives right after a save load on a fresh socket, a transfer started while the game is paused completes after unpausing, and the timing of `send_udp`. Not for CI (it needs Factorio). Only worth doing if automating the in-game mod becomes necessary; the manual `mod/CHECKLIST.md` covers it today. Source: the local end-to-end script in [Phase 5](archive/in-game-viewer/plan.md#phase-5--end-to-end-and-release).
- [ ] **In-game viewer: let the OS pick the UDP ports (Factorio 2.1.25).** Factorio 2.1.25 logs the address and port of every bound UDP socket, and accepts `--port 0`, `--bind ADDRESS:0` and `--enable-lua-udp 0` to let the system pick a free port. Investigate whether the bridge can use this instead of fixed ports (`--game-port` and the mod's UDP port): the bridge or the player would read the bound port from the game log, and the bridge's own sockets could bind to port 0 too. Check whether the log line is stable enough to parse, how the mod and the bridge learn the port before the first datagram, and what the [protocol](../spec/in-game-viewer-protocol.md) and the README's setup steps would change. Source: the Factorio 2.1.25 changelog.
- [ ] **In-game viewer menu in the desktop app.** When the planner runs as the desktop app, the "In-game viewer" menu should not mention the bridge: the bridge is built into the app and always on, so the menu has nothing to set up there. Hide the bridge steps and status in that case and keep them in the browser build.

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

## Build and tooling

- [ ] **Let Dependabot move the Rust toolchain; drop the MSRV pins.** This is an app, so nothing needs to build on an old compiler, yet `rust-version` (1.90 in `bridge/Cargo.toml`, 1.94 in `src-tauri/Cargo.toml`) holds crates back: Cargo's resolver skips a release that needs a newer Rust, so a Cargo update never arrives while its npm counterpart does (`tauri` 2.13 against `@tauri-apps/api` 2.13, which broke a release build). Dependabot cannot edit `rust-version` or workflow env vars, but its `rust-toolchain` ecosystem bumps the `channel` of a `rust-toolchain.toml`. To do: (1) add a root `rust-toolchain.toml` (`channel = "1.98.1"`, components `clippy` and `rustfmt`) and a `rust-toolchain` entry in `.github/dependabot.yml`; (2) make `bridge.yml`, `desktop.yml` and `release-viewer.yml` install the toolchain from that file through `rustup` (`dtolnay/rust-toolchain` does not read it) and delete their `RUST_TOOLCHAIN` env vars and the "bump together" comments; (3) remove `rust-version` from `bridge/Cargo.toml` and `src-tauri/Cargo.toml`, and the `msrv` jobs and `MSRV` env vars of `bridge.yml` and `desktop.yml`, so the resolver limits itself to the pinned toolchain; (4) update `spec/tech-stack.md` (the Checks bullets) and the README; (5) check that `cargo update` in both crates still resolves and that the Dependabot toolchain pull request runs clippy with the new version. An npm package can still land a few days before the toolchain pull request that unlocks its crate; `scripts/tauri-versions.js`'s test fails that pull request until then. The standalone bridge binary was the one reason for an MSRV on `bridge/`; check that nothing documents a minimum Rust version for building it before removing it.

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
