# Factorio Planner

Tell it what you want to produce and how fast. It works out every recipe, intermediate, raw resource, machine count and power draw needed to get there.

**[Open the planner → fmonniot.github.io/factorio-planner](https://fmonniot.github.io/factorio-planner/)**

It runs entirely in your browser: no account, no server, and your plans never leave your computer.

![The planner showing a block of metal recipes: goals, byproducts and ingredients above, one row per recipe below, and a side panel with the selected recipe's machine and where its inputs come from](docs/images/planner.png)

## What it does

- **Solves whole production chains.** Ask for any item at any rate and see the recipes, machines, raw inputs and power it takes. Loops (Kovarex-style) and recipes with several outputs just work.
- **Built for Factorio 2.0, mods included.** [Nullius](https://mods.factorio.com/mod/nullius) and Seablock come with the app, and you can load your own mod set from a data export.
- **Models real builds.** Pick machines, modules and beacons, choose alternate recipes and pin a rate. With Seablock you can also plan electricity down to boilers, turbines, reactors and solar panels, and the fuel burner machines use.
- **Handles big plans.** Split a plan into blocks (one per science pack, say) that feed one another, group recipes into sub-factories and areas, and see the whole factory in one overview.
- **Follows your research** (Seablock). Set a research horizon and the planner only offers what you can actually build yet.
- **Shows your plan in the game.** An optional mod puts your production table inside Factorio, with a checklist to tick off what you have built.

## Get started in five minutes

1. Open the [planner](https://fmonniot.github.io/factorio-planner/) and press **New plan**. Pick **Nullius** or **Seablock**.
2. Press **Expand summary** under the toolbar, then in the **Products** pane press **+** (or the **A** key). Pick an item and a rate, for example 60 per minute.
3. Select the product and press **Find recipe**, then choose a recipe that makes it. (The **R** key opens the full recipe list instead.)
4. Click any ingredient to add the recipe that makes *that*, and keep going until nothing you care about is left as a raw input. The table shows machine counts, rates and power as you go.
5. Click a row to open its side panel and fine-tune machines, modules and beacons.

That is the whole loop. The [user guide](docs/user-guide.md) covers the rest.

## Learn more

| | |
|---|---|
| [User guide](docs/user-guide.md) | Every feature, organised by what you want to do |
| [In-game viewer](docs/in-game-viewer.md) | See and tick off your plan inside Factorio |
| [Desktop app](docs/desktop-app.md) | Download, install and update the desktop version |
| [Releases](https://github.com/fmonniot/factorio-planner/releases) | Downloads and release notes |

## Desktop app and in-game viewer

The planner also comes as a **desktop app** for Linux, Windows and macOS (Apple silicon). It updates itself and includes the helper program the in-game viewer needs. Download it from the [releases page](https://github.com/fmonniot/factorio-planner/releases); [the desktop guide](docs/desktop-app.md) has install notes.

The **in-game viewer** needs the planner (web or desktop), a small helper program called the bridge, and a mod for Factorio 2.0.77 (single player). The [setup guide](docs/in-game-viewer.md) walks through it.

## Your plans and your data

Plans are saved in your browser as you work and reopen on your next visit. To back one up or share it, use **Export plan** in the workspace menu (top right); anyone can add the file with **Import plan…**. Nothing is uploaded anywhere. The desktop app keeps its own storage, so move plans between it and your browser with export and import.

## Status

The planner is usable but still early, and Nullius is the best-tested game data set. Found a bug or have an idea? Please [open an issue](https://github.com/fmonniot/factorio-planner/issues). The [backlog](initiatives/backlog.md) lists known bugs and planned work.

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the project, test it and send a change. If you use an AI coding agent, point it at [CLAUDE.md](CLAUDE.md).
