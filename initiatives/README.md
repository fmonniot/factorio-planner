# Initiatives

Time-bound work — the backlog, active initiatives, and archived shipped ones.
For timeless reference docs (system-as-it-is), see [../spec/](../spec/).

## Conventions

1. `spec/` is timeless; `initiatives/` is time-bound. Phases, tickets, status
   markers belong here.
2. Small or not-yet-designed work is a line in [backlog.md](backlog.md). Work
   that needs a design doc gets its own folder with a primary design/plan doc,
   linked from the backlog. The folder then holds all of the initiative's state:
   the backlog items it covers move into it, and the backlog keeps only work
   without an initiative and follow-ups to one.
3. The first non-heading line of that doc is `Status: Active | Future | Blocked — <reason>` (`Shipped` is optional once archived).
4. When an initiative ships, run `git mv initiatives/<name> initiatives/archive/<name>`
   and fix in-folder references to the old path. Do not otherwise rewrite the documents.
5. Update this README whenever a folder is added, archived, or changes status.

## Index

| Initiative                  | Status   | Folder                                                 |
|-----------------------------|----------|--------------------------------------------------------|
| Backlog                     | —        | [backlog.md](backlog.md)                               |
| Surplus-aware objective     | Future   | [surplus-aware-objective/](surplus-aware-objective/plan.md) |
| Desktop auto-update         | Active   | [desktop-auto-update/](desktop-auto-update/plan.md)    |
| Plans first: the plan is the only thing the player picks | Shipped | [archive/plans-first/](archive/plans-first/plan.md) |
| One Factory overview: graph, matrix, power and areas | Shipped | [archive/factory-overview/](archive/factory-overview/plan.md) |
| Test suite speed and flakes | Shipped | [archive/test-suite-speed/](archive/test-suite-speed/plan.md) |
| Power across every block | Shipped | [archive/power-overview/](archive/power-overview/plan.md) |
| Less text: facts instead of prose | Shipped | [archive/less-text/](archive/less-text/plan.md) |
| Summary strip: icon actions | Shipped | [archive/summary-strip-icons/](archive/summary-strip-icons/plan.md) |
| Block graph past 6–7 blocks | Shipped | [archive/block-graph-scale/](archive/block-graph-scale/plan.md) |
| Surplus rule: close a loop on purpose | Shipped | [archive/surplus-rule/](archive/surplus-rule/plan.md) |
| Fluid temperatures as first-class items | Shipped | [archive/fluid-temperatures/](archive/fluid-temperatures/plan.md) |
| Sourcing priority: one Sources list per item | Shipped | [archive/sourcing-priority/](archive/sourcing-priority/plan.md) |
| Visual refinement of the main screen | Shipped | [archive/visual-refinement/](archive/visual-refinement/plan.md) |
| Multiple beacon configurations | Shipped | [archive/multiple-beacon-configs/](archive/multiple-beacon-configs/plan.md) |
| Recipe table redesign       | Shipped  | [archive/recipe-table-redesign/](archive/recipe-table-redesign/plan.md) |
| In-game viewer as a table   | Shipped  | [archive/in-game-viewer-table/](archive/in-game-viewer-table/plan.md) |
| In-game plan viewer (mod and bridge) | Shipped | [archive/in-game-viewer/](archive/in-game-viewer/plan.md) |
| Plan power generation       | Shipped  | [archive/power-generation/](archive/power-generation/plan.md) |
| Block granularity           | Shipped  | [archive/block-granularity/](archive/block-granularity/problem.md) |
| Requests between blocks     | Shipped  | [archive/block-requests/](archive/block-requests/)     |
| Top bar workspace menu      | Shipped  | [archive/top-bar-workspace/](archive/top-bar-workspace/) |
| Summary panes as slots      | Shipped  | [archive/summary-panes-slots/](archive/summary-panes-slots/) |
| Reorder recipes (DnD)       | Shipped  | [archive/reorder-recipes-dnd/](archive/reorder-recipes-dnd/) |
| LP solver v2                | Shipped  | [archive/lp-solver/](archive/lp-solver/)               |
| Factory-planner UI redesign | Shipped  | [archive/ui-redesign/](archive/ui-redesign/)           |
| Visual parity (V01–V10)     | Shipped  | [archive/visual-parity/](archive/visual-parity/)       |
| Edit Machine modal          | Shipped  | [archive/edit-machine-modal/](archive/edit-machine-modal/) |
| Edit Beacon modal           | Shipped  | [archive/edit-beacon-modal/](archive/edit-beacon-modal/) |
| Flatten subplans            | Shipped  | [archive/flatten-subplans/](archive/flatten-subplans/) |
| Documentation cleanup       | Shipped  | [archive/docs-cleanup/](archive/docs-cleanup/)         |

Phases 0–5 (ground-truth data and test corpus, scaffold, first solver, state
and persistence, first UI) predate initiative folders and are recorded only in
`git log`. Their solver and UI were later replaced by the LP solver v2 and UI
redesign initiatives above.

Outstanding work not yet promoted into its own folder lives in
[backlog.md](backlog.md).
