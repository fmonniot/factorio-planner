# CLAUDE.md — Factorio Planner

Conventions and quirks for agents working in this repository. This file holds
rules; how the system works lives in [spec/](spec/), how to use it lives in [README.md](README.md) and
[docs/](docs/user-guide.md), and how to build and contribute lives in
[CONTRIBUTING.md](CONTRIBUTING.md).

---

## What this project is

A browser-based production planner for Factorio 2.0, built Nullius-first but data-driven (Nullius and Seablock data sets are bundled). Given desired output rates, it solves the production chain — recipes, intermediates, raw inputs, machine counts, power — with a linear program. No backend; everything runs client-side.

→ [spec/overview.md](spec/overview.md) for the product overview, the Layout section of [CONTRIBUTING.md](CONTRIBUTING.md#layout) for the repository map, [spec/tech-stack.md](spec/tech-stack.md) and `package.json` for libraries and versions.

**Quirks worth knowing:**
- `vite.config.ts` and `vitest.config.ts` are **separate files**. The `test` key causes a TypeScript error in `UserConfigExport`, so test config lives exclusively in `vitest.config.ts`.
- `vitest.config.ts` runs the `threads` pool (faster than the default forks; `vmThreads` breaks tests) and defines three projects: `dom` (`src/components/**/*.test.tsx`, happy-dom), `node` (`src/**/*.test.ts`) and `scripts` (`scripts/__tests__/`).
- Tailwind CSS v4 uses `@import "tailwindcss"` in CSS (`src/index.css`), not `@tailwind` directives.

---

## Commands

```sh
npm run dev        # start Vite dev server
npm run build      # type-check + bundle; postbuild runs scripts/build-icons.mjs (WebP + PNG optimisation in dist/)
npm run build:bundle # the same without the type-check (the CI e2e shards use it; the `build` job type-checks)
npm run preview    # serve the production build
npm run tauri dev  # desktop wrapper (src-tauri/) around the dev server; `npm run tauri build` makes the installer. Needs Rust; see [CONTRIBUTING.md](CONTRIBUTING.md#desktop-app)
npm run lint       # ESLint
npm run lint:docs  # broken relative links / repo paths in Markdown
npm run data-info  # rewrite public/data/*/info.json from the game-data.json bundles after an export or patch
npm run contract   # regenerate contract/ (snapshot JSON Schema + fixtures) after changing src/snapshot/, the solver or the Seablock export
npm test           # unit + e2e (test:unit then test:e2e)
npm run test:unit  # Vitest, all projects, once
npm run test:watch # Vitest in watch mode
npm run test:e2e   # builds, then Playwright against dist/ served by vite preview (it starts the server itself)
npm run test:e2e:dev # Playwright against the dev server, no build
```

To see what the solver does with an exported plan (rows, left-over items, imports, the imports its connections replaced, warnings, connection flows, served lists) without writing a throwaway script, run `node scripts/inspect-plan.mjs <plan.json> --block <name>`; `--pin`, `--drop`, `--sourcing`, `--leftover-off`, `--area-sourcing`, `--area-import-off`, `--area-off` and `--no-area` ask what-if questions, `--list` names the blocks and `--help` has the rest. It reads the data set from the plan's stamp.

`node scripts/time-sources-model.mjs <plan.json>` times the Sources model's inputs on a plan at block and at area scope (counts and milliseconds only; `--synthetic-areas N` splits a block that has no areas).

The in-game viewer's bridge is a separate Rust workspace in `bridge/` (CI: `.github/workflows/bridge.yml`):

```sh
cd bridge
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test         # reads the shared fixtures in contract/datagrams/; loopback UDP and WebSocket, no Factorio
cargo run -p factorio-planner-bridge -- --help   # the binary: --game-port, --bridge-port, --origin
```

On a fresh checkout, run `npx playwright install chromium` before the e2e tests.

The in-game viewer mod's Lua tests are separate from `npm test`: run `mod/setup-lua.sh` once (private Lua 5.2 tree in the gitignored `mod/.lua/`, nothing installed system-wide), then `.lua/bin/busted` and `.lua/bin/luacheck .` from `mod/` — see [mod/README.md](mod/README.md).

CI (`.github/workflows/test.yml`) runs lint, doc-link check, unit, e2e and build on every pull request.

To regenerate game data, follow [docs/dev/exporting-game-data.md](docs/dev/exporting-game-data.md).

---

## Type system

**`src/data/schema.ts` is the single source of truth for all game data and plan types.**

- All types are derived with `z.output<typeof FooSchema>` — never hand-written.
- `src/data/types.ts` re-exports the game/plan types from `schema.ts` and adds the transient solver types (`SolvedNode`, `SolverResult`, …) that have no Zod schema.
- Downstream code imports from `src/data/types.ts`.
- Do **not** cast with `as GameData` / `as AppState` in application code — the Zod output type IS the TypeScript type.

---

## Tests

- Unit tests live beside the source as `*.test.ts` / `*.test.tsx`; build-script tests live in `scripts/__tests__/`; Playwright specs in `e2e/`.
- **Synthetic cases** in [spec/test-synthetic.md](spec/test-synthetic.md) are the ground truth for solver behaviour. They are automated in `src/solver/synthetic.test.ts`; update the spec and that test together when a synthetic-case value changes. They stay on synthetic fixtures; real-data solver invariants live in `src/solver/index.integration.test.ts`.
- **Fixture hygiene:** fixture factory functions must return a fresh object each call (a new literal or `structuredClone(...)`). Shared mutable fixtures cause hard-to-diagnose test ordering bugs.
- **Vitest API:** the message goes on `expect(value, 'message')`, not `expect(value).toBe(true, 'message')` — the latter is a TypeScript error.
- **No real network in unit tests:** `src/test-setup.ts` (the `dom` and `node` projects; `scripts/__tests__/` has no setup file and keeps the real `fetch`) replaces `fetch` with one that answers 404, so a component that fetches (the data sets' `info.json`) never reaches a server. A test that needs an answer stubs its own with `vi.stubGlobal('fetch', …)`; one that needs a real `fetch` (say, against a loopback server) must restore it first.
- **A test that fails is never re-run until it passes.** Load is what exposes a race, so a failure under the parallel run is a finding: run the test alone and, for an e2e test, with `--repeat-each` at a higher worker count (Playwright's `--trace=retain-on-failure` keeps the trace; for a unit test use `npx vitest run <file> -t <name>` and the failure output), fix the cause (an auto-waiting assertion on the state, not a fixed wait or a retry), or, when it cannot be fixed in the task at hand, record it as an item in [initiatives/backlog.md](initiatives/backlog.md) with its test name, the worker count and the trace or failure output. Never skip it silently, and never keep a list of "known flakes" outside the repo.
- **Testing preference:** when a plan includes validation steps, prefer Playwright e2e tests (in `e2e/`) over manual browser checks. Fall back to manual testing only when the scenario cannot be automated.

---

## Spec documents

Read these before making decisions that affect core behaviour:

| File | Contents |
|---|---|
| [spec/overview.md](spec/overview.md) | What the planner is, scope, principles |
| [spec/tech-stack.md](spec/tech-stack.md) | Technology choices, rationale, CI and deploy |
| [spec/solver.md](spec/solver.md) | LP formulation, solver pipeline, warnings, machine metrics |
| [spec/data-model.md](spec/data-model.md) | Field-level game-data and plan-state model |
| [spec/test-synthetic.md](spec/test-synthetic.md) | 30 synthetic cases with full derivations — ground truth for the solver |
| [spec/ui.md](spec/ui.md) | The production-table UI as it is today |
| [spec/in-game-viewer-protocol.md](spec/in-game-viewer-protocol.md) | In-game viewer wire protocol: planner to bridge (WebSocket), bridge to mod (UDP) |
| [initiatives/README.md](initiatives/README.md) | Index of active and archived initiatives |
| [initiatives/backlog.md](initiatives/backlog.md) | Planned and possible work, known bugs |

---

## Documentation layout

Four locations, four purposes: `README.md` and `docs/` for players, `CONTRIBUTING.md` and `docs/dev/` for contributors, `spec/` for how the system works, `initiatives/` for work in flight. Follow these rules when adding or editing docs:

0. **README and `docs/` are for players.** [README.md](README.md) is a short, friendly introduction and quick start for end users: no repository paths, no commands for contributors, no feature-by-feature reference. Detailed player-facing guides live in [docs/](docs/user-guide.md) (the [user guide](docs/user-guide.md), the [in-game viewer](docs/in-game-viewer.md) and the [desktop app](docs/desktop-app.md)). Write them in plain language, by task, and link to `spec/ui.md` for exhaustive detail rather than copying it. Contributor material (setup, tests, the [game-data export recipe](docs/dev/exporting-game-data.md)) goes in [CONTRIBUTING.md](CONTRIBUTING.md) and `docs/dev/`, never in the README.

1. **`spec/` is timeless.** Files there describe how the system currently works. No phase markers, no ticket numbers, no `[ ]/[~]/[x]` checklists. If a fact changes, the file changes; old behaviour is not preserved.

2. **`initiatives/` is time-bound.** Anything with a status, a ticket list, or a "we plan to do X" framing belongs here. Small items go in [initiatives/backlog.md](initiatives/backlog.md); an item that grows a design doc becomes its own folder, linked from the backlog.

3. **Status badge on every active initiative.** The first non-heading line of an initiative's primary doc is one of:
   - `Status: Active` — work in progress
   - `Status: Future` — design exists, no implementation yet
   - `Status: Blocked — <reason>` — waiting on external work
   - `Status: Shipped` — optional once archived (the location already implies it)

4. **When an initiative ships, move the folder to `initiatives/archive/`.** Run `git mv initiatives/<name> initiatives/archive/<name>` and fix in-folder references to the old path so the link check stays green. Don't otherwise rewrite the documents; setting `Status: Shipped` is optional.

5. **Update `initiatives/README.md` whenever a folder is added, archived, or its status changes.** The README is the only initiative index; nothing else should claim that role.

6. **CLAUDE.md does not duplicate `spec/`, the README or CONTRIBUTING.** It points to them for tech stack, data model, solver behaviour, repository layout and the export recipe — never restates them.

---

## Spec maintenance

After changing source files, update the relevant docs so that a new session can read this file + `spec/` and work without traversing the codebase.

| What changed | What to update |
|---|---|
| Solver algorithm (`src/solver/`) | [spec/solver.md](spec/solver.md); [spec/test-synthetic.md](spec/test-synthetic.md) if expected synthetic-case values changed |
| Data model (`src/data/schema.ts`, `types.ts`) | [spec/data-model.md](spec/data-model.md) |
| UI behaviour or layout (`src/components/`) | [spec/ui.md](spec/ui.md); [docs/user-guide.md](docs/user-guide.md) if it matters to a player; the README only if the quick start changes |
| Top-level or `src/` directory added/removed/renamed | [Layout](CONTRIBUTING.md#layout) in CONTRIBUTING.md (directory level only; individual files are not listed) |
| Technology or tooling change | [spec/tech-stack.md](spec/tech-stack.md); Commands section in this file; [CONTRIBUTING.md](CONTRIBUTING.md) |
| In-game viewer or desktop app setup, downloads or install steps | [docs/in-game-viewer.md](docs/in-game-viewer.md), [docs/desktop-app.md](docs/desktop-app.md) |
| Backlog item done | Remove it from [initiatives/backlog.md](initiatives/backlog.md) (or update its `[~]` note) |
| Initiative shipped | `git mv initiatives/<name> initiatives/archive/<name>`, fix in-folder paths, update [initiatives/README.md](initiatives/README.md) |
| New synthetic case added | [spec/test-synthetic.md](spec/test-synthetic.md) |
