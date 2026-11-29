# Factorio Planner — Project Overview

## Goal

A web-based production planner for Factorio, built first for the **Nullius** overhaul mod. Given a set of desired output rates, it computes the full production chain: every recipe, intermediate product, raw resource, machine count, and power draw required to satisfy those goals — including cycles and multi-output recipes.

A plan can hold several blocks, and one block can receive an item from another block's output (its own recipes still come first).

The UI is a flat production table: the user sets goals for a block, adds recipes as rows (optionally grouped into collapsible sub-factories), and reads the solved rates, machine counts and imports directly in the table and the summary panes above it. See [ui.md](ui.md).

## Scope

**Factorio 2.0, Nullius first.** The app is data-driven and not hardcoded to any mod. Two datasets are bundled and selectable: **Nullius** (the primary, tested dataset — e2e tests use it) and **Seablock** (bundled, best-effort). Any other mod set can be loaded by uploading a `game-data.json` produced by `scripts/build-game-data.js`.

Power generation is planned as production: an Electricity goal (in MW) is solved into generators, boilers, heat exchangers, reactors, solar panels, fuel and water like any other item, from recipes the exporter generates. Burner machines (furnaces, drills) burn a fuel item modelled as one more ingredient of the row, chosen per row, instead of drawing electricity. Where the power grid runs and how it is wired stay out of scope.

## Non-Goals

- Factorio 1.1 support — target is 2.0 only
- Belt/logistics network layout and spatial planning (maps, coordinates, distances). Areas are bookkeeping: the planner tracks which rows are built in which area and what flows between them, not where they are.
- Multiplayer or shared editing sessions
- Map-level infrastructure (power grid layout, train networks)
- Mining productivity research, resource yield and depletion, and asteroid collection are not modelled (mining and pumping rows assume the base rate and, for fluid resources, a 100 % yield)

## Design Principles

- **Client-side only.** No backend. The solver runs in the browser; plans are stored in localStorage (several per game data set), and uploaded game-data files are stored in IndexedDB, side by side. Plans can be exported as JSON, and importing a file adds a new plan.
- **Data-agnostic.** The app works off a game data JSON bundle. Opening a plan loads its game data set (bundled Nullius or Seablock, or an uploaded file); a first visit lands on the empty plan library and loads nothing until a plan is made.
- **Solver-first.** The LP solver is the core of the app. The UI is built to expose and override its outputs, not to replace it with manual calculations.
- **Progressive complexity.** Basic use (add item, see machine count) should require zero configuration. Advanced use (modules, beacons, alternate recipes, byproduct routing) should be accessible but not mandatory.
