# Technology Stack

Exact versions live in [package.json](../package.json) and are kept current by Dependabot; this file records the choices and why, not version numbers.

---

## Frontend Framework: React + TypeScript

**Why React:** The UI is a tree of interactive components (production table rows, popovers, modals). React's component model maps well to that, and its ecosystem (tooling, state libraries, testing) is mature. TypeScript is mandatory — the data model has enough shape complexity that type errors at compile time are essential.

**Why not Svelte/Vue/Solid:** No strong reason against them. React is chosen for ecosystem breadth and to avoid exotic constraints, not as a rejection of alternatives.

---

## State Management: Zustand

**Why Zustand:** The application state has two layers:
1. **Plan state** — blocks, goals, recipe nodes, machine selections. Needs JSON serialization.
2. **Solver result** — derived, transient, recomputed after every plan change.

Zustand's minimal API handles both without boilerplate. Redux Toolkit is viable but heavier than needed.

**Undo/redo:** The block store keeps one history timeline across all blocks with `undo` / `redo` actions, driven by the top bar buttons and the shortcuts Ctrl/Cmd+Z (undo) and Ctrl+Shift+Z, Cmd+Shift+Z and Ctrl+Y (redo). The solver result is not part of the history — it is recomputed after any change.

---

## Schema validation: Zod

Game data and persisted plan state are parsed at load time and on plan import against the Zod schemas in `src/data/schema.ts`; TypeScript types are derived from them. Invalid game data surfaces a structured `GameDataLoadError`.

---

## Solver: Pure TypeScript, Client-Side

The solver runs entirely in the browser with no server round-trip. This keeps the app fully static and ensures it works offline.

