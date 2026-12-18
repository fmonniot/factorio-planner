# Exporting game data

The planner is data-driven: the recipes, machines and icons it shows come from a JSON file generated from a real Factorio install with the target mods enabled. The Nullius export in `public/data/nullius/` and the Seablock export in `public/data/kompetenz-seablock/` are committed. This page is for contributors who regenerate one of them or build one for another mod set. Players who only want to plan with their own mods can upload the resulting `game-data.json` from **New plan** in the app (see the [user guide](../user-guide.md#start-a-plan)).

The output format is documented in [spec/data-model.md](../../spec/data-model.md).

To regenerate a bundle, or to build one for another mod set:

```sh
# 1. Dump Factorio's prototype data and its resolved names with the mods active
factorio --dump-data
factorio --dump-prototype-locale

# 2. Convert the dump into game-data.json and extract icons
node scripts/build-game-data.js \
  --dump      ~/Library/Application\ Support/factorio/script-output/data-raw-dump.json \
  --factorio-dir /Applications/factorio.app/Contents \
  --mods-dir  ~/Library/Application\ Support/factorio/mods \
  --icons-out public/data/nullius/icons \
  --output    public/data/nullius/game-data.json
```

The build prefers the game's own resolved English names from the `<type>-locale.json` files written by `--dump-prototype-locale` (items, fluids, entities, recipes, technologies, item groups, and the optional `recipe-category-locale.json` that names the crafting categories; without it the names come from the merged locale map's `recipe-category-name` keys, and categories with no name are labelled from their id in the planner). `--locale-dir` says where they are and defaults to the dump's directory. Any file or id that is missing falls back to the merged mod locale map, which ignores mod load order and can pick the wrong name when several mods define the same key. The normal export warns on stderr when only some of the six files are found (or a file has no names); an unparsable file stops the build. `--patch-names` requires all six files and exits non-zero otherwise (patching from the flat map alone would regress names), so pass `--locale-dir` if the dump was copied away from `script-output`.

To add technology data (including research cost and technology icons, written to `<bundle dir>/icons/technology/`) to an existing bundle without re-exporting recipes and the other icons (the dump must come from the same mod set as the bundle; this is checked), use patch mode (the mod-set check ignores `base` and `factorio-planner-viewer`, the in-game viewer mod, which adds no game data):

```sh
node scripts/build-game-data.js --patch-technologies \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-extraction` adds the mining and offshore-pump recipes, and the drills and pumps that run them, to an existing bundle the same way (same mod-set check, safe to re-run); it also refreshes `placeResult`. Machine icons already on disk are never overwritten, because a drill or pump can share its id with an item whose icon is already written. The Seablock bundle has them; the Nullius bundle does not yet.

`--patch-power` adds the power generation recipes (boilers, heat exchangers, generators, burner generators, reactors and solar panels), the machines that run them, the `power:electricity` and `power:heat` items and the Power item group to an existing bundle the same way (same mod-set check, safe to re-run); it also refreshes `placeResult`. The Seablock bundle has them; the Nullius bundle does not yet.

Patch mode also writes `placeResult` on the items that place a machine or beacon, which the horizon uses to gate machines and beacons (bundles without it match machines to the item with the same id).

`--patch-temperatures` adds the fluids' `defaultTemperature` / `maxTemperature` and the recipe products' `temperature` to an existing bundle without touching icons or names (same mod-set check, safe to re-run). It refuses a dump whose recipes do not match the bundle (more than 1 % of the recipes missing or different; up to 1 % are tolerated and left unchanged) or one without fluid temperatures, and leaves the generated extraction and power recipes alone (the temperature of a power recipe's steam and heat comes from `--patch-power` only). The Seablock bundle has the data; the Nullius bundle does not yet.

```sh
node scripts/build-game-data.js --patch-temperatures \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-category-names` writes `categoryNames` (the names of the crafting categories the bundle's recipes and machines use) into an existing bundle and touches nothing else (same mod-set check, safe to re-run).

```sh
node scripts/build-game-data.js --patch-category-names \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-fuel` adds the burner fuel data: `fuelValueKj` / `fuelCategory` / `burntResult` on the items `fuelValueKj` on the fluids, `fuelCategories` / `effectivity` on the burner machines and `fluid-burner` / `effectivity` / `fuelFluid` on the machines burning fluid (same mod-set check, safe to re-run). It exits without writing when the bundle has burner machines but the dump has no fuel items, or no burner machine accepts any of them. The Seablock bundle carries the item and the fluid part (7 fuel fluids and the 3 `bob-fluid-*` furnaces); the Nullius bundle has no fuel data, so those rows keep their ⚡ draw.

```sh
node scripts/build-game-data.js --patch-fuel \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-additional-categories` writes each recipe's `additionalCategories` (Factorio 2.0 `additional_categories`, minus the primary category) and recomputes `madeIn` so it includes the machines of those categories (same mod-set check, safe to re-run; it touches nothing else and leaves the generated extraction and power recipes alone). It refuses a dump that lacks more than 1 % of the bundle's recipes. The Seablock bundle has it (108 recipes, for example the circuits made in the electronics machines); the Nullius bundle does not, because the mod set differs from the local mods and needs a fresh dump.

```sh
node scripts/build-game-data.js --patch-additional-categories \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-module-categories` writes `allowedModuleCategories` (the prototype's `allowed_module_categories`, sorted; absent = every category) on the bundle's machines and beacons that have module slots (same mod-set check, safe to re-run; it touches nothing else, though it removes a leftover field from entities without slots, and a bundle with no `beacons` key stays without one; a fresh export orders the key differently from a patch). It refuses a dump that lacks more than 1 % of those entities. The planner uses it to stop offering a module the game would refuse (for example the Agriculture modules in an assembling machine) and to warn about one already in a plan. The Seablock bundle has it (144 machines; the 12 Angels bio machines and the beacons list no categories, so they take every module); the Nullius bundle does not, because the mod set differs from the local mods and needs a fresh dump, so there every module category is accepted as before.

```sh
node scripts/build-game-data.js --patch-module-categories \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-machine-drain` writes `drainKw` on the bundle's crafting machines, drills and pumps from the dump: the explicit `energy_source.drain`, else `energy_usage / 30` for an electric source (the game's default), 0 for any other source. It uses the same mod-set check, refuses a dump that lacks more than 1 % of those machines or lists a different `energy_usage` for them (a dump of another mod set), and is safe to re-run; it touches nothing else. Run it together with `--patch-beacon-energy`. A full export records the default drain too. The Seablock bundle has it; the Nullius bundle does not until its re-dump, so there only the 8 machines without an explicit drain are under-reported.

```sh
node scripts/build-game-data.js --patch-machine-drain \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-beacon-energy` writes `energyUsageKw` and `drainKw` (the prototype's `energy_usage` and its drain, the explicit `energy_source.drain` or else `energy_usage / 30`) on the bundle's electric beacons; void beacons carry neither, and a bundle with no `beacons` key is left alone (same mod-set check, which refuses a dump from a different mod set; safe to re-run; it touches nothing else). It refuses a dump that lacks more than 1 % of the beacons (a single one when there are fewer than 100). The planner adds a beacon's power to its rows' power with it. The Seablock bundle has it; the Nullius bundle does not until its re-dump, so there all 19 beacons draw nothing.

```sh
node scripts/build-game-data.js --patch-beacon-energy \
  --dump ... --factorio-dir ... --mods-dir ... \
  --output public/data/kompetenz-seablock/game-data.json
```

`--patch-names` works the same way but recomputes only the `name` fields (from the game's resolved names, which must all be present, see `--locale-dir` above); it applies the same mod-set check. It also refreshes the names of extraction recipes (`<resource> (mining)`, `<fluid> (offshore pump)`), power recipes (`<machine> (<fuel>)`) and of drills, pumps and generation machines.

`iconColor` (the mean colour of each item's icon, which sets the default colour of a block made for that item) is computed by the full build and by `--patch-power` (for the power items it replaces); the other `--patch-*` modes keep it. To add or refresh it on an existing bundle:

```sh
node scripts/patch-icon-colors.mjs public/data/nullius/game-data.json   # --icons <dir> if the icons are elsewhere
```

After any export or patch, refresh each bundle's `info.json` (its Factorio version, mod versions and recipe count, which the first-visit screen shows without loading the bundle). A unit test fails while one is stale:

```sh
npm run data-info
```

The paths above are the macOS defaults. Adjust them for your platform.

`--factorio-dir` must be the `Contents` folder of the install that has the `data/` directory (the game's built-in mods, `base`, `elevated-rails`, `quality` and `space-age`, are read from `<factorio-dir>/data`), and `--mods-dir` the user directory's `mods/` folder whose `mod-list.json` says which mods are enabled. The Steam install on macOS is `~/Library/Application Support/Steam/steamapps/common/Factorio/factorio.app/Contents`; the same folder holds the binary to run `--dump-data` with, in `MacOS/factorio`. A wrong `--factorio-dir` does not fail on its own: the build warns that `<factorio-dir>/data` is missing, then the patch modes stop with a mod-set mismatch listing a built-in mod as `dump=(missing)` (for example `elevated-rails`). That means the path is wrong, not that the enabled mods or the dump changed, so fix the path before regenerating anything. Re-dumping is only needed when the mod set or the game version really changed. [spec/data-model.md](../../spec/data-model.md) documents the output format.

After re-exporting the Seablock bundle, run `npm run contract`: the in-game viewer's fixtures in `contract/fixtures/` are solved from it, `contract/datagrams/` is cut from those, and a unit test fails while either differs from a fresh generation.
