# Contributing

Thanks for helping with Factorio Planner. This page gets you from a fresh checkout to a tested change. If you only want to *use* the planner, see the [README](README.md) and the [user guide](docs/user-guide.md).

Using an AI coding agent? Point it at [CLAUDE.md](CLAUDE.md), which holds the conventions it must follow. Everything below applies to agents too.

## What is where

| You want to… | Read |
|---|---|
| Understand what the product is and is not | [spec/overview.md](spec/overview.md) |
| Understand the solver | [spec/solver.md](spec/solver.md) and the 30 worked cases in [spec/test-synthetic.md](spec/test-synthetic.md) |
| Find the code for something | [Layout](#layout) |
| Know how a screen is meant to behave | [spec/ui.md](spec/ui.md) |
| See the data formats | [spec/data-model.md](spec/data-model.md) |
| Know why we chose a library or tool | [spec/tech-stack.md](spec/tech-stack.md) |
| Pick something to work on | [initiatives/backlog.md](initiatives/backlog.md) |
| Regenerate or add game data | [docs/dev/exporting-game-data.md](docs/dev/exporting-game-data.md) |

The stack is React, TypeScript, Vite, Zustand, Zod and Tailwind. Everything runs client-side; there is no backend.

## Layout

Directory by directory. File names are descriptive and each directory is small enough to browse, so this stops at the directory level; to find something finer, search the code.

| Path | What it holds |
|---|---|
| `src/main.tsx` | Entry point: wires persistence and the debounced auto-solve, then mounts the UI |
| `src/solver/` | The linear-program solver: builds a block's flow matrix, solves it, resolves connections between blocks and areas. Start at `index.ts`; the design is in [spec/solver.md](spec/solver.md) |
| `src/data/` | `schema.ts` (Zod schemas, the source of truth for all types), game-data loading, research-horizon and machine/module rules |
| `src/store/` | Zustand stores: the plan, game data, uploads (IndexedDB), the solve result, the plan list, UI state, persistence |
| `src/components/` | The React UI. `factory/` has the plan library, production table, summary panel and the side panel; the rest are shared pickers, menus, dialogs and the tooltip layer |
| `src/viewer/` | The planner's side of the in-game viewer: the connection to the bridge and its troubleshooting steps |
| `src/snapshot/` | The snapshot sent to the in-game viewer: its schema and the projection from a plan and its solve |
| `src/desktop/` | The desktop app's self-update as the page sees it |
| `src/utils/`, `src/test/` | Small helpers, and shared test fixtures and fakes |
| `public/data/` | The bundled game data sets, `nullius/` and `kompetenz-seablock/`, each with `game-data.json`, `info.json` and `icons/` |
| `scripts/` | Node scripts: the game-data export and its patch modes ([exporting game data](docs/dev/exporting-game-data.md)), icon optimisation, the contract generator, the doc-link check and developer tools. Tests in `scripts/__tests__/` |
| `e2e/` | Playwright specs, with plan fixtures in `e2e/fixtures/` and helpers in `e2e/support/` |
| `contract/` | Generated and checked in: the snapshot's JSON Schema, fixtures and wire-protocol datagrams that the Lua and Rust tests read. Regenerate with `npm run contract` |
| `bridge/` | The in-game viewer's bridge, a Rust workspace (`lib/` the library, `bin/` the executable) |
| `mod/` | The in-game viewer's Factorio mod, in Lua ([mod/README.md](mod/README.md)) |
| `src-tauri/` | The desktop app wrapper (Tauri 2), which runs the bridge in-process |
| `spec/` | How the system works today |
| `initiatives/` | The backlog, work in flight and the archive of finished work |
| `docs/` | Player guides, and contributor reference in `docs/dev/` |
| `.github/workflows/` | CI (tests, mod, bridge, desktop) and the release and deploy workflows |

## Set up

You need **Node.js 22** (the version CI uses) or newer.

```sh
npm install
npx playwright install chromium   # once, for the end-to-end tests
npm run dev                        # start the dev server
```

## Everyday commands

```sh
npm run dev           # dev server
npm run lint          # ESLint
npm run lint:docs     # broken relative links and repo paths in Markdown
npm run test:unit     # Vitest, all projects, once
npm run test:watch    # Vitest in watch mode
npm run test:e2e      # builds, then Playwright against dist/ (starts its own server)
npm run test:e2e:dev  # Playwright against the dev server, no build
npm test              # unit + e2e
npm run build         # type-check + production bundle + icon optimisation
npm run build:bundle  # the same without the type-check (what CI's e2e shards use)
npm run preview       # serve the production build
```

CI (`.github/workflows/test.yml`) runs lint, the doc-link check, unit tests, e2e tests and the build on every pull request.

### Handy developer tools

- `node scripts/inspect-plan.mjs <plan.json> --block <name>` solves an exported plan with the app's solver and prints one block's rows, leftovers, imports, warnings and connection flows. `--list` names the blocks, `--help` shows the what-if flags.
- `node scripts/time-sources-model.mjs <plan.json>` times the Sources model on a plan.
- `npm run data-info` rewrites each bundle's `info.json` after a game-data export or patch.
- `npm run contract` regenerates `contract/` after changing `src/snapshot/`, the solver or the Seablock export.

## Writing and running tests

- Unit tests sit beside the code as `*.test.ts` / `*.test.tsx`. Build-script tests are in `scripts/__tests__/`; Playwright specs are in `e2e/`.
- Solver behaviour is pinned by the [synthetic cases](spec/test-synthetic.md), automated in `src/solver/synthetic.test.ts`. Change a case's expected value in both places together.
- Prefer a Playwright test over a manual browser check when you want to show a UI change works.
- **Never re-run a failing test until it passes.** A failure under the parallel run is a finding: run it alone (for e2e, with `--repeat-each` and more workers), fix the cause with an auto-waiting assertion instead of a fixed wait or retry, or record it in the [backlog](initiatives/backlog.md) with the test name and trace.
- Unit tests get a `fetch` that always answers 404 (`src/test-setup.ts`); stub your own with `vi.stubGlobal('fetch', …)` if a test needs an answer.

More conventions (type system, fixture hygiene, Vitest quirks) are in [CLAUDE.md](CLAUDE.md).

## Keep the docs in step

When you change behaviour, change the docs in the same pull request:

| You changed | Update |
|---|---|
| The solver | [spec/solver.md](spec/solver.md), and [spec/test-synthetic.md](spec/test-synthetic.md) if a case's value moved |
| The data model (`src/data/schema.ts`) | [spec/data-model.md](spec/data-model.md) |
| Something users see or click | [spec/ui.md](spec/ui.md), and [docs/user-guide.md](docs/user-guide.md) if it matters to a player |
| A top-level directory | [Layout](#layout) |
| Tooling or technology | [spec/tech-stack.md](spec/tech-stack.md) and this page |
| A backlog item | Remove it from [initiatives/backlog.md](initiatives/backlog.md) |

`spec/` describes how the system works *today*, with no plans or checklists. Anything with a status ("we plan to…") belongs in `initiatives/`; see [initiatives/README.md](initiatives/README.md). `npm run lint:docs` catches broken links.

## In-game viewer pieces

The in-game viewer has three parts besides the planner. Players use prebuilt downloads; contributors build them here.

**The bridge** (`bridge/`, Rust). You need [rustup](https://rustup.rs/); it installs the Rust version `rust-toolchain.toml` pins the first time you run `cargo` in the checkout.

```sh
cd bridge
cargo build --release
./target/release/factorio-planner-bridge --help
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test        # shared fixtures in contract/datagrams/; loopback UDP and WebSocket, no Factorio
```

**The mod** (`mod/`, Lua 5.2). To try it from a checkout, symlink the folder into Factorio's mods directory under the name `factorio-planner-viewer`:

```sh
ln -s "$PWD/mod" "$HOME/.factorio/mods/factorio-planner-viewer"   # Linux; see docs/in-game-viewer.md for other systems
```

The pure Lua modules have their own tests, run apart from `npm test`:

```sh
mod/setup-lua.sh                 # once: a private Lua 5.2 tree in the gitignored mod/.lua/
cd mod && .lua/bin/busted && .lua/bin/luacheck .
```

CI cannot start Factorio, so the parts that touch the game are checked by hand with [mod/CHECKLIST.md](mod/CHECKLIST.md). See [mod/README.md](mod/README.md) for the layout.

**The wire formats** between planner, bridge and mod are in [spec/in-game-viewer-protocol.md](spec/in-game-viewer-protocol.md). After changing the snapshot schema, the solver or the Seablock export, run `npm run contract`.

## Desktop app

The desktop app is a [Tauri](https://tauri.app) window (`src-tauri/`) around the same site, running the bridge in-process. You need a Rust toolchain (the one in `bridge/` works) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system, for example the WebKitGTK packages on Linux.

```sh
npm run tauri dev    # the dev server in a native window, with hot reload
npm run tauri build  # npm run build, then the app and its installer under src-tauri/target/release/bundle/
```

The self-update and release flow are described in [spec/tech-stack.md](spec/tech-stack.md).

## Sending a change

1. Branch from `main`.
2. Make the change with tests and doc updates.
3. Run `npm run lint`, `npm run lint:docs` and `npm run test:unit`, plus `npm run test:e2e` when you touched the UI.
4. Open a pull request describing what changed and why. CI runs lint, the doc-link check, unit and e2e tests and the build on every pull request.