**LP engine:** [`javascript-lp-solver`](https://www.npmjs.com/package/javascript-lp-solver) — a pure-JS simplex implementation. The solver builds an elastic LP per block: hard constraints on goals, slack-extended constraints on intermediates, equality constraints for pinned recipes. Problems are small (< 200 variables for any realistic plan), so performance is not a concern. See [solver.md](solver.md) for the formulation.

**No WASM.** If profiling later shows the solver is slow for very large modded plans, it can be moved to a Web Worker with a message-passing interface.

**Inspecting a solved plan.** `scripts/inspect-plan.mjs` solves an exported plan with this solver and describes one block (`src/solver/inspect.ts`: rows, left-over items, imports, the imports its connections replaced (approximate for a block in a loop), warnings, connection flows, served lists, each area's rules and per-area figures, with what-if edits). Like `npm run contract`, it loads the TypeScript through Vite's `ssrLoadModule`, so it needs no build step and no extra dependency. It is developer tooling; the app does not import it.

---

## Styling: Tailwind CSS

Tailwind's utility classes enable fast iteration without maintaining a parallel CSS file. The design is information-dense, and Tailwind's spacing/color system handles that well.

Component library: none. The production table, popovers, modals and the item picker are custom components. So is the technology tree: hand-written pan/zoom (`src/utils/viewTransform.ts`) and column layout (`src/data/techTree.ts`), with no graph-layout library. The block graph is the same: a layered layout (`src/utils/blockGraphLayout.ts`) and SVG edges fitted to the modal, no scrolling.

---

## Build Tooling: Vite

Fast dev server with HMR, native ESM, and simple configuration. `vite.config.ts` pins the dev server to port 4000 (the bridge's default allowed origin relies on it; the e2e suite starts its own `vite preview` of the built `dist/` on a random port instead, see `playwright.config.ts`), sets `base: '/factorio-planner/'` for production builds (the GitHub Pages path) splits the production bundle into cached chunks (React, the LP solver library, the vendor rest and `src/solver/`; the tech tree and Factory overview modals are loaded on first use through `src/components/lazyModals.ts`, so the build stays under Vite's 500 kB chunk warning) and adds a dev-server middleware that converts icon PNGs to WebP on request (re-converting when a PNG changes on disk), mirroring the production build.

`npm run build` type-checks (`tsc -b`), bundles with Vite, then runs `postbuild` → `scripts/build-icons.mjs`, which writes WebP siblings and optimised PNGs for the icons under `dist/data` (using `sharp`). Encoded icons are cached in `.cache/icons` (override with `ICON_CACHE_DIR`) by a hash of the source PNG and the encoder settings, so an unchanged icon is copied instead of re-encoded; entries no icon maps to are pruned after each run.

---

## Testing

Vitest runs on the `threads` pool (faster than the default forked processes, since no test needs a process of its own) and has three projects (see `vitest.config.ts`): `dom` (component tests under `src/components/`, happy-dom; `src/test-setup-dom.ts` adds the jest-dom matchers to this project only, `src/test-setup.ts` stubs `fetch` in `dom` and `node`), `node` (store, solver and data tests under `src/`), and `scripts` (synthetic pixel and golden-image tests for the icon compositor under `scripts/__tests__/`). The in-game viewer's contract (`src/snapshot/`, checked in as `contract/`) is generated by `npm run contract` (`scripts/build-snapshot-contract.mjs`, which loads the TypeScript through Vite) and tested in the `node` project; `ajv` (a dev dependency, draft 2020-12) validates the fixtures against the generated JSON Schema independently of Zod.

| Layer | Tool | Scope |
|---|---|---|
| Solver unit tests | Vitest (`node`) | LP construction, slack and surplus reporting, pins, byproduct consumers, effects and machine metrics |
| Store / data tests | Vitest (`node`) | Store actions, persistence and migration, schema parsing |
| Integration | Vitest (`node`) | Loading the committed Nullius `game-data.json` against the schema; solver invariants on that real data (`src/solver/index.integration.test.ts`) |
| Component tests | React Testing Library + Vitest (`dom`) | Item picker, recipe row interactions, modal flows, goal CRUD |
| Build scripts | Vitest (`scripts`) | Icon layer compositing (synthetic pixel checks and golden images) |
| E2E | Playwright | Full plan creation flows against the production build served by `vite preview` under the `/factorio-planner/` base path (Nullius data); `npm run test:e2e:dev` runs them against the dev server. A spec whose subject is not the upload or the plan list seeds them (`loadPlanObject` in `e2e/support/loadPlan.ts` for a plan, the `seededUpload` option of `e2e/support/seededUpload.ts` for a game data file) instead of clicking to them; the tests of the upload dialog and of the library stay on the UI |

The synthetic cases in [test-synthetic.md](test-synthetic.md) are the reference values for the solver; they are automated in `src/solver/synthetic.test.ts`. They stay on synthetic fixtures so a re-export cannot break it, while `src/solver/index.integration.test.ts` asserts invariants (finite non-negative flows, positive machine counts, mass balance, a machine for every recipe category) on the real export and may need updating when the data is re-exported.

---

## Data Pipeline

Game data is bundled with the app under `public/data/<dataset>/` (Nullius and Seablock are committed). The pipeline runs `factorio --dump-data` (no GUI needed) to emit `data-raw-dump.json`, then a Node script post-processes it into the `GameData` shape the app expects. The command-line recipe is in the README ("Exporting game data").

**Build script** (`scripts/build-game-data.js`): reads the raw dump, walks the Factorio and mods directories for icons, resolves names (`scripts/locale.js`: the game's `<type>-locale.json` files from `--dump-prototype-locale` first, then the merged mod locale map with placeholder expansion), classifies machines, exports beacons, and writes `game-data.json` plus icons to the paths given by `--output` and `--icons-out` (defaulting to `public/data/nullius/`). Technology icons go to `icons/technology/` (capped at 128 px) so they cannot collide with item icons of the same id. Layered icons are composited by `scripts/icon-compositor.js` with `sharp`. Layers are composited in order with normal alpha. A layer whose tint alpha is 0 (a Factorio light or highlight layer) instead adds its tinted colour to the layers below and keeps their alpha; light falling on fully transparent pixels is dropped, so light layers with no normal layer resolved yield no icon. A tint alpha between 0 and 1 is treated as 1. `adm-zip` reads zipped mods. `scripts/icon-color.js` sets `Item.iconColor` (mean icon colour, used for a new block's default colour). `scripts/place-results.js` sets `Item.placeResult` (prototype `place_result`) on the items that place an exported machine or beacon; the research horizon uses it to gate machines and beacons.

**Bundled and uploaded data.** Opening a plan loads its game data set; a first visit lands on the empty plan library and loads nothing until a plan is made (its New plan dialog offers the bundled data sets and "Upload game data…"). Uploaded files are stored in IndexedDB, keyed by source id, several side by side. The plans are kept in localStorage as one list of every plan plus one key per plan; the top-bar workspace menu lists all of them, each with its game, and opening one swaps the loaded data set and the plan on screen.

---

## In-game viewer bridge: Rust

The bridge that carries snapshots from the planner to the Factorio mod is a Rust Cargo workspace in `bridge/`, kept apart from the Node toolchain (its own CI workflow, `bridge.yml`, and its own Dependabot entry). It holds two crates. `bridge-lib` is the library: the wire protocol and the session logic, plus the server that wires them to sockets. `Bridge` does no I/O and reads no clock: it takes the time and the datagrams as arguments and returns the datagrams to send, so tests run hours of protocol time without sleeping; a small `Driver` connects it to a `Transport`. `factorio-planner-bridge` (`bridge/bin/`) is the executable, a thin `main` over the library's `cli` (flags: `--game-port` 34198, `--bridge-port` 34199, repeatable `--origin`; hand-parsed, no argument-parsing crate) and `server` modules.

There is no async runtime. The server is a few threads and one channel: an acceptor and one thread per planner connection (WebSocket handshake, then frames in and queued messages out), a thread reading the UDP socket, and the one session thread that owns the `Bridge` and its clock and sleeps until the next timer or event. Everything binds to `127.0.0.1`, the `Origin` header is checked during the handshake, compared exactly after lower-casing and dropping the scheme's default port (HTTP 403 for an origin outside the list; no wildcard or suffix match; a client with no `Origin`, which a browser page never is, is let in), the frame limit is `MAX_FRAME_BYTES` so that `too-large` can be answered, and nothing is written to disk. The server is bounded: at most 32 connections (handshakes included), 64 queued messages per planner (a planner that falls further behind is dropped, so a frozen tab cannot hold memory or the session thread), and a failed `accept` backs off. The WebSocket is `tungstenite` (default features off, only `handshake`): a synchronous implementation with no runtime, no TLS and a small dependency tree (`http`, `httparse`, `sha1`, `rand`, `data-encoding`, `bytes`), where an async stack such as `tokio-tungstenite` would pull in a runtime for a loop that has one planner and one mod. The other dependencies are `serde` and `serde_json`, for the planner-facing JSON messages; the snapshot stays opaque bytes. The crates declare their minimum Rust version in `bridge/Cargo.toml` (`rust-version`).

Tests are `cargo test`: the shared fixtures in `contract/datagrams/` (the same files the Lua tests read), a manual-clock suite for the state table, a fake mod on loopback UDP that loses datagrams the way the game does, and the server driven by a real loopback WebSocket client against that fake mod (`Origin`, frame limits, the connection and outbox caps, error messages, status, a planner reconnect, a bridge restart, a taken port; these run in real time and take about 5 s). `cargo fmt --check` (`bridge/rustfmt.toml`) and `cargo clippy --all-targets -- -D warnings` gate every pull request.

---

## In-game viewer mod: Lua

The Factorio mod (`mod/`, Factorio 2.0.77, Lua 5.2) is split into pure modules in `mod/lib/` (no `game`, `script` or `storage`) and thin glue that touches the game API (`control.lua`, `scripts/`, `settings.lua`, `locale/`). The pure modules are tested with busted and linted with luacheck, both from a private Lua 5.2 tree that `mod/setup-lua.sh` builds into the gitignored `mod/.lua/` from pinned versions (nothing is installed system-wide); the specs read the shared fixtures in `contract/`. CI cannot run the game, so the glue is covered by a spec against a fake runtime and by the manual `mod/CHECKLIST.md`. See [mod/README.md](../mod/README.md).

---

## Shared contract: `contract/`

The three sides of the viewer (planner, bridge, mod) agree through checked-in, generated files. `npm run contract` (`scripts/build-snapshot-contract.mjs`) writes `contract/snapshot.schema.json` (JSON Schema from the Zod schema in `src/snapshot/schema.ts`), `contract/fixtures/` (snapshots solved from the bundled Seablock export) and `contract/datagrams/` (wire-protocol messages, malformed inputs and delivery cases cut from those fixtures). Vitest fails while any of them differs from a fresh generation, and `ajv` validates the fixtures against the schema independently of Zod. The Lua and Rust tests read the same files. The wire protocol is in [in-game-viewer-protocol.md](in-game-viewer-protocol.md).

The Playwright specs for the viewer run against `e2e/support/fakeBridge.ts`, a WebSocket server built on the `ws` dev dependency that speaks the planner-facing wire format.

---

## Desktop wrapper: Tauri

`src-tauri/` wraps the built site in a native window with Tauri 2 (a system webview, not a bundled browser: WebView2, WKWebView or WebKitGTK). It is an ordinary Cargo package, outside the `bridge/` workspace, so the Node and bridge jobs do not build it. The web build stays the product: the wrapper adds no planner code and the planner calls three app commands (saving an export through the native dialog, and checking for and installing an update) and reads one plain global (see In-game viewer below), so a change to the site needs nothing here.

- **One build, two bases.** The site is built with base `/factorio-planner/` for GitHub Pages. The Tauri CLI sets `TAURI_ENV_PLATFORM` while it runs `beforeBuildCommand` (`npm run build`), and `vite.config.ts` then builds with base `/`, which is where the app serves it, into `dist-desktop/` rather than `dist/`. `scripts/build-icons.mjs` follows the same variable. Keeping the folders apart means a desktop build never leaves `dist/` with the wrong base for `npm run preview` or the e2e suite. The app code already goes through `import.meta.env.BASE_URL` for data and icons.
- **Saving and importing.** The window is declared in `tauri.conf.json`, and `src-tauri/src/lib.rs` adds to it the bridge's state (below) and the save command. Export plan does not use a download: in the app `savePlanFile` (`src/components/planFiles.ts`) calls the `save_plan_file` command, which shows the native "Save as" dialog (suggesting the file name in the downloads folder, with a .json filter) and writes the file itself; cancelling saves nothing and says nothing, and a write failure comes back as text for the "Plan action failed" dialog. The command is `async` because the blocking dialog must not run on the main thread. A name without any extension gets `.json` appended (GTK and portal dialogs do not add the filter's); an extension of any kind is kept. Import needs no host support: a file input works in all three webviews.
- **System webview floor.** The bundle runs on whatever engine the system has, so it must meet Vite's default build target (Safari 16.4, Chrome 111) and the planner's `structuredClone` (Safari 15.4). `bundle.macOS.minimumSystemVersion` is therefore 13.3, the first macOS that ships Safari 16.4; on an older system macOS refuses to open the app instead of showing a blank window. Windows' WebView2 is an evergreen Chromium. Linux packages cannot state such a floor: the app needs WebKitGTK 2.40 or newer, which current distributions ship.
- **Version.** `tauri.conf.json` reads the app's version from `package.json`, so the bundles, the macOS About box and the MSI product version share one source. It is `0.0.0` in the tree; `release-viewer.yml` overrides it with the tag's version (`tauri build --config` with a file holding `{"version":"X.Y.Z"}`, which also switches on the update bundles, see Installers) so the installers differ per release.
- **Storage.** Plans live in the webview's own localStorage and IndexedDB, apart from any browser's; Export plan and Import move them.
- **Permissions.** The window's capability (`capabilities/default.json`) grants three permissions, `allow-save-plan-file`, `allow-check-for-update` and `allow-install-update`, defined through an app manifest in `build.rs` (which turns the permission check on for every app command), and not even `core:default`, so the host refuses every other IPC command the page could send, including all of the updater plugin's own (`updater:*` is never granted, so the page cannot change an endpoint or install anything but what the app found); add only what a feature needs; the in-game viewer's bridge needs none, since the page reaches it over a WebSocket and not through IPC. `tauri-plugin-dialog` is used from Rust only, so the page gets no dialog or file-system permission. The page loads no remote content, so the CSP is left unset for now.
- **Checks.** `desktop.yml` runs `cargo fmt --check`, `cargo clippy` and `cargo test --lib` (the bridge host's tests and `write_plan`'s) on Linux against a placeholder `dist-desktop/`, and `cargo check` on the `rust-version` that `src-tauri/Cargo.toml` declares. No test drives the window; CI on pull requests does not build the installers.
- **Installers.** When a (non-pre-)release is published, the `desktop` job of `release-viewer.yml` builds one installer per platform on its own runner and attaches it as `factorio-planner_<version>_<platform>.<ext>`: an `.AppImage` (Linux x86-64), a `.dmg` (macOS Apple silicon) and an `.msi` (Windows x86-64). They are unsigned, because the project pays for no certificate or developer account: the macOS app only carries an ad-hoc signature (`APPLE_SIGNING_IDENTITY=-`), which Apple silicon needs to run it at all, and Gatekeeper and SmartScreen still warn on first launch (README, Desktop app).
- **Update bundles.** The same job also makes what the app's updater installs, signed with a minisign key (the updater's own trust chain, apart from the operating system's): the `--config` file that carries the version also sets `bundle.createUpdaterArtifacts`, so a `tauri build` on a checkout makes no signatures and needs no key. The key is the `TAURI_SIGNING_PRIVATE_KEY` secret (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) of the GitHub environment `release`, which the `desktop` job declares and no other job or branch workflow can read; the job fails before building when it is empty. The public key is `plugins.updater.pubkey` in `tauri.conf.json` (the CLI refuses to sign without it), with the one endpoint, `releases/latest/download/latest.json`. Per platform the job attaches the update bundle and its `.sig`: the tarred app as `factorio-planner_<version>_macos-arm64.app.tar.gz` (macOS builds `--bundles app,dmg`; the `.dmg` stays the first-install download and has no signature), and the `.AppImage` and `.msi` themselves with their `.sig`. A fourth job, `manifest` (`needs: desktop`, so it runs only when all three platforms succeeded), runs `scripts/build-update-manifest.mjs` over the release's body, publication date and `.sig` files and uploads `latest.json` last: the version, and per updater platform key (`darwin-aarch64`, `linux-x86_64`, `windows-x86_64`) the signature and the URL of the asset under the release's tag. The manifest is pure data from `scripts/update-manifest.js`, which has a test beside the other build scripts'. Until the manifest job ends, a release that is already "latest" answers 404 for `latest.json`, which the updater treats as no update.
- **Self-update.** `src-tauri/src/update.rs` registers `tauri-plugin-updater` (public key and the one endpoint from `tauri.conf.json`; `requireSignedVersion` is on, so the version announced by the manifest must equal the one inside the bundle's signature, which stops a manifest from pairing a newer number with an older signed bundle) and two app commands. `check_for_update` asks the endpoint and answers `{kind: "upToDate"}`, `{kind: "available", version, notes, date}` or `{kind: "failed", message, detail}`; a failed check is a value, with a line on stderr, so the page chooses how loud to be. It keeps the update it found in managed state. `install_update(onProgress)` takes no URL and no version: it installs only that stored update, streams `{downloaded, total}` on the channel, and restarts the app through `app.restart()` (which raises the exit event first, so the bridge frees its ports; on Windows the MSI installer ends the process itself). A failed install comes back as `{message, detail}`: the app running from a mounted disk image, a translocated copy or any read-only place gets the sentence that names the fix (move it to the Applications folder, then open it again), a network error says the download failed, anything else says the update could not be installed, with the cause as the detail. One install runs at a time. A debug build never asks the real endpoint (its version is not a release's, and it would offer to replace a development binary): it checks only against `FACTORIO_PLANNER_UPDATE_URL`, which replaces the endpoint (plain `http` is allowed in a debug build), and says "up to date" without it. A release build has no override. The planner's side is `src/desktop/updates.ts` (a state machine over a two-method bridge, with the automatic check) and `src/components/UpdatesMenu.tsx`; Playwright specs (`e2e/desktop-update.spec.ts`) run the planner against a fake `__TAURI_INTERNALS__`. The commands are covered by Rust unit tests for the pure parts (the wire shapes, the error wording, the location check, the install lock); no test drives a real update. That is a manual run: build the app at a lower version in debug (`tauri build --debug --bundles app`) under another product name and identifier, so the real app and its plans are untouched, with `bundle.createUpdaterArtifacts` on and a throwaway key (`tauri signer generate`) whose public key replaces `plugins.updater.pubkey` through `--config`; build the same app at a higher version for the update bundle; serve a `latest.json` and that bundle from a small server on 127.0.0.1; start the old app with `FACTORIO_PLANNER_UPDATE_URL` pointing at the server, by its real path (on macOS the app refuses to update when a folder above it is a symlink, and the system's temp directory is one); and choose Check for updates. Serving the bundle with one byte changed shows the signature refuse it. It proves the commands, the dialog, the replacement and the restart. It does not prove the real endpoint, the real key or the release's asset names, which only a real release does.

