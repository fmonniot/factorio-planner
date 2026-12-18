# User guide

How to use the planner, from your first plan to multi-block factories. New here? Read [the basics](#the-basics) and [Start a plan](#start-a-plan), then dip into the rest when you need it. For every last detail of each control, [spec/ui.md](../spec/ui.md) is the reference.

- [The basics](#the-basics)
- [Start a plan](#start-a-plan)
- [Set your goals](#set-your-goals)
- [Read the production table](#read-the-production-table)
- [Tune a recipe row](#tune-a-recipe-row)
- [Organise rows: sub-factories and areas](#organise-rows-sub-factories-and-areas)
- [Work with several blocks](#work-with-several-blocks)
- [Plan power](#plan-power)
- [Limit what you can use: the research horizon](#limit-what-you-can-use-the-research-horizon)
- [Warnings](#warnings)
- [Save, share and undo](#save-share-and-undo)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Advanced: control where an item comes from](#advanced-control-where-an-item-comes-from)

## The basics

A few words the planner uses:

| Word | Meaning |
|---|---|
| **Plan** | Everything you are planning for one save or factory. Saved in your browser |
| **Game data set** | The list of recipes, machines and items a plan uses: **Nullius** or **Seablock** (both bundled), or a file you upload for your own mod set. A plan belongs to one data set |
| **Block** | One production line inside a plan, shown as a tab. For example one block per science pack |
| **Product** | What a block is asked to make, with an optional extra output rate. The first product names the block |
| **Row** | One recipe in the block's table, with its machine count, modules, beacons, power and the items going in and out |
| **Ingredient** | An item a row consumes. If nothing in the block makes it, it is a raw **import** |
| **Byproduct** | An item a row makes that you did not ask for. It can be routed to a recipe that uses it |
| **Sub-factory** | A named group of rows. It can be a separate **area** (a bookkeeping unit for "built here") |

The planner does the arithmetic. You choose goals and recipes; it solves the chain with a linear program in your browser, so loops (Kovarex-style) and recipes with several outputs work.

## Start a plan

The first time you open the planner you land on the **plan library**, which is empty.

1. Press **New plan** and pick a game: **Nullius** (listed first, and the best tested) or **Seablock**. The list shows each set's version. **Upload game data…** lets you use a JSON export of your own mod set instead; see [Exporting game data](dev/exporting-game-data.md).
2. That creates "Plan 1" for the game and opens it.

Later, the workspace menu (top right) has **New plan** and **All plans**, which returns to the library. **Import plan…** (library or menu) adds a plan file you exported before.

**What each bundled set covers.** Nullius and Seablock do not carry the same data:

| | Nullius | Seablock |
|---|---|---|
| Recipes, machines, modules, beacons | Yes | Yes |
| Mining and offshore-pump recipes | Not yet | Yes |
| Power generation (boilers, turbines, reactors, solar) | Not yet | Yes |
| Burner fuel | No: burner rows keep an electric ⚡ draw | Yes |
| Fluid temperatures | Not yet | Yes |
| Technologies (research horizon, tech tree, **Research needed**) | Not yet | Yes |

Where a section below depends on this, it says so. Features without data simply do not appear: the **Horizon** flag and **Tech tree** button, for example, are hidden for a set with no technology data. A set you upload offers whatever its export contains.

Uploaded game data stays in your browser. Uploading a file with the same name and mod set replaces the earlier one.

## Set your goals

Above the table is the **summary panel** with three panes: **Products**, **Byproducts** and **Ingredients**. It starts collapsed (one line per pane). Press **Expand summary** to see them in full; the choice is remembered.

To make something:

1. In the **Products** pane press **+** (**Add product**), or just press **A**.
2. Pick the item and type a rate, for example `60` per minute. Leave the rate empty to make the item only when other blocks ask for it.
3. Add a recipe that makes it. Select the product and choose **Find recipe**, or press **R** or **+ Recipe** above the table.

Each product has a small bar showing where its output goes. Select a product to see what other blocks request next to what the solver actually achieves, so you can tell when something is short. Click the extra output (or double-click the product) to edit it; clear it to remove it. Drag products to reorder them: the first names the block, sets its colour and icon, and receives what other blocks request of the item.

Switch rates between **/min** and **/sec** with the control above the table.

## Read the production table

Each row is one recipe: its machine and modules, beacons, the items going in and out, and its power. Items, machines and modules are icons with their quantity in the corner (a rate, a machine count, or modules used over slots). The toolbar above the table shows the block's recipe, machine and power totals.

**Click a row** to open the **side panel** on the right. It holds everything about the row: machine, modules, beacons, pinned rate, effects, what research it needs, where its inputs come from and where its outputs go. On a narrow screen the panel opens over the table. Below 768 px wide the Machine and Beacons columns fold under the recipe name.

Useful moves:

- **Click an ingredient** to find or add a recipe that makes it. For a raw ore or pumped fluid this offers a mining or offshore pump recipe (Seablock), so the row shows the drills or pumps you need. Mining assumes the base rate (no mining productivity). Without such a row, and always on Nullius for now, the item stays a raw input.
- **Right-click a byproduct** to add a recipe that consumes it. Click a byproduct chip to make it the row's **primary output**.
- **Filter** with the "Filter recipes or items" field in the toolbar to keep only the matching rows.
- **Right-click the recipe icon** for the row menu: wrap in a sub-factory, absorb a byproduct, remove, and more.

## Tune a recipe row

Everything here is in the side panel, with shortcuts in the table itself.

- **Alternate recipe.** Click the machine icon and choose from **Alternate recipe** to switch the row to another recipe for the same product. This resets its modules and beacons.
- **Machine.** Pick the machine, then fill each module slot. Rows left on **Default** use the default machine of their crafting category, which you can change in the workspace menu under **Default machines** (or with **Make default** in the machine picker). In a data set with fuel data (Seablock), burner machines also choose their **fuel**.
- **Modules.** The dashed **+** next to the machine fills every slot with one module. The planner only offers modules the machine accepts.
- **Beacons.** Add one or several beacon configurations (type, count, modules) and how many machines share each beacon. The row's **Effects on this row** adds up speed, productivity and energy effects, and beacon power is included in the row's power.
- **Pin a rate.** In the **Rate** section, fix a recipe's throughput instead of letting the solver choose. The product chip then carries a pin.
- **See what it needs.** **Research needed** lists the technologies that unlock the recipe (for data sets that have technology data).

## Organise rows: sub-factories and areas

- **Wrap in subfactory** (row menu) groups rows into a named, collapsible folder. Drag rows to reorder them, including between groups. Groups nest up to four levels deep.
- **Separate area.** Turn this on in a sub-factory's menu to treat it as an area: "this part is built here". Rows in an area serve it first, and the **Areas** view of the factory overview shows what each area receives and sends. With areas, **Build also in…** adds the same row to another area that uses its product, and **Duplicate to…** copies a whole sub-factory into another area.

Areas are bookkeeping, not geography: the planner tracks what is built in which area and what flows between them, not where.

## Work with several blocks

A plan is a set of **blocks**, shown as tabs along the top. Use the **+** in the top bar to add one, click a tab to switch, drag to reorder, double-click to rename, or right-click for **Duplicate**, **Delete** and colours. With many blocks, the **All blocks** list jumps to any of them.

**Blocks can feed one another.** Right-click an item in a block's **Ingredients** pane (or select it and choose **Receive from…**) and pick the block that should supply it. Two kinds of connection:

- **Request from** a block that has the item as a product. The receiving block's needs drive the source, which makes what is needed on top of its own extra output.
- **Take existing from** a block that has some of the item left over (a byproduct, say). The receiving block takes only what is left.

By default a block makes an item itself first, so a connection only covers what it would otherwise import. **Make in a new block…** creates a block that makes the item and requests it from there. Right-click a connection's segment to limit how much is taken or to remove it.

Blocks can even feed each other in a loop (Metals → Sciences → Ores → Metals); such connections are marked **↻**, and the plan is solved in rounds until the flows settle.

### Factory overview

The **Factory overview** button in the top bar opens one window with four views of the whole plan:

- **Graph:** every block and connection. Point at a block or edge for details, click to pin it, and edit a connection's limit (**≤**) or remove it (**×**) in the strip below.
- **Matrix:** the same connections as a grid, suppliers as rows and receivers as columns, which stays readable with many blocks.
- **Areas:** a balance matrix of items against areas, with **From outside** and **To outside** columns. Appears once some block has areas.
- **Power:** what every block draws, against what the power plant makes ("2.4MW short", "+1.2MW spare", "Balanced").

## Plan power

In a data set with power data (Seablock):

1. Add a product of **Electricity** from the **Power** tab of the product picker. The amount is in MW.
2. Add a generator recipe, for example "Steam engine (Steam)". Click its Steam ingredient to add a boiler recipe, then pick its fuel.

The table shows how many engines, boilers and solar panels (counted at 70 % of peak) you need, and the fuel and water they take. Heat power works the same way through a heat exchanger and a reactor; for reactors you can draw your cluster under **Neighbours** to count the neighbour bonus.

**Steam and heat have temperatures.** A turbine that needs 465 °C steam is not fed by a 165 °C boiler: the planner imports steam at the right temperature instead, or warns "No fluid at a fitting temperature" when importing is off. Power grids and accumulators are not modelled.

## Limit what you can use: the research horizon

The **Horizon** flag in the top bar limits what the pickers offer to recipes, machines, modules and beacons unlocked by the technologies you choose (plus everything available at game start). Use it to plan the first science packs without being offered space-science recipes. A blue dot means targets are set.

The **Tech tree** button opens the technology tree. Drag to pan, scroll to zoom, click a technology to research up to it (with all its prerequisites), and click again to remove it. Hover one to see what it unlocks. The horizon is saved with the plan. It only appears for data sets with technology data, which today means Seablock, not Nullius.

## Warnings

When the plan cannot be solved cleanly, a **warnings** pill appears in the toolbar above the table and lists what the solver found. Typical causes: a goal with no recipe, the same recipe twice in one area, conflicting pinned rates, an area that cannot cover its own need, or a surplus nothing consumes. Many warnings have a **Go to…** link that takes you to the row or block they are about.

## Save, share and undo

- **Saved automatically** in your browser's local storage. The plan you had open reopens on your next visit.
- The **workspace menu** lists all your plans; switch, create, rename, duplicate and delete from there. **All plans** opens the library, which also lets you export plans without opening them.
- **Export plan** downloads the plan as a JSON file; **Import plan…** adds such a file as a new plan. To share a plan, send the file: a link would be too long for a realistic plan.
- **Undo and redo** with the arrows at the top right, or Ctrl/Cmd+Z and Ctrl+Shift+Z. There is one history across all blocks.
- Several browser tabs can be open. Plan list changes show up in every tab, but editing the same plan in two tabs keeps only the last save.

## Keyboard shortcuts

| Key | Does |
|---|---|
| **A** | Add product |
| **R** | Add recipe |
| Ctrl/Cmd+Z | Undo |
| Ctrl+Shift+Z, Ctrl+Y (Cmd+Shift+Z on a Mac) | Redo |
| Arrow keys, Home, End | Move through any picker or menu |
| Enter in a search field | Pick the first match |
| Escape | Close the picker or menu and return focus to where it was |

**A** and **R** do not fire while you are typing or while a menu, popover or picker is open.

## Advanced: control where an item comes from

For most plans the defaults are fine. When you want more control, select an ingredient and use its **Comes from** control (or **Sources…** in the side panel). It lists the places an item can come from, in the order they are tried: made already, made more here, other areas, connected blocks, and import.

- **Make it here / Receive it first / Don't make more here** choose whether a block runs its own recipes for an item or prefers a connection.
- **Import** can be switched off, so a need that cannot be met shows as a shortfall instead of a silent import.
- **Leftover** can be switched off ("Use it all here") to force a recycling loop that the solver would otherwise skip because the leftover is free.
- **Served order…** on a Products or Byproducts slot decides who is served first when a source is short. Drag a line, or use **Move up** / **Move down**, to rank the consumers; the lines at the bottom go without first. To make consumers share what is left instead of queueing, drop a line on the middle of another (or press **Share with the line above**): the lines in a bracket split what is left by their percentages, equal until you edit one, and a consumer that needs less than its share passes the spare on to the others. **Reset order** goes back to the solver's order.
- A recipe can be marked to **run only to absorb a byproduct** from other recipes; rows that only feed it are flagged too.
- In a block with areas, each area can have its own rule.

All of these are described in full in [spec/ui.md](../spec/ui.md), and [spec/solver.md](../spec/solver.md) explains how the solver treats them.
