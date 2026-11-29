# Plans first: the plan is the only thing the player picks

Status: Shipped

Today a plan lives inside a game data set: to open a plan of another game the player first switches the data set in the workspace menu, then picks the plan from that data set's list. That follows the implementation (a data set must be loaded before its plans can be shown) but not the player's view, where a plan is "my Seablock base" and the game data is a detail of it. [PR #451](https://github.com/fmonniot/factorio-planner/pull/451) tried to add a "no plan open" screen and ran into this: the editor has to cope with game data and no plan, a plan with no game data yet, and a placeholder block hidden behind a screen.

This initiative makes the plan the primitive. A plan records the data set it was made for, opening a plan loads that data set, and the data set is only chosen once, when the plan is created.

## Decisions (2026-11-28)

- **Several uploads.** Uploaded game data files are kept side by side, each one used by the plans made for it. Uploading a file no longer deletes the plans of an earlier upload.
- **First visit opens the empty library.** No "Plan 1" is created on a first visit; the player starts from **New plan**, which asks which game the plan is for.
- **Later visits reopen the last plan.** The library is one click away from the workspace menu. (This keeps today's "the active plan is restored on the next visit".)
- **Storage first.** The single plan list lands before the UI changes, so the new UI is built once, against the final layout, rather than against per-data-set indexes and again later.

## The model

- **A plan is a data set plus its content.** The plan list's entry becomes `{ id, name, dataSet, updatedAt }`, where `dataSet` is the normalised source id (`nullius`, `kompetenz-seablock`, `custom:<filename>#<fingerprint>`). The plan body is the `AppState` it is today.
- **The plan drives the game data, not the other way round.** Today `initAppStatePersistence` subscribes to the game data store and activates that data set's plan list. After this initiative, opening a plan asks for its data set; the game data store loads it if it is not the one already loaded, and the plan is swapped in once it is.
- **The editor exists only with a plan and its game data.** The app has two views: the plan library and the editor. The editor mounts once a plan and its data set are both loaded, so every editor component can assume both. The "Load game data to begin" table, the `DataSetPicker` on the empty table, the placeholder block and most of `guardActive`'s checks go away.
- **The data set is fixed for the life of a plan.** Moving a plan to another data set is an export and an import (which runs the unknown-ids check), not an in-place switch. A bundled data set updated in a new release keeps its id, so its plans follow the new version, as today.

## Storage

Today (see [spec/data-model.md](../../../spec/data-model.md#app-state-persisted)): one index per data set, `factorio-planner:plan-index:<sourceId>`, plans at `factorio-planner:plan:<sourceId>/<planId>`, the chosen bundled data set in `factorio-planner:game-data-source` (`WorkspaceMenu.tsx`), and one upload in IndexedDB (`factorio-planner` database, `game-data` store, key `custom`).

After:

- **`factorio-planner:plans`** holds `{ lastPlanId: string | null, plans: PlanEntry[] }`, `PlanEntry` being `{ id, name, dataSet, updatedAt }`. The list order is the library and menu order. `lastPlanId` is the plan the last tab opened, which a new tab reopens; each tab still keeps its own open plan.
- **`factorio-planner:plan:<planId>`** holds the `AppState`. Plan ids are `crypto.randomUUID()`, so dropping the source id from the key cannot collide.
- **Uploads** live in the `game-data` IndexedDB store keyed by their normalised source id, `{ json, filename, uploadedAt }`. Uploading a file whose name and mod set give an existing source id replaces its content, which is how a player refreshes a mod's export for every plan that uses it.
- **An upload no plan uses is deleted** when the last plan using it is deleted. Until then the **New plan** dialog offers it next to the bundled data sets.
- **`factorio-planner:game-data-source`** is no longer needed: the last plan says which data set to load.

**Migration**, once, at startup, before anything reads the list:

1. Every `plan-index:<sourceId>` is merged into the new list, bundled data sets first in `SERVER_DATASETS` order, then the upload's, each in its own list order. Each plan key is copied to `plan:<planId>`, and only then is the old key removed. `updatedAt` starts as the migration time.
2. The old single-plan keys, `app-state:<sourceId>`, become a plan each, as the lazy migration does today; it moves here and stops depending on which data set is activated.
3. The oldest key, `factorio-planner:app-state`, carries no data set. It becomes a plan of the data set named by `game-data-source` if there is one, else a plan whose data set is unknown, which asks "Which game is this plan for?" when opened (the same question as an unstamped import, below).
4. The IndexedDB `custom` entry is re-keyed under its source id (database version 1 to 2).
5. `lastPlanId` is the active plan of the data set named by `game-data-source` (or of the upload, when that key is absent), so the player lands where they left off.
6. `:corrupt` keys are moved under the new names the same way; a plan or index that cannot be read is quarantined as today.

**Several tabs.** There is one index to merge instead of one per data set, and the `storage` event listens to that key only. The current rules hold: the stored list, order and names win, each tab keeps its own open plan, and a tab whose plan was deleted elsewhere moves to the next plan (else to the library). Two tabs can now have plans of different data sets open, since each tab loads its own game data.

## The player's view

- **Plan library** (the landing view when no plan is open): one row per plan with its name, a data-set badge (Nullius, Seablock or the uploaded file name, with the version as the data-set picker shows it) and when it was last edited. Actions: **New plan** and **Import plan…**, plus rename, duplicate, export and delete on each row. With no plan at all it shows only the two actions and a sentence saying what a plan is.
- **New plan** asks which game the plan is for: the bundled data sets (the `DataSetPicker` from #450, moved here), the uploads already stored, and **Upload game data…**. Picking one creates "Plan N" and opens it.
- **Workspace menu** becomes a plan switcher: the plans, each with its data-set badge, then **All plans** (the library), the plan tiles (New, Rename, Duplicate, Delete), the in-game viewer, default machines, export and import. The **Game data** radio group goes away.
- **Opening a plan of another data set** shows "Loading Seablock…" in place of the editor. A failed load shows the error with **Retry** and **All plans**, and leaves the other plans alone.
- **A plan whose upload is gone** (IndexedDB cleared or blocked) opens on a screen that says which file it needs and offers **Upload file…**. A file whose source id does not match is refused with the reason, since it would open the plan against other game data.
- **Deleting the open plan** opens the next plan, else the previous one, else the library. This is what #451 was after, without a no-plan state inside the editor.
- **The in-game viewer** sends nothing while the library is shown, so the game keeps the last plan it was given (as #451 did).

## Import follows the file's stamp

Today an import is checked against whatever data set is loaded, and a stamp naming another one gives `import-data-set-mismatch`. After:

- A stamp naming a bundled data set, or an upload that is stored, imports into that data set and opens the plan.
- A stamp naming an upload that is not stored asks for the file, with the same check as a plan whose upload is gone.
- A file without a stamp (or with a malformed one) asks which game the plan is for.
- The unknown-ids check runs against the plan's own data set and keeps its wording. "The loaded game data changed; pick the file again." goes away, since an import no longer depends on what is loaded.

The [share by URL](../../share-by-url/plan.md) design says its import uses "the same data-set check as a file import"; it gets this behaviour for free.

## Phases

Each phase is one pull request, with its spec, README and e2e updates.

### Phase 1 — one plan list

- [x] `PlanIndexSchema` and `PlanEntrySchema` in `src/data/schema.ts` for the new shape; `parsePlanIndex` reads it.
- [x] Migration (above) in `src/store/persistence.ts`, with unit tests for every old layout, including a failed copy and a quota error mid-migration.
- [x] Plan actions (new, switch, rename, duplicate, delete, import) on the single list; `plansStore` holds the whole list.
- [x] No visible change yet: the workspace menu's Plans section shows the loaded data set's plans (the list filtered by `dataSet`), and the data-set radio group still drives loading.
- [x] `updatedAt` written by the autosave.
- [x] Specs: [data-model.md](../../../spec/data-model.md#app-state-persisted) (storage, migration, several tabs) and [ui.md](../../../spec/ui.md#game-data-set) (storage paragraph).

### Phase 2 — several uploads

- [x] IndexedDB helpers move out of `WorkspaceMenu.tsx` into a store module; the store is keyed by source id (database version 2, re-keying `custom`).
- [x] `removeCustomPlans` goes away: uploading a file adds an upload, it does not replace the others. An upload is deleted with the last plan using it, rechecked against the stored list so another tab's new plan is not orphaned.
- [x] Re-uploading a file with an existing source id replaces its content.
- [x] The Game data group lists every stored upload.
- [x] Specs: ui.md "Game data set" (the "Only one upload exists at a time" paragraph goes), data-model.md.

### Phase 3 — the plan loads its game data

- [x] `openPlan(planId)`: load the plan's data set if it is not loaded, then swap in the plan. The mount-time auto-load in `useGameDataSource` becomes "open `lastPlanId`" (`openStartPlan`) and leaves the menu.
- [x] The persistence's subscription to the game data store goes; nothing activates a data set except opening a plan.
- [x] The workspace menu lists every plan with its data-set badge; the Game data group goes. **New plan** asks which game (bundled, stored uploads, upload).
- [x] Loading, failed-load and missing-upload states in place of the editor (and the "which game is this plan for?" state of a plan with no data set).
- [x] `factorio-planner:game-data-source` is no longer read or written (only the migration of older layouts reads it, and the key is left in storage).
- [x] Specs: ui.md "Startup", "Plans", "Workspace menu", "Game data set"; README "Using the planner".
  - First visit: the empty-table `DataSetPicker` and its "Load game data to begin" text stay until phase 4; its list became the shared `DataSetChoice`, which the New plan dialog also uses. A pick there creates "Plan 1" and opens it.

### Phase 4 — library and editor

- [x] Two views: the library when no plan is open, the editor when a plan and its data set are loaded (`useAppView`, `FactoryShell`). The editor's components drop their "no game data" branches (`useGameData()` throws without data); the empty-table `DataSetPicker` and "Load game data to begin" are gone.
- [x] Library as described above; first visit lands on it with no plan.
  - Rows show the name, a badge with the game (and the bundled set's mod version when known) and the last edit; no block count, no icon. Row actions: open, rename, duplicate, export, delete; New plan and Import plan… in the header.
  - Import plan… from the library asks "Which game is the plan for?" after the file is picked, loads that data set, then runs the existing check (a pick that differs from the stamp gets the existing mismatch warning). Phase 5 replaces this question with stamp routing.
  - Rename and Delete dialogs are pinned to the plan they were opened for and close when it leaves the list (the backlog bug is fixed).
- [x] Deleting the last plan, or the open plan with no neighbour, opens the library. `activePlanId` (per tab) is `null` in the library, and the autosave writes nothing there. A tab whose list another tab emptied lands there too; a reload in the library reopens the last plan (entering it never writes `lastPlanId`).
- [x] **All plans** in the workspace menu (the trigger reads "All plans" in the library; the opening screens that can fail carry the button too).
- [x] The in-game viewer sends nothing while the library is shown.
- [x] Specs: ui.md (a new "Plan library" section; "Startup" and the empty-table text in the production table section), data-model.md, README.

### Phase 5 — import follows the stamp

- [x] Import routing by stamp (above); unstamped files and plans of unknown data set ask which game.
  - The plan's data set is read into a scratch value (`readDataSet`, `src/store/planImport.ts`) instead of being loaded; nothing loaded changes until `openPlan` swaps the plan in. The same flow serves the editor and the library.
  - An upload stamp matches by exact id (file name and fingerprint); one that is not stored asks for the file with the missing-upload screen's check (`UploadFilePrompt`, `storeNeededUpload`).
  - The hook has `checking`, `needs-file` and `choose-game` states before the warning.
- [x] `import-data-set-mismatch` and the "loaded game data changed" refusal go, with `loadDataSetForImport`, `guardActive` and `dataSetMismatchMessage`.
- [x] Specs: ui.md "Export and import plan", data-model.md, README.

## Tests

- Unit: the migration (each old layout, partial failures), the merged list across tabs, upload clean-up racing another tab, `openPlan` when the load fails or is superseded by a second open.
- e2e: `plans.spec.ts`, `startup-data-sets.spec.ts` (formerly `game-data-source.spec.ts`), `game-data-switch.spec.ts`, `plan-import.spec.ts` and `app-menu.spec.ts` change with the phases. New cases: first visit lands on the empty library; New plan on Seablock then on Nullius, switching between them from the menu; two uploads each with a plan, reload, both open; deleting the last plan returns to the library and survives a reload; importing a Seablock-stamped file while a Nullius plan is open; a plan whose upload was removed asks for the file; a stored layout from the previous version migrates (seeded `localStorage` in the spec).

## What happens to PR #451

Close it in favour of this initiative. Phase 4 takes its goal (deleting the last plan leaves no plan open, survives a reload, several tabs follow) and its e2e cases; `NoPlanScreen` is replaced by the library, and the placeholder block it hid is not needed once the editor only mounts with a plan.

## Resolved

- **Memory when switching data sets.** Keep nothing, add no cache. Measured in node on Seablock (3.5 MB Nullius, 4.8 MB Seablock of JSON): about 22-26 ms for `importGameData` and 26-40 ms for the validation parse, the latter paid only on upload, not when reopening a plan. Switching back costs one fetch (the HTTP cache) or one IndexedDB read plus the parse, behind a "Loading …" screen; holding a `GameData` per set would roughly double memory to save a fraction of a second. `status` drops the old `GameData` when it moves to `loading`.

## Open questions

- **Library details.** Whether rows show more than name, badge and last edit (block count, the first block's product icon) can wait for phase 4.