The app also hosts the in-game viewer's bridge, so the viewer needs no second download:

- **In-process bridge.** `src-tauri` depends on the `bridge-lib` crate by path. In `setup` it binds `Server::bind(&Config::default())` (ports 34198 and 34199: the mod's UDP port setting is fixed, so there is no random-port fallback), serves on a thread named `bridge`, and on `RunEvent::Exit` calls the shutdown handle and joins the thread so the ports are free. The bridge lives only while the app is open. Starting is eager, and a bind failure is never fatal: the window opens anyway.
- **Origin.** The `Origin` check stays, because the listener is still a TCP port on `127.0.0.1` that any web page in the user's browser could reach. The default origin list (shared with the standalone bridge) includes `tauri://localhost` (macOS, Linux) and `http://tauri.localhost` (Windows); `https://tauri.localhost` would be needed if `useHttpsScheme` were set. A standalone bridge therefore also serves the app.
- **The window's announcement.** The window is created in `setup` (`"create": false` in `tauri.conf.json`, then `WebviewWindowBuilder::from_config`) with an initialization script that sets `window.__FACTORIO_PLANNER_DESKTOP__ = {"bridge":"running"}` or `{"bridge":{"error":"..."}}`, built with `serde_json`. `src/viewer/desktop.ts` validates it with Zod; it only drives wording (no command to copy, no browser hints). The error text is complete when it arrives, with advice that fits the cause (a port in use, any other bind error, a thread that could not start), because the planner cannot tell them apart. The announcement itself needs no IPC; the only IPC is the three commands (the save command above, and the update commands under Self-update), called through `@tauri-apps/api` (imported on demand, so a browser never loads it) under the capability's three permissions.
- **Port conflict.** If another program, for example a standalone bridge, holds port 34199, the bind fails, the error (with its own advice) goes to the planner through the global and to stderr (no native dialog), and the viewer switch stays off by default. A standalone bridge that holds the port is used as it is, with no 403.

---

## Hosting

Static site. No backend, no database. Deployed to GitHub Pages at `/factorio-planner/`. Plans are stored in localStorage (several per game data set) and can be exported, and imported as new plans, as JSON.

---

## CI and deployment

GitHub Actions, Node 22 (`.github/workflows/`):

- **`test.yml`** runs on every pull request, on pushes to `main` and as a reusable workflow. Three jobs run in parallel: `check` (`npm ci` → lint → doc links → unit tests), `e2e` (four Playwright shards, `--shard=N/4`, each building the site first with `npm run build:bundle`, which is `npm run build` without the type-check that the `build` job already does) and `build` (`npm run build`). `deploy.yml` calls it with `skip_build: true`, as it builds the site itself.
- **`mod.yml`** runs the in-game viewer mod's pure Lua modules on every pull request and push to `main`, as one job: it builds the pinned Lua 5.2 toolchain with `mod/setup-lua.sh` (cached by that script's hash), then runs `luacheck` and `busted` from `mod/`. It is separate from `test.yml`. See [mod/README.md](../mod/README.md).
- **`release-viewer.yml`** runs when a GitHub release is published (or by manual dispatch with an existing tag) and attaches the in-game viewer's downloads, the desktop installers and the updater's bundles and manifest to it (the `desktop` and `manifest` jobs: see Installers and Update bundles under the Tauri wrapper above). The `mod` job runs `scripts/package-viewer-mod.sh` on the tag and uploads `factorio-planner-viewer_<version>.zip`; the version is the tag without its `v`, and the script stamps it into the zip's `info.json`, because Factorio wants the zip name, the folder and `info.json` to agree (`mod/info.json` keeps a development version). The `bridge` matrix builds `factorio-planner-bridge` in release mode with the same pinned `RUST_TOOLCHAIN` as `bridge.yml` for `x86_64-unknown-linux-musl` (static), `aarch64-apple-darwin`, `x86_64-apple-darwin` (cross-built, not run) and `x86_64-pc-windows-msvc` (with `+crt-static`), and uploads `factorio-planner-bridge_<version>_<platform>.tar.gz` (`.zip` on Windows). The binaries are unsigned. `mod.yml` has a `package` job that runs the packaging script and checks the zip layout on every pull request, since the release workflow itself only runs on a release.
- **Caches.** The `e2e` jobs cache `~/.cache/ms-playwright`, keyed on the Playwright version and the runner image version; apt system libraries are installed (`--with-deps`) only on a cache miss, because apt is slow and occasionally takes minutes. The `build` and `e2e` jobs cache `.cache/icons` (see above). Pull requests can only read caches created on `main`, which is why `test.yml` also runs on pushes to `main`.
- **`deploy.yml`** runs when a GitHub release is published (or by manual dispatch): `test.yml` and a `build` job (which uploads `dist/` as the Pages artifact) run in parallel, then `deploy` publishes to GitHub Pages once both pass.
- **`bridge.yml`** runs on every pull request and on pushes to `main`, as two jobs of its own. `rust` runs `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` in `bridge/`; `msrv` runs `cargo test` with the minimum Rust version. Both toolchains are pinned in the workflow (`RUST_TOOLCHAIN` and `MSRV`, installed with `dtolnay/rust-toolchain`), so that a new stable release with a new lint cannot fail unrelated pull requests; `RUST_TOOLCHAIN` is bumped on purpose, and `MSRV` must equal `rust-version` in `bridge/Cargo.toml`. `Swatinem/rust-cache` caches the build.
- **Dependabot** (`.github/dependabot.yml`) opens weekly npm update PRs, grouping React and Vitest packages, and weekly Cargo update PRs for `bridge/` and `src-tauri/`.
- **`dependabot-automerge.yml`** runs on every pull request but acts only when the actor is Dependabot: it runs `gh pr merge --auto --squash`, which asks GitHub to squash-merge the pull request once its required checks pass. The workflow does not wait for CI itself, so the repository needs "Allow auto-merge" turned on and a rule on `main` that requires the CI checks (`lint + unit`, the four `e2e` shards, `build`, the `bridge.yml` jobs and `busted + luacheck (Lua 5.2)`); with no required check, GitHub merges at once.
