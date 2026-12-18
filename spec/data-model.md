# Data Model

`src/data/schema.ts` is the source of truth. Every game-data and plan type is
declared as a Zod schema and the TypeScript type is derived from it with
`z.output<typeof FooSchema>`. `src/data/types.ts` re-exports those types and adds
the transient solver types, which have no schema. This document mirrors both files;
if they disagree, the code wins and this file should be fixed.

The shapes below are the **parsed** (output) types: defaults are already applied
and preprocessors have already run.

---

## Game data

A game-data bundle is a single JSON file. It is produced offline by
`scripts/build-game-data.js` from the raw prototype dump that `factorio --dump-data`
writes (see [docs/dev/exporting-game-data.md](../docs/dev/exporting-game-data.md) for the commands). The app loads it at runtime through
`parseGameData` / `loadGameDataFromJson` (`src/data/loader.ts`), which validate it
against `GameDataSchema` and throw `GameDataLoadError` on failure.

Bundles for Nullius and Kompetenz Seablock are committed under `public/data/`;
the user can also upload a custom bundle (see [ui.md](ui.md)).

Each committed bundle has an `info.json` beside it (`DataSetInfoSchema`), derived from the bundle by
`npm run data-info`: `{ factorioVersion, modSet, recipeCount }`, where `recipeCount` counts the recipes that are
not hidden. It lets the first-visit screen show a data set's versions without loading the bundle; a test fails
while it differs from the bundle.

### GameData (root)

```ts
interface GameData {
  factorioVersion: string                     // base game version, e.g. "2.0.76"
  modSet: Record<string, string>              // enabled mod name -> version (includes "base")
  items: Record<string, Item>                 // items AND fluids, keyed by id
  recipes: Record<string, Recipe>
  machines: Record<string, Machine>
  modules: Record<string, Module>
  beacons: Record<string, BeaconEntity>       // default {}
  defaultMachines: Record<string, string>     // recipe category -> machine id
  defaultFuels?: Record<string, string>       // runtime-only: burner machine id -> default fuel id; never exported
  categoryNames?: Record<string, string>      // crafting category -> English name; optional; ids without an entry are labelled from the id
  itemGroups: Record<string, ItemGroup>       // default {}
  itemSubgroups: Record<string, ItemSubgroup> // default {}
  technologies: Record<string, Technology>    // default {}
  startingRecipes: string[]                   // recipe ids available without research; default []
}
```

`defaultMachines` maps each recipe category to the machine with the highest
`craftingSpeed` among the machines that list that category (ties keep the first
one found). It is used whenever a node has no `machineId` override.

`defaultFuels` is a runtime-only overlay, never written by the build scripts: it maps a burner machine
id to the fuel that replaces the machine's lowest-value accepted fuel as its default. It is derived from
the research horizon by `horizonDefaultFuels` and absent when the unrestricted default applies (see
[Technology](#technology)). A bundle that carries it acts as a static override: it applies whenever the horizon yields no overlay of its own (the horizon's map, when there is one, replaces it as a whole).

### Item

Items and fluids share one record, distinguished by `type`.

```ts
interface Item {
  id: string            // prototype name, e.g. "iron-plate"
  name: string          // English display name (the game's resolved name from `<type>-locale.json` when the dump has it, otherwise locale resolved, Factorio `__ITEM__x__` / `__ENTITY__x__` / `__FLUID__x__` / `__TILE__x__` placeholders expanded; falls back to id)
  type: 'item' | 'fluid'
  iconPath: string      // see "Icon paths" below
  iconColor?: string    // '#rrggbb', mean colour of the icon; see "Icon paths" below
  hidden: boolean       // default false
  stackSize?: number    // positive int; absent for fluids
  subgroup: string      // item-subgroup id; default ''
  order: string         // Factorio sort key; default ''
  placeResult?: string  // id of the machine or beacon this item places (prototype `place_result`)
  defaultTemperature?: number  // fluids: prototype `default_temperature`
  maxTemperature?: number      // fluids: prototype `max_temperature`; equals defaultTemperature when the prototype omits it
  fuelValueKj?: number         // items and fluids: prototype `fuel_value` in kJ per item or per fluid unit (> 0); absent = not a fuel
  fuelCategory?: string        // items: prototype `fuel_category` (`chemical` when the prototype names none, as the engine does); set together with fuelValueKj
  burntResult?: string         // items: prototype `burnt_result`; such a fuel is never offered to a row
}
```

`placeResult` is set only when it names a machine or beacon in the bundle; the
research horizon uses it to gate machines and beacons (see
[Technology](#technology)). Several items can place the same entity.

Item fuels carry `fuelValueKj` and `fuelCategory` together; fluid fuels carry `fuelValueKj` only (no category, no burnt result). A burner row burns an item whose `fuelCategory` is in the machine's `fuelCategories`; a fluid-burner row burns a non-hidden fluid with a `fuelValueKj`, or the machine's `fuelFluid` (even if hidden) when set; see [Burner fuel](solver.md#burner-fuel) in the solver spec.

Fluids carry `defaultTemperature` and `maxTemperature` together (bundles exported before they existed have neither). `power:electricity` and `power:heat` have none (heat's temperatures live on the recipes that make and take it). The LP's flow keys read them (see [spec/solver.md](solver.md#fluid-temperatures)). An item id must not contain `@`, `[` or `]`, which the flow keys reserve: `GameDataSchema` rejects a data set that does.

A bundle with power generation recipes also holds the pseudo-item `power:electricity` (`type: 'fluid'`, name "Electricity", subgroup `power:electricity`). One unit is 1 MJ, so 1 unit/s is 1 MW and 10 MW is 600 units/min. It is a fluid only because it is a continuous fractional quantity with no stack size; `src/` never branches on `type`. The pseudo-item `power:heat` (`type: 'fluid'`, name "Heat", subgroup `power:electricity`, order `b`; electricity is `a`) is added the same way, only when some recipe uses it, with the game's heat sprite as icon. Same unit: 1 unit = 1 MJ, so units/s = MW. See [Power generation recipes](#power-generation-recipes).

The build script exports every item-like prototype type (`item`, `tool`, `armor`,
`ammo`, `capsule`, `module`, …) as `type: 'item'`, plus every `fluid`.

### Recipe

```ts
interface Recipe {
  id: string
  name: string               // display name; the game's resolved name first, see below
  category: string           // open string; absent in the dump means "crafting"
  craftingTime: number       // seconds at crafting speed 1 (dump: energy_required, default 0.5); > 0
  ingredients: Ingredient[]
  products: RecipeProduct[]
  madeIn: string[]           // ids of machines whose craftingCategories include `category` or any of `additionalCategories`, sorted
  additionalCategories?: string[]  // further categories whose machines can also make the recipe (dump: additional_categories, minus `category`; sorted, deduped); absent when none
  allowProductivity: boolean // dump: allow_productivity, default false
  hidden: boolean            // default false
  mainProduct?: string | null
  subgroup: string           // default ''
  order: string              // default ''
  extraction?: boolean        // set on mining and offshore-pump recipes; inside the research horizon only when its fuel, steam or heat input is
  power?: boolean             // set on boiler (and heat-exchanger), generator, burner-generator, reactor and solar-panel recipes; inside the research horizon when its inputs are offered (see the research horizon paragraph)
}

interface Ingredient {
  itemId: string
  type: 'item' | 'fluid'
  amount: number                // > 0
  minimumTemperature?: number   // shown on the recipe row's ingredient tile and in the recipe picker's detail panel; read by the solver (the flow keys of the LP, see [solver.md](solver.md#fluid-temperatures))
  maximumTemperature?: number
}

interface RecipeProduct {
  itemId: string
  type: 'item' | 'fluid'
  amount: number                // >= 0; the only amount the solver reads
  probability?: number          // 0–1; absent means 1
  amountMin?: number            // informational, see below
  amountMax?: number
  ignoredByProductivity?: number
  temperature?: number          // fluid products only: explicit output temperature; absent means the fluid's defaultTemperature. Boiler and heat-exchanger steam carries the machine's target_temperature and reactor heat its heat buffer `max_temperature`, the hottest it delivers, which the LP's heat keys compare with the exchanger's `minimumTemperature`
}
```

Recipe ingredients carry optional temperature bounds. Fluid items carry
`defaultTemperature` / `maxTemperature`. A fluid product carries `temperature` only when
the recipe sets one; otherwise the fluid is at its `defaultTemperature`. All of these are
shown in the UI, read by the LP (a fluid with a bounded consumer is split into one key per temperature made and per range taken, so a balance cannot be met with a temperature no consumer accepts, see [solver.md](solver.md#fluid-temperatures)). The *effective temperature* of a product is `temperature` if set, else its fluid's `defaultTemperature`, and is unknown when neither exists. The generated extraction recipes set no product
`temperature`; the power recipes set it only on boiler and heat-exchanger steam (the machine's
`target_temperature`) and on reactor heat (the reactor's `heat_buffer.max_temperature`, left absent when the
prototype has none).

`ingredients`, `products` and `madeIn` (and `Module.limitation` /
`limitationBlacklist`) accept an empty object `{}` as an empty array. This is a
compatibility shim for bundles that serialised empty tables as objects.

**Recipe name.** The build script uses, in order: the game's resolved name (`recipe-locale.json`, when present), the recipe's `localised_name`,
its `recipe-name` locale key, then the display name of its main product. A name whose placeholders cannot be resolved (in a locale value, a plain `localised_name` string, a format argument, or any part of a `["", ...]` concatenation) counts as missing as a whole, so the build script moves on to the next source and finally to the id. Only `__ITEM__`, `__ENTITY__`, `__FLUID__` and `__TILE__` are expanded or treated as unresolved; other Factorio tokens such as `__CONTROL__x__` are left untouched.

**Recipe subgroup.** When the recipe has no `subgroup`, the build script uses the
subgroup of its main product (or of its single product).

**`mainProduct`.** Resolved at build time:

| Dump `main_product` | Products | Exported `mainProduct` | Parsed value |
|---|---|---|---|
| non-empty string | any | that item id | that item id |
| absent | exactly one | that product's id | that product's id |
| `""` (explicitly none) | several | `""` | `null` (schema preprocess maps `""` → `null`) |
| absent | zero or several | field omitted | `undefined` |

So `null` means "explicitly multi-output, no primary" and `undefined` means "no
declared primary". Consumers fall back to the first product:
`node.primaryProduct ?? recipe.mainProduct ?? recipe.products[0]?.itemId`
(see `primaryProduct` on `GameRecipeNode`).

**Product amounts.** For a product given as a range, the build script sets
`amount = amount ?? amount_max ?? 0` and copies `amount_min` / `amount_max` into
`amountMin` / `amountMax`. The solver only reads `amount`, so a range product is
treated as yielding its maximum. The Nullius bundle has no range products.

**Probability.** The solver multiplies `amount` by `probability` (expected value).

**`ignoredByProductivity`.** That many units of the product do not benefit from
productivity bonuses; only `amount − ignoredByProductivity` scales. In Nullius this
appears on Kovarex enrichment and coal liquefaction. See [solver.md](solver.md) for
the effective-amount formula.

**`allowProductivity`.** When false, `computeNodeEffects` drops the productivity bonus
of the node's modules and beacon (speed and consumption are kept), so the solver never
applies productivity to the recipe. A recipe missing from the game data is treated as
disallowing it. The machine, module and beacon pickers do not offer a module with a
positive productivity effect for such a recipe, and the side panel zeroes productivity in its
Effects section. A productivity module already configured (from before, or from
another recipe) stays removable and is ignored by the solver.

### Machine

```ts
interface Machine {
  id: string
  name: string              // English display name; the game's resolved name (`entity-locale.json`) first, else the locale map
  type: 'assembling-machine' | 'furnace' | 'rocket-silo' | 'mining-drill' | 'offshore-pump'
      | 'boiler' | 'generator' | 'burner-generator' | 'reactor' | 'solar-panel'
  craftingSpeed: number          // > 0; default 1 when absent; the mining or pumping speed for a drill or pump; 1 for a generation machine
  energyUsageKw: number          // kW at full load
  energyType: 'electric' | 'burner' | 'heat' | 'void'
  drainKw: number                // idle drain in kW: explicit drain, else energy_usage / 30 for electric; 0 for any other energy source
  moduleSlots: number            // int >= 0; dump absence means 0
  allowedEffects: EffectName[]   // sorted
  allowedModuleCategories?: string[]  // sorted; module categories the machine accepts; absent = every category, [] = none (see below)
  craftingCategories: string[]   // sorted
  iconPath: string
  hidden: boolean                // default false
  neighbourBonus?: number        // reactors only: extra heat per adjacent working reactor (1 = +100 %); recipes assume no neighbours, the row's `neighbourCount` scales the heat
  fuelCategories?: string[]      // burner crafting machines and drills: fuel categories the energy source accepts; absent = no fuel data
  effectivity?: number           // burner and fluid-burner machines: `energy_source.effectivity` (> 0); absent = 1
  fuelFluid?: string             // fluid-burner machines: the source's `fluid_box.filter`, the only fluid it burns; absent = any fluid with a fuel value
}

type EffectName = 'speed' | 'productivity' | 'consumption' | 'pollution' | 'quality'
```

Crafting machines (assembling machines, furnaces, rocket silos) are exported from their prototype tables; mining drills and offshore pumps come from the extraction export (see [Extraction recipes](#extraction-recipes)). `energyType` comes
from `energy_source.type`; anything other than electric, burner or heat becomes
`'void'`. Energy strings in the dump (`"75kW"`, `"9.75MW"`) are parsed to kW; the
parser accepts W, kW, MW, GW and TW suffixes, and a bare number is read as watts.

Generation machines (`boiler`, `generator`, `burner-generator`, `reactor`, `solar-panel`, from the power export) draw no power: `energyUsageKw` 0, `drainKw` 0, `energyType: 'void'`, no module slots and no allowed effects. Their energy is the recipe.

`allowedModuleCategories` (the prototype's `allowed_module_categories`, sorted) is matched against a module's `category`: a module goes into a machine or beacon only if its effects are allowed (`allowedEffects`) and its category is listed. Absent means every category, and `[]` none. Only entities with module slots carry it, drills included; offshore pumps and the generation machines do not. A bundle exported before the field existed lacks it, so every category is accepted there; `node scripts/build-game-data.js --patch-module-categories` (see [docs/dev/exporting-game-data.md](../docs/dev/exporting-game-data.md)) adds it to an existing bundle (the Nullius bundle is not patched). The rule is shared by the pickers, the solver's `module-not-allowed` warning and the per-slot rings of the side panel, and so are the recipe rules (a module's limitation lists, productivity on a recipe that disallows it) (`src/data/moduleRules.ts`).

### Module

```ts
interface Module {
  id: string
  name: string              // English display name; the game's resolved name (`item-locale.json`) first, else the locale map
  category: string                               // open string; 'unknown' when absent
  tier: number                                   // int >= 0
  effects: Partial<Record<EffectName, number>>   // additive fraction, e.g. 0.2 = +20%
  limitation: string[]                           // recipe ids the module is restricted to
  limitationBlacklist: string[]                  // recipe ids the module is excluded from
  iconPath: string                               // default ''
}
```

Effects may be negative (Nullius speed modules carry a negative `quality`). The
build script always emits `limitation` and `limitationBlacklist` as empty arrays,
so in practice every module is unrestricted; the UI still honours them if present.

### BeaconEntity

```ts
interface BeaconEntity {
  id: string
  name: string              // English display name; the game's resolved name (`entity-locale.json`) first, else the locale map
  iconPath: string
  hidden: boolean                 // default false
  moduleSlots: number             // int >= 0
  distributionEfficiency: number  // >= 0 (dump: distribution_effectivity, default 0)
  allowedEffects: EffectName[]    // dump absence means "all five effects"
  allowedModuleCategories?: string[]  // sorted; absent = every category, [] = none
  energyUsageKw?: number          // >= 0; absent = draws nothing: void beacon, or a bundle exported before the field
  drainKw?: number                // >= 0; explicit drain, else energy_usage / 30; only electric beacons carry the two fields, together
}
```

### ItemGroup and ItemSubgroup

Used by the item and recipe pickers to lay out tabs (groups) and rows (subgroups).

```ts
interface ItemGroup {
  id: string
  name: string              // English display name; the game's resolved name (`item-group-locale.json`) first, else the locale map
  order: string      // default ''
  iconPath: string   // default ''
}

interface ItemSubgroup {
  id: string
  group: string      // ItemGroup id; default ''
  order: string      // default ''
}
```

The power export adds the group `power:power` ("Power", order `zz`, the electricity icon) and the subgroups `power:electricity`, `power:boilers`, `power:generators`, `power:burner-generators`, `power:solar-panels` and `power:reactors` (orders `a` to `f`); a subgroup is present only when it has recipes (`power:electricity` always, with the electricity item, which also holds `power:heat` when there is heat).

### Technology

Research data, used to limit the recipes the pickers offer and to draw the
technology tree (the solver ignores it).

```ts
interface Technology {
  id: string
  name: string              // English display name; the game's resolved name (`technology-locale.json`) first, see below
  prerequisites: string[]     // Technology ids
  unlockedRecipes: string[]   // recipe ids from `unlock-recipe` effects
  iconPath: string            // default ''
  cost?: TechnologyCost | null
  trigger?: ResearchTrigger   // research trigger condition; only exported when `cost` is null
}

interface TechnologyCost {
  ingredients: { itemId: string; amount: number }[]   // science packs per unit
  count: number | null        // units; null when the count is a formula (count_formula)
  time: number                // seconds per unit
}

interface ResearchTrigger {
  type: string                // Factorio trigger type, e.g. 'craft-item'; any string
  item?: string               // craft-item, send-item-to-orbit
  entity?: string             // mine-entity, build-entity, capture-spawner
  fluid?: string              // craft-fluid
  count?: number              // craft-item / build-entity count, craft-fluid amount; absent = 1
}
```

**Technology name.** The build script uses, in order: the game's resolved name (`technology-locale.json`), the technology's `localised_name`, its `technology-name` locale key, then for a leveled id (`<base>-<n>`) `"<base name> <n>"`, then the id. The game names the last level of an infinite technology without its number (`toolbelt-5` is "Toolbelt"); when such a name has no trailing digit and equals the game's name for the base id or for another level of the same base, the level is appended (`"Toolbelt 5"`). Names that are already distinct are kept as the game gives them.

`cost` is `undefined` when the bundle was exported without cost data and `null`
for a technology that is not researched in labs (completed by a research
trigger). The tree shows no cost for the first. For the second it shows the condition
described from `trigger` (`describeTrigger` in `src/data/researchTrigger.ts`: "Craft 10 × Steel plate",
with the subject's icon when the bundle has one), or a bare "Trigger" when `trigger` is absent or its
`type` is not one the planner knows (`craft-item`, `craft-fluid`, `mine-entity`, `build-entity`,
`capture-spawner`, `send-item-to-orbit`, `create-space-platform`), or a known type lacks its required
field (`craft-item` with no `item`, `mine-entity` with no `entity`, ...). `ResearchTriggerSchema.type`
accepts any string, so none of this is checked on import. Export side: `trigger` is written only for a
technology without a `unit`. Display side: the UI shows `trigger` only when `cost` is `null` and ignores
it when `cost` is non-null (a hand-edited bundle with both keeps its cost). The exporter reads
`research_trigger`, takes `count` from `count` (or, for `craft-fluid` only, `amount`), drops a zero or
negative count and quality fields. A craft-fluid count reads as "Craft 100 units of Water". `count` is
ignored for `mine-entity`, `capture-spawner` and `send-item-to-orbit`. Entity ids are named from machines and
beacons first, then items; an entity with no item (rail, fish) shows its humanized id, not the in-game name.

`startingRecipes` lists the recipes available at game start (the dump's
`recipe.enabled` is not `false`).

A plan's research horizon is `AppState.horizonTechnologyIds`: the technologies it
targets. A recipe is inside the horizon if it is a starting recipe or is unlocked
by a targeted technology or any of its prerequisites (followed transitively).
Recipes that are neither starting recipes nor unlocked by any exported technology
(for example ones only a script unlocks) are outside every horizon. The horizon
applies only to non-hidden recipes: hidden recipes are not part of research
progression and are shown whenever "Hidden recipes" is ticked. The recipe picker can also temporarily lift the horizon (its "Beyond research horizon" checkbox, picker-local and not persisted). Extraction recipes (`Recipe.extraction`) need no research and are always inside the horizon; their drills and pumps are gated like any other machine, through the item that places them. A power recipe (`Recipe.power`) is inside the horizon when every item it takes (fuel, water, steam, heat) is offered, that is has no non-hidden producer or one inside the horizon, so a boiler on rocket fuel waits for rocket fuel; an ingredient missing from `items` is not gated. Chains (boiler then steam engine, reactor then heat exchanger) are resolved by iterating until nothing more is added (the reachable items are kept incrementally, one pass over the recipes), a recipe with no ingredients (solar panel) is always inside, and a cycle of power recipes with no way in stays outside. An ingredient with a temperature bound further needs an inside recipe making that item at a temperature it accepts (the product's `temperature`, else the fluid's `defaultTemperature`; an unknown temperature fits, so one inside producer of unknown temperature offers the ingredient even when other producers fail the bound, and an ingredient missing from `items` skips the check; hidden recipes are ignored throughout): steam of 165°C from a boiler does not admit a turbine that needs 500°C steam from a heat exchanger beyond the horizon. `recipeUnlock(gameData, recipeId, inside)` reports a power recipe outside `inside` as `{kind: 'fuel', itemIds}` (the items not offered, at the needed temperature) and otherwise as available at game start. A generator placed by a script (no placing item, Nullius' turbine generators) is never gated, as for any machine with no known placing item. No targets,
or no technology data in the bundle, means no limit.

An item is offered as a goal under a horizon if no recipe produces it or at least one non-hidden recipe producing it is inside the horizon.
Hidden recipes are ignored: an item only hidden recipes produce is always offered,
and a hidden recipe does not keep an item whose non-hidden producers are all outside.

Machines, beacons and modules are gated through the items that make them. An item is
*obtainable* under a horizon by the rule above. A machine or beacon is available if it has
no known placing item (never gated) or at least one placing item is obtainable; the placing
items of an entity are the items whose `placeResult` names it, or, when no item in the bundle
has `placeResult`, the item with the same id as the entity. A module is available if its id is
not an item or that item is obtainable. For machines, beacons and modules (not for goal
items), a hidden item that no non-hidden recipe makes is never obtainable, so a hidden machine,
beacon or module of that kind is unavailable under every horizon; an entity with no placing item
at all is still never gated. A hidden machine is never the horizon's default machine, even when
it is the static default. No limit means everything is available.

A row without an explicit machine uses the horizon's default machine for its recipe
category (the primary `category`): the category's static `defaultMachines` entry if that machine is available, else the
fastest available non-hidden machine of the category (first one wins a tie), else none (the
category has no entry). A category the data has no default for at all is not affected. When the category has no
machine in the horizon, a recipe with `additionalCategories` falls back to the fastest available non-hidden machine of
those (stored in the same map under `recipeFallbackKey(recipeId)`, read with `defaultMachineIdOf`); defaults are per
primary category, so the fallback is per recipe and is not offered as a category default. The plan's
`defaultMachineOverrides` (see [AppState](#appstate)) are then layered on top
(`applyDefaultMachineOverrides`): an override replaces the category's default when its machine exists,
is not hidden, crafts the category and is inside the horizon; any other override is ignored but kept,
so it applies again when the horizon widens. `horizonFor` (`src/store/horizon.ts`) returns the horizon
with the overrides applied, and every reader (the solver wiring, the table, the machine and beacon
modals) goes through it. The horizon likewise picks a default fuel for burner rows (`horizonDefaultFuels`,
`Horizon.defaultFuels`): the lowest `fuelValueKj` (then id) among the machine's accepted fuels that are
inside the horizon (`withinHorizon` over `itemIds`, fluids included), instead of the lowest overall.
If no accepted fuel is inside the horizon the unrestricted default applies (the row is then flagged
"Beyond research horizon"), and with no limit nothing changes. Only machines whose default differs get
an entry; the result is undefined when none does. The solver (through `wireSolver`, which overlays it on
the effective game data as `defaultFuels`) and the fuel picker read the same map. An explicit
`fuelItemId` is never overridden. Machine,
module and beacon choices already stored in the plan are never rewritten when the horizon
narrows; they are kept and flagged in the UI.

### Extraction recipes

The build script turns resources and offshore pumps into ordinary recipes so the solver needs no special case. They carry `extraction: true` and their own categories; the colon cannot collide with a Factorio prototype name.

**Mining recipe**, one per resource that at least one exported drill can mine:

- `id` `mining:<resource name>`; `name` `<resource name> (mining)`; `category` `mining:<resource category>` (the default resource category is `basic-solid`), or `mining-with-fluid:<resource category>` when the resource has a `required_fluid`.
- `craftingTime` is `minable.mining_time` (resources without `minable` or with a non-positive time are skipped). `products` come from `minable.results`, normalised like recipe products (a ranged `amount_min`/`amount_max` product without `amount` becomes its mean, because the solver reads only `amount` and `probability`), or from `minable.result` with `minable.count` (default 1).
- `ingredients` is empty, or the required fluid with amount `fluid_amount / 10`. A resource with `required_fluid` but no positive `fluid_amount` is skipped with a warning.
- `madeIn` lists the drills whose `resource_categories` include the category; for a fluid-requiring resource, only drills with an input fluid box. `allowProductivity` is true.
- `hidden` when the resource is hidden or every drill in `madeIn` is hidden. `subgroup` is the main product's, `order` the resource's.

**Drill machine** (`type: 'mining-drill'`), only for drills that can mine an exported resource: `craftingSpeed` is `mining_speed`, `craftingCategories` are `mining:<c>` for each resource category plus `mining-with-fluid:<c>` when the drill has an input fluid box. `allowedEffects` is every effect when the prototype has no `allowed_effects` (vanilla drills accept modules), otherwise the listed ones (`{}` means none). Energy follows the other machines; an energy type of `void` (including any unrecognised source type) is 0 kW.

**Offshore pump** (`type: 'offshore-pump'`): the fluids a pump makes are its `fluid_box.filter`, else its `fluid`, else the distinct fluids of the tiles. `craftingSpeed` is `pumping_speed`, `craftingCategories` are `offshore:<fluid>`. Each fluid gets one recipe `offshore:<fluid>` named `<fluid> (offshore pump)` with `craftingTime` 1 and one product of 60 units, so a pump makes `60 x pumping_speed` per second (1200/s at speed 20, as in Factorio 2.0).

`defaultMachines` for these categories is the fastest machine, as for any other category, except that hidden machines are skipped unless every machine of the category is hidden.

### Power generation recipes

The build script (`scripts/power.js`) turns boilers, heat exchangers, generators, burner generators, reactors and solar panels into ordinary recipes that produce the `power:electricity` or `power:heat` item, so the solver needs no special case. They carry `power: true` and a per-machine category `power:<machine>`.

- **One recipe per machine and input.** `craftingTime` is 1, `madeIn` is that one machine and its `craftingSpeed` is 1, so amounts are per second per building and the machine count is the building count. Effectivity, temperature and output caps change the input/output ratio per machine, which a crafting speed cannot express; switching tier means picking another recipe (Edit machine modal, Alternate recipe). The pickers group the per-fuel recipes of one machine into a single entry (`src/data/powerFuelGroups.ts`, see [ui.md](ui.md)); ids and the solver are unaffected. `allowProductivity` is false, `hidden` false, `order` ''; `mainProduct` is the output fluid for a boiler or heat exchanger, heat for a reactor and electricity otherwise. The name is "<machine> (<input>)"; a solar panel has no input and reads "<machine> (electricity)", so it never shares a name with the crafting recipe of the same panel.
- **Ids and names.** `power:<machine>:<input>` for boilers, reactors, burner generators and fluid generators (a heat exchanger's input is the heat item: `power:heat-exchanger:power:heat`, "<machine> (Heat)"), `power:<panel>` for solar panels. Names are `<machine> (<input>)` and `<machine>`. Ingredients put the fuel (or the steam of a generator) last.
- **Machines** are emitted only when they got a recipe. Hidden machines and hidden fuels are skipped (also a hidden fluid named by a fluid-burning boiler's `fluid_box.filter`), as are fuels with a `burnt_result` in a burner whose `burnt_inventory_size` is 0 or absent (Factorio refuses them), except a hidden `generator` with no `minable` result, which is placed by a script as part of a compound entity (Nullius' turbines) and is exported not hidden. A generator's own `fluid_box.filter` fluid is used even if hidden (`nullius-energy`). Other cases are skipped with a `[power] skipping …` warning: electric or non-burning fluid boilers, reactors with a void or electric energy source (script-driven geothermal reactors, thermal tanks, solar collectors), a `mode` other than `output-to-separate-pipe`, a missing filter or temperature, and non-positive amounts.
- **Boilers.** Per fuel: steam per second = `energy_consumption` / (output fluid `heat_capacity` x (`target_temperature` - input fluid `default_temperature`)); fuel per second = power / (fuel value x burner `effectivity`). Ingredients are the input fluid and the fuel; products are the output fluid (at the boiler's `target_temperature`) and the fuel's `burnt_result`, if any, at the fuel rate. Fuels are the non-hidden items whose `fuel_category` is in the boiler's `fuel_categories` (default `chemical`) with a positive `fuel_value`, or the non-hidden fluids with a `fuel_value` for a fluid-burning boiler.
- **Heat exchangers.** A `boiler` whose `energy_source` is `heat` gets one recipe, `power:<machine>:power:heat`, with the same formulas as a boiler: the heat "fuel" has 1000 kJ per unit and effectivity 1, so heat per second = `energy_consumption` / 1000 (MW). Ingredients are water then heat (heat last); the product is steam at the exchanger's `target_temperature`, and the heat ingredient carries `minimumTemperature` = the exchanger's `energy_source.min_working_temperature` (absent when it has none). The machine type is `boiler`.
- **Reactors.** One recipe per fuel with the boiler's fuel selection (burner categories, or burning fluids): fuel per second = `consumption` / (fuel value x burner `effectivity`); products are heat at `consumption` / 1000 (with `temperature` = the reactor's `heat_buffer.max_temperature`, absent when it has none) and the fuel's `burnt_result` at the fuel rate (reactors accept a burnt-result fuel only with a burnt inventory). The recipes assume a reactor **without neighbours**: a reactor with N working neighbours makes (1 + `neighbourBonus` x N) times the heat on the same fuel. `Machine.neighbourBonus` (`neighbour_bonus`, engine default 1, emitted only when > 0) is applied per row through `GameRecipeNode.neighbourCount`.
- **Fluid generators.** Per input fluid: usage = `fluid_usage_per_tick` x 60; energy per unit = `heat_capacity` x (T - fluid `default_temperature`) with T = `maximum_temperature` (else the fluid's `max_temperature`), or the fuel value for a burning generator; full output = usage x energy per unit x `effectivity`. Output is min(full, `max_power_output`); consumption drops to cap / (energy per unit x effectivity) only when `scale_fluid_usage` is set, otherwise the full usage. The steam ingredient carries `minimumTemperature` T (the LP's flow keys keep steam below T away from the generator, and a generator whose range nothing in the block can make and that cannot be imported raises `no-fitting-temperature`). A missing `heat_capacity` counts as 1 kJ.
- **Burner generators.** Per fuel: fuel per second = `max_power_output` / (fuel value x burner `effectivity`), product electricity at `max_power_output`, plus any burnt result.
- **Solar panels.** No ingredients; electricity = `production` x 0.7 (the Nauvis day/night average, no storage).
- **Electricity units.** `max_power_output` given in joules is energy per tick (x 60). Electricity amounts are in MJ per recipe second, so a recipe's electricity product equals the building's MW.
- `defaultMachines` gets the one machine of each `power:` category.

### Icon paths

Every `iconPath` is the URL of the extracted PNG (composited, for layered
icons) relative to `public/`: `/data/<dataset>/icons/<id>.png`, or
`/data/<dataset>/icons/technology/<id>.png` for technologies. The build script
derives it from the icons output directory relative to `public/`
(`scripts/icon-url.js`), so no machine-specific path is committed. When the icons
directory is outside `public/`, the script warns and falls back to a
cwd-relative path. An empty string means no icon could be resolved.

An item's optional `iconColor` (`#rrggbb`, lower-case) is the mean colour of the
opaque pixels (alpha >= 128) of its icon on a 16x16 downscale, weighted by alpha
(`scripts/icon-color.js`). The full build sets it after the items are exported, and `--patch-power` sets
it on the power items it replaces (the other `--patch-*` modes keep the field);
`scripts/patch-icon-colors.mjs` adds it to, or refreshes it in, an existing bundle. It is absent in
older bundles, in custom data and for an item without an icon (or whose icon has
no opaque pixel). A malformed value reads as absent. Only a block's default colour reads it.

Technology icons are written to `icons/technology/<id>.png`, in their own folder
because a technology can share its id with an item (`automation-science-pack`),
and are capped at 128 px.

`src/utils/iconUrl.ts` turns that into a URL by prefixing Vite's `BASE_URL`; it
also still accepts legacy absolute paths containing `/public/`, keeping what
follows. `iconUrlWebp` swaps `.png` for `.webp`;
the `Icon` component offers the WebP as a `<source>` with the PNG as fallback.

### What the build script leaves out

- Recipes with `parameter: true` (blueprint parameter slots) are skipped.
- Quality is ignored: no quality tiers, `allow_quality`, or per-item quality.
  Nullius does not implement quality tiers. The `quality` effect name is kept so
  module effects parse, but the solver ignores it.
- `fluidbox_index` (physical fluid port routing) and `ignored_by_stats`
  (production-statistics display flag) are dropped; neither affects flow rates.
- `allow_decomposition` (recycling) is not exported.
- Item fuel data (`fuel_value`, `fuel_category`, `burnt_result`) and burner `fuel_categories` / `effectivity` of crafting machines are exported as the optional fields above; fluid fuel values (`fuelValueKj` on fluids) and the `burns_fluid` sources of crafting machines (`energyType: 'fluid-burner'`, `effectivity`, `fuelFluid`) are exported the same way; fluid `heat_capacity` is read only to build power recipes. A fluid-burning drill keeps its real `energyUsageKw` like a burner drill (only `void` drills are zeroed), so without fluid fuel data its row draws that power. Other fluid sources stay `void`. Burnt results are not modelled as outputs of a burner row.
- Heat pipes (transport only), void or electric reactors, `electric-energy-interface` entities (wind turbines, Stirling engines), accumulators and fusion equipment are not exported. Heat pipe tiers are not modelled either: a pipe's `max_temperature` can cap the heat between a reactor and an exchanger, but the LP compares only the reactor's own maximum with the exchanger's minimum (tiers and gradients are layout, not modelled).
- `place_result` is kept only as `Item.placeResult`, and only when it names an
  exported machine (drills and pumps included) or beacon; other entities are not recorded.
- Technologies that are disabled (`enabled: false`) are dropped, with references
  to them, and so is every technology that has a disabled prerequisite (transitively),
  since it can never be researched. Effects other than `unlock-recipe` are not exported. The research
  trigger condition of a technology without a `unit` is exported as `trigger` (and its `cost` is `null`).
  Research cost, time and technology icons are exported. Technologies that unlock nothing and are
  nobody's prerequisite (bonus and infinite upgrades) are dropped too.

### Source-data notes

Things to keep in mind when reading a bundle:

- Recipe categories are open strings, not an enum (Nullius defines dozens of
  custom ones). They are matched to machines through `craftingCategories`.
- Factorio 2.0 recipes can list `additional_categories`: a machine crafting any of them can make the recipe
  (Seablock circuits are also made in the electronics machines). They are exported as `additionalCategories`
  and `madeIn` includes their machines. The default machine stays per primary category; an explicit machine
  (`machineId`) may come from any accepted category.
- Some recipes have an empty `madeIn` (no exported machine handles their
  category), and many are `hidden`. The recipe picker hides hidden recipes unless
  "Hidden recipes" is ticked.
- A bundle may lack `placeResult`: machines and beacons are then
  matched to the item with the same id, and an entity without such an item is never
  gated. `--patch-technologies` also writes `placeResult`. Nullius has no technology
  data, so its horizon never applies.
- A bundle may lack extraction data: it then has no mining or pumping recipes, and ores and pumped fluids are raw inputs as before. `node scripts/build-game-data.js --patch-extraction` adds them to an existing bundle (same mod-set check; safe to re-run), and refreshes `placeResult` and the default machines of the generated categories.
- A bundle may lack power data: it then has no `power:electricity` or `power:heat` item and no generation recipes. `node scripts/build-game-data.js --patch-power` adds them to an existing bundle (same mod-set check; safe to re-run), and refreshes `placeResult` and the default machines of the `power:` categories. Seablock has it; Nullius does not yet.
- A bundle may lack temperature data: fluid items then have no `defaultTemperature` / `maxTemperature` and products no `temperature`, and consumers treat the temperature as unknown. `node scripts/build-game-data.js --patch-temperatures` adds it (same mod-set check; safe to re-run). Seablock has it; Nullius does not yet.
- A bundle may lack fuel data: items then have no `fuelValueKj` / `fuelCategory` / `burntResult` fluids no `fuelValueKj`, burner machines no `fuelCategories` / `effectivity` and fluid-burning machines are still `void`, and such a row keeps drawing power as before (no fuel ingredient; a `fluid-burner` machine in a bundle without fluid fuel values does the same). `node scripts/build-game-data.js --patch-fuel` adds it (same mod-set check; safe to re-run; it also types a `void` crafting machine whose source burns fluid as `fluid-burner` whatever its kW, and demotes a `fluid-burner` whose prototype no longer burns fluid; it exits without writing when the bundle has fluid-burner machines but the dump has no fuel fluids, when the bundle has burner machines but the dump has no fuel items, or no burner machine accepts any fuel item of the dump). The Seablock bundle has the item and the fluid part (7 fuel fluids, 3 `fluid-burner` machines: the `bob-fluid-*` furnaces); the Nullius bundle has no fuel data yet (run `--patch-fuel` with a dump).
- Fluid resources (crude oil and similar) are exported at a fixed 100 % yield; the yield of the resource entity is not modelled. A resource that needs a fluid (`required_fluid`) consumes `fluid_amount / 10` per mining cycle, as the game does.
- A bundle may lack technology data (`technologies` and `startingRecipes` then
  default to empty and the horizon feature is hidden). `node
  scripts/build-game-data.js --patch-technologies` adds it to an existing bundle
  without re-exporting recipes or the other icons (it writes the cost and the
  technology icons); see [docs/dev/exporting-game-data.md](../docs/dev/exporting-game-data.md). A bundle may also have technologies without
  `cost` or icons; the tech tree then falls back to a letter placeholder and no
  cost line.
- Approximate size of the committed Nullius bundle, for orientation only (it
  changes with every re-export): ~2,400 recipes, ~2,850 items and fluids, 136
  machines, a few dozen modules, ~20 beacons.

---

## App state (persisted)

The user's work is a set of plans, each an `AppState`. Every plan of every game data set (`nullius`,
`kompetenz-seablock`, `custom:<filename>#<modSet fingerprint>`; trailing slashes dropped) is listed in one
stored list, and the app saves to `localStorage` on every change:

- `factorio-planner:plans` (`PLAN_LIST_KEY`) holds a `PlanIndex` (`src/data/schema.ts`, parsed by
  `parsePlanIndex` in `src/data/loader.ts`): `{ lastPlanId: string | null, plans: PlanEntry[] }`. A
  `PlanEntry` is `{ id, name, dataSet, updatedAt }`. The list order is the menu order.
  - `dataSet` is the normalised source id of the game data the plan was made for, or `null` when it is
    not known (a plan migrated from the global key with no stored data set choice, or rebuilt from an
    unreadable list). Opening such a plan asks which game it is for and stamps the answer.
  - `updatedAt` is an ISO time: the last autosave that changed the plan's content, else its creation or
    migration. Opening a plan rewrites the same content, which is not a change (a body that only differs in formatting
    or in an older shape counts as the same); renaming is not either.
  - `lastPlanId` is the plan the last tab opened (any data set), or `null`.
- `factorio-planner:plan:<planId>` (`planKey`) holds one plan's `AppState`. An exported file adds a
  `dataSet` stamp (`PlanDataSetStamp`, `src/data/schema.ts`), read by `parsePlanDataSetStamp` and never
  persisted. The list key is `factorio-planner:plans`, which does not start with `factorio-planner:plan:`
  but does start with `factorio-planner:plan`: code that scans keys matches them exactly.
- An unreadable plan is kept under `<planKey>:corrupt`, an unreadable list under `<listKey>:corrupt`.

Plan ids and names are chosen by `src/store/persistence.ts`, which owns the plan actions (new, switch,
rename, duplicate, delete, import); `src/store/plansStore.ts` holds the whole list in memory, the loaded
data set's id (`sourceId`) and this tab's open plan (`activePlanId`), which change together when a plan opens
(both are `null` while no plan is open: the plan library, see below), and `opening`: the plan being opened or that failed to open, with its state (`loading`, `error`,
`missing-upload`, `unknown-data-set`). While `opening` is set the autosave writes nothing. The menu shows every plan; rename and delete accept any listed plan. Duplicating or importing a plan runs it through
`clonePlan` (`src/store/blockStore.ts`), which gives every block, sub-plan, node, product and connection a
fresh id so two plans never share ids (solver results and undo history are keyed by block id).

**Migration from older layouts.** Older versions kept one index per data set
(`factorio-planner:plan-index:<sourceId>` with `{ activePlanId, plans: { id, name }[] }`, and
`factorio-planner:plan:<sourceId>/<planId>` bodies), before that one plan per data set
(`factorio-planner:app-state:<sourceId>`), and before that the global `factorio-planner:app-state`.
`migratePlanStorage` (`src/store/persistence.ts`) moves them into the list at every start; it does
nothing when no old key exists, so a first visit writes nothing, and a tab still running the previous
version (which keeps writing the old keys) is merged at the next start. Per data set, in the order
bundled data sets, other ids, uploads:

1. Plans an old index lists ("stable") keep their id and name and get `dataSet` from the old key. A plan
   whose id another data set already holds gets a derived id (the old id plus a hash of the data set's id, so
   an interrupted run finds the same id again). Each body is copied to `plan:<planId>` and
   the old body removed right after, one plan at a time; the old index stays until the list is written,
   so a crash or a re-run finds the plans again (a plan with a new body and no old one is listed, and a
   plan deleted since is not brought back). A body that cannot be copied (quota) stays under its old key
   and its data set's old index is kept: that plan is not listed this session and is moved at a later
   start.
2. Loose plans get a fresh id, are named "Plan N" and listed after the stable ones: bodies no readable old
   index lists, in sorted old-id order (all of them when the old index was unreadable, which is moved to
   `<indexKey>:corrupt`; a body whose id the list already holds for that data set, rewritten by a tab on the
   previous version, replaces that plan's body instead), then
   the data set's single-plan key, then the global key. The global key goes to the stored data set choice
   (`factorio-planner:game-data-source`, which only this migration reads) when that is a bundled data set, else
   to `dataSet` `null`. Their old keys are removed only after the
   list that names the copies has been written; a failed list write drops the copies again and keeps every
   old key, and the next start re-runs.
3. `updatedAt`: each data set's former active plan is stamped now, its other migrated plans a millisecond
   earlier, so the former active plan is the newest of its data set. `lastPlanId` is the former active plan of the
   data set the stored choice names (else of the first upload); on a re-run it is the newly adopted
   single plan of that data set, else the stored one.
4. Old `plan:<sourceId>/<planId>:corrupt` copies move to `plan:<planId>:corrupt` (of the plan's derived id
   when it has one) unless one exists;
   old `plan-index:*:corrupt` keys stay.

An upload's old keys already carry its full source id, so its plans get `dataSet = custom:<file>#<fp>`
directly, and the stored upload they name is re-keyed to match (see [Stored uploads](#stored-uploads)). An unreadable plan list is quarantined and rebuilt from the
`plan:<id>` keys (`dataSet` `null`, "Plan N" by id).

**Opening a plan** (`openPlan`, `src/store/persistence.ts`; the only way a game data set gets loaded) works in steps,
the first six without waiting:

1. The open plan is saved first (unless the caller says otherwise or `opening` is set), which may itself move
   the tab if another tab deleted the open plan.
2. The stored list is merged into memory; a plan that is not listed is refused ("That plan no longer exists.").
3. The open sequence number is bumped; a load that ends after a later open began is dropped.
4. The plan that is already open, with its data set loaded, only has `lastPlanId` written (no reload, so the undo
   history stays).
5. A plan with no data set sets `opening` to `unknown-data-set`; the pick (`chooseDataSetFor`) stamps the plan and
   opens it.
6. When the plan's data set is the loaded one, the swap is made at once (step 11).
7. Otherwise `opening` is set to `loading` and the data set loads: a bundled one by URL
   (`importGameDataUrl`), an upload from IndexedDB (`loadUpload`, then `importGameData`, whose id carries the file's
   fingerprint); the loaded id must equal the plan's.
8. A superseded open returns without touching state.
9. A missing upload sets `missing-upload`, any other failure `error` with its message; the stored list, every plan body
   and `lastPlanId` stay as they were.
10. The stored list is merged again; a plan deleted meanwhile ends in `error` "That plan no longer exists."
11. The swap: `sourceId` and `activePlanId` are set and `opening` cleared, `lastPlanId` is written, and the plan's
    stored content (an empty plan when missing; an unreadable one is quarantined to `:corrupt` first) replaces the block
    store. The key is switched before the content is replaced.

`reload` loads the data set again even when it is the loaded one (a re-uploaded file). `createPlanFor(dataSet)` adds
a plan named "Plan N" over the whole list and opens it; `openStartPlan()` runs at startup and opens `lastPlanId`, else
the most recently changed plan (first listed on a tie), and nothing on a first visit.

**The library.** `openLibrary()` saves the open plan, then `enterLibrary()` sets `sourceId` and `activePlanId` to
`null` and `opening` to `null` and bumps the open sequence number (a load in flight is dropped). It never writes
the list, so `lastPlanId` stays and a reload reopens that plan. The loaded game data and the block store stay as a
cache that nothing reads: the autosave writes nothing (no key without an open plan), the viewer and the undo shortcuts
are gated on an open plan. Three paths lead in: `openLibrary`, `deletePlan` of the open plan when no neighbour is
left (`lastPlanId` becomes `null` when it named the deleted plan), and the sync when another tab left the list empty.
Rename, delete and `duplicatePlan(planId)` of a plan that is not open work on the stored list and bodies and need no
game data (`currentIndex` accepts `activePlanId: null`); a stored duplicate copies the body with `clonePlan` under a
new key (the body first, then the list entry; a missing body is copied as an empty plan, an unreadable one or a
refused write is an error and lists nothing) and nothing opens. `readStoredPlan(planId)` reads a body without
quarantining it (null when unreadable, an empty plan when missing), `storedBlockCount` counts a plan's blocks for the
delete dialog, and `exportStoredPlan(planId, knownVersion?)` builds the export of any listed plan (the stamp's
`factorioVersion` is the loaded data's when that is the plan's data set, else `knownVersion`, else absent).
`importPlanAsNew(appState, dataSet, fileName, { reload? })` works from any state: it saves the open plan, stores the
body, lists the plan with its own data set and opens it.
With several tabs open, every plan action first saves the open plan, then re-reads the stored list and
merges it into the tab's before acting, and a `storage` event on the list key triggers the same merge: the
stored list, order, names and times win (plans another tab created appear, plans it deleted disappear,
plans of other data sets are merged too without touching this tab's view). Each tab keeps its own open
plan; the stored `lastPlanId` is that of the last tab that opened one, and renaming or deleting another
plan leaves it alone. A tab whose open plan was deleted elsewhere opens the next (else previous) plan of the whole
list, loading its data set when it differs (the library when none is left); edits are autosaved, and the autosave syncs first so it never recreates the deleted
plan's key; a tab whose open plan was deleted while another opened is told so by the opening screen. The sync does not depend on the game data status.
Plans that storage refused to list (quota exceeded) stay in this tab's memory until a later write
succeeds, and are not treated as deleted elsewhere; the same holds for the game picked for a plan that had none (the stored `null` does not undo the pick). Plans of no data set stay without one in every tab until their
game is chosen. An
unreadable list is recovered at startup; a tab that finds it unreadable when it writes keeps a
`<listKey>:corrupt` copy and adds the plans found under their keys (no data set) before writing. Limitations: a
plan deleted here while storage refuses the list write reappears at the next sync (when the last plan is deleted, the
tab's list stays empty until a reload, since the stored list is unchanged); work in a memory-only
plan is lost if the tab closes before a write succeeds; two tabs migrating at once copy the same stable
bodies (harmless) but may each adopt a loose key, leaving a duplicate plan; a plan whose migration copy
failed is missing from the list until the next start; a write by an old-version tab after the migration
overwrites the plan of the same id at the next start (an old key that still exists was written later).

Known limitations: the same plan open in two tabs is last write wins, and `storage` events on plan keys
are not observed. A migrated old plan is copied as-is, without
fresh ids; if two copies of the same old plan are adopted (for example an older app version rewrote the
old key after migration), they share block ids, and switching between them may show the other's solver
results until the next solve lands (the debounced solve replaces them; undo history is cleared on every
switch). Autosave is suspended while game data is loading and while a plan opens (`plansStore.opening`), so a data
set switch cannot recreate keys it just removed.

A plan is restored through `parseAppState` (`src/data/loader.ts`, which throws `AppStateLoadError` on
invalid data), and saved as JSON (a download, or the desktop app's Save as dialog) by the menu's "Export plan" item. The "Import plan…" item reads the
same shape through `checkPlanImport(json)` (`src/store/persistence.ts`; it needs no game data): `parseAppState` plus a non-empty
`blocks` check, a uniqueness check (block ids; sub-plan and node ids within a block) and an
`activeBlockId` fallback to the first block; the localStorage load path applies none of these. A checked
file's stamp is routed by `routePlanStamp` (`src/store/planImport.ts`: a bundled id, a stored upload by exact id, an
upload that is not stored, or no usable stamp) and the plan's own data set is read by `readDataSet` into a value, without
touching `useGameDataStore`; `findUnknownPlanIds` runs against it. The file is then added as a new plan by `importPlanAsNew`.

```
AppState
└── blocks: Block[]
    └── rootPlan: SubPlan
        ├── nodes: RecipeNode[]      (GameRecipeNode | SubPlanNode, in display order)
        └── subPlans: SubPlan[]      (recursive)
```

### Stored uploads

Uploaded game-data files live in IndexedDB, apart from the plans (`src/store/uploadStore.ts`): database
`factorio-planner` version 2, object store `game-data`, one record per upload under its source id
`custom:<filename>#<fingerprint>` (the id plans carry in `dataSet`), shaped by `StoredUploadSchema`:
`{ json: string, filename: string, uploadedAt: ISO date }`. A record that does not parse reads as missing.

- The id is computed from the whole validated file (`uploadSourceId`), so an invalid file is never stored.
  Saving under an id that exists replaces the record: every plan using it sees the new content.
- Version 1 held one upload at the key `custom` as `{ json, filename }`. The upgrade to version 2 re-keys it by
  `customPlanSourceId(filename, modSet)`, so the plans already stamped with that id match without a change to the
  plan list. An entry that cannot be read (corrupt, no `modSet`) is left at `custom` and no longer listed; the
  upgrade still completes. So does one whose get, put or delete request fails (say the copy hits the storage
  quota): the entry stays at `custom`, and the delete only follows a stored copy. `modSet` is read by
  `parseModSet` (`ModSetOnlySchema`), not by `GameDataSchema` (its refinements forbid `.pick()`); a loader test
  keeps both reading the same mod set, since a different one would change the id. The upgrade is one way, and is blocked while an older tab holds the database open
  (the new tab says to close the other tabs: the open rejects with `UploadsBlockedError`, which the start and
  the list refresh show as "Error loading data"; a connection that opens later, once nothing blocks, is closed).
- `releaseUnusedUpload` (`persistence.ts`) deletes an upload when no plan uses it. The stored plan list is read
  again inside the database request that issues the delete, so a plan stored by another tab meanwhile keeps the
  upload; a missing or unreadable list and a memory-only plan of this tab count as use. `deletePlan` calls it.

### AppState

```ts
interface AppState {
  blocks: Block[]
  activeBlockId: string
  horizonTechnologyIds: string[]   // technologies the plan targets; default [] = no limit
  defaultMachineOverrides: Record<string, string>   // crafting category -> machine id; default {}
}
```

Ids that are not in the loaded data set's `technologies` are ignored and kept.

### PlanDataSetStamp

The data set an exported plan was made for. It sits beside the `AppState` keys at the top level of an
exported file and is advisory: `AppStateSchema` strips it, and a missing or malformed one counts as no
stamp.

```ts
interface PlanDataSetStamp {
  id: string                // normalised source id: `nullius`, `kompetenz-seablock`, `custom:<filename>#<fingerprint>`
  name?: string             // display name: bundled label, or the uploaded file name without fingerprint
  factorioVersion?: string  // GameData.factorioVersion at export
}
```

`defaultMachineOverrides` holds the user's default machine per crafting category. The effective
default of a category is a valid override, else the horizon default (see
[Technology](#technology)); an override whose machine is unknown, hidden, cannot craft the category or
is outside the horizon is ignored but never removed. Like the horizon, it is per plan, not undoable,
saved with the plan and copied by duplicate and import.

### Block

A block is one factory (one tab in the UI). The order of `AppState.blocks` is the tab order; the user can change it (drag a tab, or Move left / Move right). The solver solves each block as a
single LP; blocks can receive items from one another through `inputConnections`.
Each plan records its data set (`PlanEntry.dataSet`), so a block carries no game-data version.

```ts
interface Block {
  id: string
  name: string
  color: string              // '#rrggbb', display colour; the user can change it to any `#rrggbb`; the UI offers the palette
  colorAuto?: boolean        // true: the colour follows the icon of the first product (the default colour); absent or false: the user picked it, or the plan predates the field
  products: Product[]        // default []; what the block makes; other blocks may request them
  sourceRules: Record<string, SourceRule>  // default {}; item id -> how the block sources it; an item with no entry has the default rule (Make it here, Import on)
  inputConnections: BlockConnection[]  // default []; items received from other blocks
  servedOrder?: Record<string, ServedEntry[]>  // item id -> the lines (consumers, areas of a consumer, the extra output) in the order they are served, tied lines forming groups; absent = today's order; never stored empty
  rootPlan: SubPlan
}

type ServedEntry =
  | { kind: 'block'; blockId: string; areaId?: string; tied?: true; share?: number }  // a consumer block, or one area of it (a sub-plan id)
  | { kind: 'extra'; tied?: true; share?: number }                                    // the block's own extra output

interface SourceRule {
  makeHere?: 'after-blocks' | 'off'  // where "Make more here" sits: absent = before the block lines (Make it here); 'after-blocks' = Receive it first; 'off' = Don't make more here
  importOff?: true                   // present = the Import switch is off for the item
  leftoverOff?: true                 // present = the Leftover switch is off: the solver spends runs to use up a surplus of the item; block rules only
}

interface AreaSourceRule {
  makeHere?: 'after-blocks' | 'off'  // as in SourceRule
  importOff?: true                   // as in SourceRule
  areasOff?: string[]  // ids of areas of the same block this area takes nothing of the item from; never stored empty
}

interface BlockConnection {
  id: string           // uuid
  itemId: string
  fromBlockId: string  // block whose net output of itemId supplies this block
  maxRate?: number     // items/min, > 0: the most the consumer takes; absent = no limit
}

interface Product {
  id: string          // uuid
  itemId: string
  extraRate?: number  // > 0, items per minute: extra output beyond what other blocks request; absent = only what is requested
}
```

A saved `extraRate` of `0` loads as an absent key (like `maxRate`); a negative one is rejected. The solver reads each product as a solver-only `SolverGoal` `{ id, itemId, rate, temp? }` with `rate = extraRate ?? 0` plus what other blocks request (a split fluid requested at a range other than any temperature is one more goal on the item's product with `temp` set to that range, `{ min?, max? }`; absent means any temperature), built when the block is flattened and dropped when it is 0 (see [spec/solver.md](solver.md)); `SolverGoal` is not part of the stored plan.

A block holds at most one product per item. The store refuses a second one (`addProduct` is a no-op with no history entry, and the item picker shows an item that is already a product dimmed), and load merges duplicates (`mergeDuplicateProducts`, run by the `BlockSchema` transform for every load path): the first product and its id are kept, in its position, and the `extraRate` of the others is summed into it; an absent `extraRate` stays absent. The ids of the later products are lost on load (nothing outside the block store refers to a product id), and the merged list is written back the next time the plan is saved.

`sourceRules` holds one rule per item, set in the **Comes from** control (see [ui.md](ui.md#comes-from)): its three presets are the positions of `makeHere`, *Make it here* (absent), *Receive it first* (`'after-blocks'`) and *Don't make more here* (`'off'`), and its **Import** switch is `importOff`; `leftoverOff` is the **Leftover** switch, a block rule only (an area's rule has no such key: loading one that carries it drops it, and the solver reads it from the block's rule alone, see [solver.md](solver.md#leftover-off)). An absent key is never written, and a rule with no key is dropped (on load and by the store; a rule with only `leftoverOff` is kept), as `maxRate` is on a connection. The store commands are `setMakeHere(itemId, 'after-blocks' | 'off' | undefined)` and `toggleImportOff(itemId)`; each is an undoable command in the block's history, choosing the current preset changes nothing, and an emptied rule removes the item's entry. The two parts combine freely, *Don't make more here* with Import off included: the block runs no row for the item and what the other sources leave of it is reported as missing (see [solver.md](solver.md#byproducts-first)). `'after-blocks'` applies to every connection the block has for the item and has no effect without a connection or for an item the block cannot make; `'off'` works with or without connections and has no effect on a raw item or a goal item; a product with no extra output and no request is not a goal, so a rule left on it still applies (the control, which reads the block and not the solve, reports it as having no effect and offers **Remove**). The entry is kept when the item's last connection is removed (it is active again on reconnect), and copied when a block or plan is duplicated. The order of a block's connections for an item is the order of `inputConnections`, not part of the rule; it is user-set: `moveConnection(connectionId, beforeConnectionId | null, toBlockId?)` puts a connection just before another of the same item and block (after the item's last one with `null`) and `moveConnectionBy(connectionId, -1 | 1)` moves it one place among its item's connections, each undoable in the target block's history; `addProduct(product, toBlockId?)` adds a product to the given block (the active one by default), with its history entry in that block, as the connection commands do, and an unknown `toBlockId` is a no-op with no history entry (the Sources list's **Make it a product** adds it on the source block); the connections of other items keep their positions, and a move that changes nothing (or across items or blocks) is a no-op with no history entry. Areas of the block can carry their own rules, which replace this one for their item: see [Area source rules](#subplan). See [solver.md](solver.md#connections-first) and [solver.md](solver.md#byproducts-first).

`servedOrder` is the stored order in which a source serves one item: per item id, a flat list of entries, each a consumer block (`{ kind: 'block', blockId }`) or the block's own extra output (`{ kind: 'extra' }`). A block entry may name one area of the consumer with `areaId` (a sub-plan id); without it the entry stands for the areas no entry names. `tied: true` shares the rank of the line above, and `share` is a weight read as a percentage of the line's group. A **group** is a line plus the `tied` lines directly under it, and the first line never counts as tied; the shape is positional, so a list is a sequence of groups. The solver honours the list (see [solver.md](solver.md#served-order)), and an entry naming an area applies when its consumer counts and the area is one of the consumer's areas (`rankedPairs`); an area that needs nothing keeps its entry as a member of its group that asks for nothing (`splitByArea` gives it no part), and an entry for an area the consumer does not have is dropped like any stale entry. The solver reads `tied` and `share` as groups and weights, and the Served order popover draws and edits them, areas included. Absent means today's order, and an absent key is never written: no list is stored empty (an emptied list removes its item key, an emptied record removes `servedOrder`). On load a list is normalised to its canonical form (`canonicalServedList` in [src/data/servedEntries.ts](../src/data/servedEntries.ts)): a repeat (the same block and the same `areaId`, or a second `extra`) is dropped, keeping the first, with the first remaining member of its group becoming head; a `tied` first line loses the flag; a `share` that is not positive, or sits on a line alone in its group, is dropped (the entry and its `tied` stay); an empty list is dropped. A malformed entry rejects the plan load (`tied: false`, an empty `areaId`, a `share` that is not a number); a stray `areaId` on an extra is stripped. An entry for a block that does not take the item from this block, or does not exist, is tolerated on load and ignored by the solver.

A group reads percentages that sum to 100 (`groupPercents`): an even split when no member has a valid share, otherwise a member without one counts as the mean of the valid ones, then all are normalised. A removal keeps the stayers' shares (the reader renormalises) and drops the share of a group left with one member; a line that joins a group has none and reads its even part; a group the user has not edited stores no weight. Every edit goes through pure functions that return a canonical list and repair the shape: removing the head of a group promotes its first remaining member, and a removal never merges two groups.

The store removes every entry of a consumer (plain and area) with its last connection for the item (`removeInputConnection`, the undo of an add, `removeBlock`), the entries naming an area from the sources' lists when the consumer's sub-factory that holds the area is deleted (`removeSubPlan`) or its area flag turns off (`setSubPlanArea`, including the root's id when the last area goes); these run from the consumer's command, and undo or redo restores them (exactly while the list is as the cleanup left it, otherwise entry by entry at the old place). Undoing "area on" leaves a stale area entry, which the solver ignores. The entry of a consumer that connects later is not added (it is unranked). `moveServed(sourceBlockId, itemId, entry, toIndex, shown)` puts `entry` at the insertion index `toIndex` (counted before the entry is removed, clamped, as `moveBlock` does); `shown` is the order the UI displays; it becomes the list when none is stored (the one start shared by `moveServed` and the group commands is `servedBaseOf`, and a redo starts again from the then-current list, leaving out an area entry of `shown` whose area has gone since the command was made), and with a stored list it only tells the store which area lines a plain block entry stands for: every one of these commands first replaces such a plain entry by those area entries in the same history step (`expandServedAreas` in `servedEntries.ts`: a solo entry gives consecutive solo area entries, an entry in a group gives area entries tied into it and every member of the group then stores a share, the entry's percent divided equally among its areas), and undo restores the plain list. A command that changes nothing on the expanded list writes nothing. A move keeps the group shape by position (a swap: the `tied` flags stay at their indexes), and the shares of a line that leaves a group are dropped. `setServedTied(sourceBlockId, itemId, entry, tied, shown)` ties an entry to the line above it or unties it (tying a head merges its whole group into the one above, untying a middle member splits the group there), and `setServedShare(sourceBlockId, itemId, entry, percent, shown)` sets an entry's percentage of its group (0 to 100 exclusive), scaling the others and storing a share on every member. Both are no-ops with no history entry when the entry is not a consumer or the extra, nothing would change (a `tied` flag on the first line, a percentage the group already reads, a group of one), or `percent` is out of range. `placeServed(sourceBlockId, itemId, entry, place, shown)` puts `entry` at a place given by entry, not by index: `{ kind: 'rank', before }` gives it a rank of its own before `before` (last when `before` is null or no longer in the list), `{ kind: 'join', target }` ties it right after `target`, joining its group. It is one undoable step in the source block (an edge drop inside a group splits it in the same step), has no entry-by-entry fallback for its undo (as `setServedShare`) and follows the no-op rules of the other served commands; the pure function is `withServedEntryRanked` in `servedEntries.ts` (a leaver or joiner loses its share, a group that stays whole keeps them; an entry absent from the list joins bare). `resetServedOrder(sourceBlockId, itemId)` removes the stored list, a no-op when there is none. All of them are undoable commands whose history entry is in the source block, so they are undone with the source active. Their undo puts back exactly what the command overwrote while the list is still as the command wrote it; otherwise a move anchors on the entry that followed the moved one (the end of the list when that entry has left), undo does not put back a consumer that has left, and the tied command unties again. The cleanup, which lives in the consumer's history, also edits the source's list. A duplicated block starts without a list (its consumers are not copied); duplicating or importing a plan remaps the block ids and the area ids in every list, dropping an entry whose block or area has no mapping. The extra entry is kept when the extra output is removed and is ignored until an extra exists again.

**Legacy migration.** `BlockSchema` preprocesses its input with `migrateBlock`.
Block-level `goals` load as `products` and each `rate` as `extraRate`. Older plans stored
`goals` and `noImportItems` on each sub-plan: the migration walks the tree, hoists them to
the block (goals become products, rates of one item summed, which the load rule above also does; non-positive
rates dropped; no-import items deduplicated and then read as Import-off rules, see below), and strips them from the sub-plans. A
non-empty `products` on the input wins over legacy `goals`, which win over goals hoisted from
sub-plans. Saved plans are written back in the new shape on the next save.

**Legacy sourcing keys.** Plans saved before `sourceRules` stored `itemSourcing` (item id to `'connections-first'` or `'byproducts-first'`), `noImportItems` (a list of item ids, on the block; on each sub-plan in the oldest plans) and, older still, `connectionsFirstItems` (a list, read as `'connections-first'` entries). `migrateBlock` builds `sourceRules` from them after hoisting the sub-plans' lists, and drops all three keys:

| Stored before | Loads as |
| --- | --- |
| item in `noImportItems` | `{ importOff: true }` |
| `itemSourcing[item] = 'connections-first'` (or in `connectionsFirstItems`) | `{ makeHere: 'after-blocks' }` |
| `itemSourcing[item] = 'byproducts-first'` | `{ makeHere: 'off' }` |
| `'byproducts-first'` on an item in `noImportItems` | `{ importOff: true }` only (the lock won in the solver, so the plan keeps its numbers) |
| both a mode and a lock, otherwise | both keys |

Entries come out in the order of the `itemSourcing` keys (or `connectionsFirstItems`), then the remaining locked items. `itemSourcing` wins over `connectionsFirstItems`; an entry with an unknown mode is dropped (the item loads as *Make it here*) and the file still loads; a legacy map that is not an object is rejected like any malformed field. When `sourceRules` is present on the input it wins and the legacy keys are ignored and dropped, so the migration is idempotent and a saved plan is written back in the new shape on its next save. Exports write `sourceRules` only; an older build of the app ignores it.

**Stranded sub-plans.** Before `moveNode` moved the `SubPlan` with its handle, dragging a sub-factory into another plan left the object where it was. `BlockSchema` post-processes the parsed block with `reparentSubPlans` ([src/data/subPlanTree.ts](../src/data/subPlanTree.ts)), so every load path (local storage, import, duplicate) stores each sub-plan under the plan that holds its handle. A sub-plan with several handles goes under the first one in tree order (a plan's nodes, then its sub-plans, depth first). One without a handle, or whose handle is in no plan of the tree, stays put. Sub-plans that stay keep their order and adopted ones follow in handle order, so a well-formed tree comes back as the same object. A sub-plan whose move would cut it off from the root (handles that form a cycle) stays where it is stored, the other moves still apply. The migration is idempotent and saved plans are written back in the new shape on the next save.

**Legacy pulls.** Earlier plans stored `pull: true` on a connection whose consumer's demand drove the source. `AppStateSchema` preprocesses the whole state with `migrateLegacyPulls` (after `assignMissingBlockColors`): it first runs `migrateBlock` on a shallow copy of every raw block, so hoisted goals already exist as products, then, for every `pull: true` connection that is not one of the cases below, adds a product for the item (no `extraRate`) to its source, whether or not the source has a recipe for it (a former pull from a block that could not make the item now shows as short in that block). A pull is left alone (the key is simply dropped on load) when it repeats an earlier `(source, item)` pair of the consumer, points at the consumer itself or a missing block, or when its source already has a product for the item or receives the item itself (one of its connections for the item comes from another existing block). Pulls that formed a cycle are not skipped: each source gets an empty product, and the solver then solves the cycle of requests in rounds (see [solver.md](solver.md#cycles-of-requests)), so the cycle now drives its blocks. The raw input is never mutated and the migration is idempotent. `BlockConnectionSchema` has no `pull` field; Zod strips it.

**Block colour.** `AppStateSchema` preprocesses the whole state with `assignMissingBlockColors`, because a colour for one block depends on the others. A block without a valid `#rrggbb` colour gets the first palette colour no block uses yet, in block order, so loading the same old plan always gives the same colours; valid colours are kept (lower-cased), duplicates included. When all 17 palette colours are taken, the block at index `i` in block order falls back to `palette[i % 17]`. **Default colour.** A block with `colorAuto` follows the icon of its first product: its colour is that item's `iconColor` as it is (lower-case, not mapped onto the palette, so it can be any hue, including grey or dark); a missing or invalid one gives the least-used palette colour among the other blocks, the first on a tie, so the same blocks always give the same colour and undo, redo and a second **Default colour** do not re-roll it. `addBlock` and `addBlockForItem` (**Make in a new block…**) make blocks with `colorAuto`, and so does `resetBlockColor` (the tab menu's **Default colour**, which also re-picks right away, except for a block with no product, which keeps its colour until it has one). The store re-picks the colour when a command (including its undo and redo) changes the item of the first product to another item, which it reads from the loaded game data; adding a later product, or removing the last one, leaves the colour alone. Duplicates pick a random colour, preferring one no other block uses (never their source's), and do not follow; plans saved before the field existed load without it, so their colours stay as saved. `setBlockColor` (a swatch in the tab menu, which offers the palette; any `#rrggbb` is accepted, stored lower-case, and sharing is allowed) clears `colorAuto`. `setBlockColor` and `resetBlockColor` are undoable commands in the block's history (each remembers the colour and `colorAuto` it replaced); the store re-picks the colour of a block that an undo or redo leaves with `colorAuto` set, so undoing a pick back to the default never restores a stale colour. The palette and these rules live in `src/data/blockColors.ts`; the palette itself avoids the hues that carry meaning in the summary panes (teal, amber, grey), which a default colour taken from an icon may not.

**Connections.** A connection is stored on the *consumer* block and points at its
source by id, so renaming a block changes nothing and a source is never modified
by its consumers. A block must not connect to itself or twice to the same
`(fromBlockId, itemId)`, and a connection must not supply one of the consumer's own products. The store enforces all three (rules in
`src/store/connections.ts`) when a connection is added, on redo of an add and on undo of a
removal (a command that is no longer legal is dropped from the history instead of applied).
Adding a product does not remove an existing connection for the same item: such a connection stays
in the plan and the solver reads it as `unused` (a product is never fed). The connection actions
take an optional target block (default: the active one), and the undo entry goes to *that*
block's history. History is one timeline across blocks: every entry carries a sequence number
(`HistoryEntry`), `undo` takes the newest undo entry of any block, sets `activeBlockId` to its block and
runs it, `redo` takes the most recently undone entry the same way, a new edit clears every block's
redo stack, and a command that is no longer legal is removed with nothing else changing (no switch of
block). So an edit made on another block (e.g. from the block graph) is the next one undone, and
undoing it makes that block active.
Blocks may supply each other, directly or through other blocks (a loop of
two or more blocks, see [solver.md](solver.md#loops)); the store does not restrict that.
Deleting a block removes the connections
that read from it, and its entries from every served list (`removeBlock`), but imported or hand-edited JSON can still
contain a source that does not exist or a block connected to itself: the solver ignores those
connections and reports them as `missing-source` / `self`. Plans saved before
connections existed have no `inputConnections` field and load with `[]`. A connection may carry
an optional `maxRate` (items/min, > 0): the most the consumer takes over it. Absent or `0` means
no limit (`0` loads as an absent key; unlike `pinnedRate`, whose `0` loads as a present `undefined`); clearing a limit deletes the key; a duplicated
block or plan copies it. A connection stores no kind: it is a *request* when its item is one of the source's products and *take existing* otherwise (see [solver.md](solver.md#requests)). The store does not refuse a request that closes a cycle of requests (the solver solves the cycle in rounds), nor one whose source receives the item (the menus disable it; the solver ignores it). Making an item a product can turn takes into requests, which the UI confirms first; undo and redo of product commands apply without asking, in the block that holds the entry (which undo makes active) (`addProduct(product, toBlockId?)` can add to another block, as the connection commands can: the history entry goes to that block, and the Sources list's *Make it a product* uses it). `removeProduct` undo restores the product at its old index, because the order is the display order and the first product sets an auto colour; `addProduct` refuses an item that is already a product. `moveProduct(productId, toIndex)` reorders the active block's products as an undoable command (a no-op, with no history entry, when the product would not move or is unknown): `toIndex` is an insertion index in the current order, clamped to `[0, length]`, the same convention as `moveBlock`, so `index + 2` moves a product one place later. `moveProductBy(productId, -1 | 1)` is the one-place form for menus: it resolves the product's current index when called (so a menu opened before the order changed cannot act on a stale index) and delegates to `moveProduct`. The shared arithmetic is `insertionTarget` in `src/utils/insertionTarget.ts`. An undo of a move restores the block colour by re-picking the default colour (as `removeProduct` and `addProduct` do), not from a stored value, so it is exact unless the first product has no icon colour and another block's colour changed in between. The order is persisted as array order, with no shape change, and the block colour rule above applies: a move that changes the first product re-picks an auto colour (and the tab icon), and its undo restores it. **Make in a new block.** `addBlockForItem` appends a block with the item as a product (no `extraRate`), makes it active, and adds the request to the *consumer's* history. Block creation itself is not undoable (like `addBlock`), so undoing (which makes the consumer active) removes the connection and leaves the block, and redo is dropped if the block was deleted meanwhile. How the
solver uses connections is in [solver.md](solver.md#connections-between-blocks).

### SubPlan

```ts
interface SubPlan {
  id: string
  name: string
  nodes: RecipeNode[]
  subPlans: SubPlan[]
  area?: boolean      // true: solved as a separate area; absent (or false): only organises rows
  sourceRules?: Record<string, AreaSourceRule>  // item id -> the area's rule; only on areas; absent when none
  createdAt: string   // ISO datetime
  updatedAt: string   // ISO datetime
}
```

Sub-plans group rows (the "sub-factories" in the production table). They carry
no goals: `flattenBlock` (`src/solver/index.ts`) collects every node in the tree
into one flat list before solving. A sub-plan with `area: true` is also a
separate area in the solve (see [solver.md](solver.md#areas)): `flattenBlock`
lists the areas, and a recipe can then have a row in each. The key is omitted
when the toggle is off, so a plan without areas keeps its saved shape. A new
block's root sub-plan is named `"Main"`; the root is always an area.

A nested sub-plan is referenced twice: the `SubPlan` object lives in its parent's
`subPlans`, and a `SubPlanNode` in the parent's `nodes` marks where the group is
displayed in the row order. The two always name the same parent: the table follows
the handles and the solver's areas follow `subPlans`, so a sub-plan stored under
another plan than the one holding its handle would put its rows in the wrong area.
Moving a handle to another plan (`moveNode`) moves the `SubPlan` with it.

**Area source rules.** `sourceRules` on a sub-plan is the area's own rule per item (an `AreaSourceRule`: the `makeHere` and `importOff` keys of a block's `SourceRule` plus `areasOff`, the areas of the block it takes nothing of the item from). An entry replaces the block's rule for that item as a whole, it does not merge with it; an item with no entry follows the block's rule. Unlike a block's rule, a rule with no key is kept: it says Make it here, Import on, which can differ from the block's rule. Rules sit only on areas; the root holds some only in a block that has areas, and when the last area goes the root's rules go with it (a root rule in a block without areas is removed on load). A rule is never stored empty: the `areasOff` key is absent when no area is switched off, and `sourceRules` is absent when the area has no rule. `BlockSchema` cleans them on load (`cleanAreaRules`, [src/data/subPlanTree.ts](../src/data/subPlanTree.ts)): the key goes from a plan that is not an area, an `areasOff` id that names no area of the block or the area itself is dropped, repeats are dropped, and an empty `areasOff` loses its key while the rule stays; a malformed rule (`importOff: false`, an unknown `makeHere`, an `areasOff` that is not a list of strings) rejects the load, as a malformed served list does. The store writes them with four commands on the active block, each undoable: `setAreaMakeHere(areaId, itemId, makeHere)`, `toggleAreaImportOff(areaId, itemId)`, `toggleAreaSupplier(areaId, itemId, otherAreaId)` (appends the id to `areasOff`, or removes it) and `clearAreaRule(areaId, itemId)`. An area with no rule of its own starts from the block's rule (its `makeHere` and `importOff`, without `areasOff`) and gets a full rule. A command that names something that is not an area of the block (the root counts only in a block with areas), a `toggleAreaSupplier` whose other area is the area itself or not an area, a `setAreaMakeHere` that would not change the effective rule, or a `clearAreaRule` with no rule to clear, does nothing and leaves no history entry. An entry keeps its place in the map when it changes; one removed by `clearAreaRule` comes back at its old place on undo. `setSubPlanArea(off)` and `removeSubPlan` remove the rules of the areas that go (and the root's when the last area goes) and the `areasOff` ids that name them, in the same command (`cutAreaRules`, [src/store/areaRuleCuts.ts](../src/store/areaRuleCuts.ts)); undo restores them. Cloning a sub-plan tree, a block or a plan, and `duplicateSubPlanTo`, copy the rules with each `areasOff` id carried to the copy of that area; an id with no copy in the clone (an area outside a duplicated sub-factory) is dropped, and an emptied `areasOff` loses its key. The solver reads `makeHere`, `importOff` and `areasOff` of each area's rules (see [solver.md](solver.md#areas)); the UI reads `areasOff` only through the solver's routes.

### RecipeNode

A discriminated union on `kind`. Nodes are authored by the user (added through the
recipe picker); the solver never creates or removes them.

```ts
type RecipeNode = GameRecipeNode | SubPlanNode

interface GameRecipeNode {
  kind: 'game-recipe'
  id: string
  recipeId: string
  machineId?: string            // undefined = the plan's effective default for recipe.category (horizon default, then defaultMachineOverrides); otherwise any machine crafting the category or one of the recipe's additionalCategories
  modules: ModuleConfig[]
  beaconConfigs?: BeaconConfig[]   // absent = no beacon (never []); the solver sums them
  pinnedRate?: number           // > 0; fixes the recipe's executions per minute
  neighbourCount?: number       // reactor rows: average adjacent working reactors; > 0 (0 → undefined)
  fuelItemId?: string           // burner rows: the fuel item burnt; absent or not accepted = the machine's default fuel (horizon-aware)
  byproductPolicy: Record<string, 'discard' | 'feed-back'>   // per product item id
  primaryProduct?: string       // which output the UI treats as the product
  byproductConsumer?: boolean   // run only to absorb surplus, see solver.md, Absorber chains
  absorberFeeder?: boolean      // also run for absorber chains, see solver.md, Absorber chains
}

interface SubPlanNode {
  kind: 'subplan'
  id: string
  subPlanId: string             // id of a SubPlan in the parent's subPlans
}
```

- **Legacy nodes.** `RecipeNodeSchema` injects `kind: 'game-recipe'` into any
  node that has no `kind`, so plans saved before sub-plans existed still load.
- **`beaconConfigs`.** The beacon configurations around the machine; the solver sums their
  effects (see [solver.md](solver.md#machine-count-and-power)). Absent means no
  beacon: the store removes the key when the last configuration goes, the load migration drops
  an empty list, and readers still treat a missing key as `[]`. Order is kept and matters to "apply to every row" and to the snapshot.
  There is no cap on the count. Plans saved with the former single `beaconConfig` load as a
  one-element list: the node preprocess (`migrateRecipeNode`, run for every node at any
  sub-plan depth) always drops `beaconConfig` and, when `beaconConfigs` is absent, sets it to
  `[beaconConfig]`. The migration is pure and idempotent, a non-empty `beaconConfigs` wins when both keys are
  present (an empty one is dropped first, so it does not hide the legacy value), and an invalid legacy value (including `null`) is wrapped as it is, so the schema
  rejects it as before. The same preprocess then migrates each configuration (`migrateBeaconConfig`): the former
  single `moduleId` becomes `modules: [{ moduleId, count: modulesPerBeacon }]` (an absent or empty `moduleId` becomes `[]`),
  a `modules` list that is present wins over `moduleId`, and `moduleId` is always dropped. Old plans load with the same numbers;
  plans saved by this version lose their modules when loaded by an older build (it ignores `modules`).
- **`pinnedRate`.** The solver uses it as an equality constraint on the recipe's
  throughput (executions per minute). The preprocess coerces `0` to `undefined`
  so a plan saved with a zero pin still loads. The unit is runs, not items: the UI
  shows and edits the primary product's rate and converts with that product's
  items per run.
- **`neighbourCount`.** Reactor rows: the average number of adjacent working reactors per reactor (fractional allowed). The heat product is multiplied by `1 + Machine.neighbourBonus × neighbourCount`; ignored when the row's machine has no `neighbourBonus`. The preprocess coerces `0` to `undefined`; negatives fail to load. Optional, so older plans load unchanged. See [solver.md](solver.md#machine-count-and-power).
- **`fuelItemId`.** Burner and fluid-burner rows: the item or fluid the machine burns. An id the row's machine does not accept (unknown, hidden, wrong category, burnt result, not a fuel) is ignored (an item id on a fluid-burner too), so the row burns the machine's default fuel (the lowest `fuelValueKj`, then id, among the accepted fuels inside the research horizon, or among all of them when none is inside); the id is kept, so changing the machine does not clear it. Optional, so older plans load unchanged. See [solver.md](solver.md#burner-fuel).
- **`byproductPolicy`.** Missing entries mean `'feed-back'`. See
  [solver.md](solver.md) for how `'discard'` is applied.
- **`primaryProduct`.** Override of the recipe's main product: it decides which
  output appears in the row's Products cell (the rest go to Byproducts) and
  which icon represents the recipe. A block without areas ignores it in the
  solve; with areas it decides the item the row is dedicated to (see
  [solver.md](solver.md#areas)).
- **`byproductConsumer`.** See [solver.md](solver.md). The UI hides the pin
  control on such nodes.
- **`absorberFeeder`.** Feed absorbing rows: the row also runs for absorber chains when other rows use its product (see [solver.md, Absorber chains](solver.md#absorber-chains), *Marked feeders*). Ignored on a pinned row and on a byproduct consumer; the UI hides the pin control on a marked row. Not copied by Build also in.

### ModuleConfig and BeaconConfig

```ts
interface ModuleConfig {
  moduleId: string
  count: number                   // int > 0
}

interface BeaconConfig {
  beaconId?: string               // BeaconEntity id; absent on configs made without beacon data
  modules: ModuleConfig[]         // the modules in each beacon's slots, a multiset; [] = no module
  beaconCount: number             // int >= 0
  modulesPerBeacon: number        // int > 0; the slots per beacon, read when beaconId is unknown
  distributionEfficiency: number  // >= 0
  machinesPerBeacon?: number      // >= 1, fractions allowed; machines sharing one beacon; absent = 1
}
```

`machinesPerBeacon` only divides the beacon count the row's power is charged for (`beaconCount / machinesPerBeacon` beacons per machine); the effects stay per machine. The side panel removes the key when it is set back to 1. There is no migration: a build older than the field drops it silently when it loads a plan.

A `BeaconConfig` with an empty `modules` list is valid: the beacon is placed but holds no module, so the solver
ignores it and the snapshot does not send it. `modules` works like `GameRecipeNode.modules`: slots fill in list order
(the side panel shows one button per slot over that list), a count above the slots (overflow) is allowed and counted, and
each module is edited on its own. A node holds a list of configurations (`beaconConfigs`).

The total module count on a node is kept within the machine's `moduleSlots` by the
UI, not by the schema. When `beaconId` is set, the beacon modal copies the
entity's `moduleSlots` and `distributionEfficiency` into the config; the effects
read only the config fields, and the beacon power reads the entity's `energyUsageKw` and `drainKw` by `beaconId`.

---

## Solver state (transient)

Defined in `src/data/types.ts`. Not persisted and not validated by Zod; produced
by `solveAll()` (one `SolverResult` per block) and held in `solverStore`. All rates
are per minute.

```ts
interface SolverResult {
  nodes: SolvedNode[]
  unsatisfied: UnsatisfiedItem[]
  warnings: SolverWarning[]
  areas?: SolvedArea[]   // only when a sub-factory is a separate area; table order, root first
  areaRoutes?: AreaRoute[]   // present exactly when `areas` is; sorted by item id, sender rank, receiver rank (outside last)
  conversions?: FluidConversion[]   // present only when non-empty: what a split fluid's made temperatures moved to the ranges its rows take, rate above FLOW_TOLERANCE
}

// What a split fluid's flow carries (see solver.md, "Fluid temperatures"): a made temperature (`at`, null = unknown) or a range a row accepts ({} = any).
type FluidTag = { at: number | null } | { min?: number; max?: number }

interface FluidConversion {
  itemId: string
  from: FluidTag         // `{ at }`
  to: FluidTag           // a range
  rate: number           // items/min
  areaId?: string        // blocks with areas: the area that converts it
  supplied?: true        // the conversion takes a key a connection supplies: received, not made here
}

interface AreaRoute {
  itemId: string
  temp?: FluidTag        // a split fluid only
  from?: string          // area id; absent = from outside the block
  to?: string            // area id; absent = to outside the block
  rate: number           // items/min
  supplied?: number      // on an outside leg into an area of an intermediate two areas or more touch: the part of `rate` that is connected supply, only above FLOW_TOLERANCE (absent = 0). The rest is imported, or missing where the area's rule has Import off (`outsideLegParts`)
}

interface SolvedArea {
  areaId: string         // root plan id or sub-plan id
  receives: AreaFlow[]
  sends: AreaFlow[]
}

interface AreaFlow {
  itemId: string
  rate: number           // items/min, net over the area's rows
  boundary: boolean      // the block also imports (receives) or exports (sends) the item
  temp?: FluidTag        // a split fluid only
}

interface SolvedNode {
  recipeNodeId: string                 // GameRecipeNode.id
  inputRates: Record<string, number>   // itemId -> items/min consumed
  outputRates: Record<string, number>  // itemId -> items/min produced (gross)
  throughput: number                   // recipe executions/min
  machineCountExact: number
  machineCountCeil: number
  powerKw: number                      // machines plus beacons; a burner row with fuel data: its beacons only
  beaconPowerKw: number                // the beacons' part of powerKw (0 without beacons); not in the snapshot
  fuelItemId?: string                  // burner rows: the fuel burnt (already in inputRates)
  feedsAbsorber?: true                 // a row that only runs to feed an absorbing row, while it runs; never `false`
  outputTags?: Record<string, FluidTag>  // split fluids only, present when the row makes one: the temperature it is made at (one per fluid)
  inputTags?: Record<string, FluidTag>   // split fluids only, present when the row takes one: the range it accepts
}

interface UnsatisfiedItem {
  itemId: string
  rate: number   // items/min that must come from outside the block
  temp?: FluidTag  // a split fluid only: the range the import or the shortfall is for ({} = any); a plain item has none
}

type SolverWarning =
  | { type: 'no-recipe'; itemId: string }
  | { type: 'duplicate-recipe'; recipeId: string; count: number; areaId?: string }  // areaId only with areas
  | { type: 'infeasible-pins'; recipeIds: string[]; conflict?: true }  // conflict: the elastic solve failed too (the pins conflict, or a locked item cannot be made whatever the pins), values arbitrary; absent: the pins hold and products fall short, recipeIds are the pins that bind where the solver can tell, else all
  | { type: 'unbounded-absorber'; recipeIds: string[] }  // a feasible solve came back unbounded and the re-solve at ordinary costs was not feasible either: values arbitrary; recipeIds are the block's rewarded rows (may be empty)
  | { type: 'absorber-idle'; recipeIds: string[] }  // a feasible solve came back unbounded (a rewarded row earns more per run than what it takes costs), so the block was solved again with every absorber reward off: those rows run only where a pin or a goal needs them, rates reliable; recipeIds as unbounded-absorber
  | { type: 'unbounded-source'; blockIds: string[] }  // added by solveAll: the block receives from these blocks, whose rates are arbitrary (unbounded-absorber, or fed by one)
  | { type: 'overconstrained'; surplusItems: { itemId: string; rate: number; temp?: FluidTag }[] }
  | { type: 'coproduct-driven'; drivers: { recipeId: string; itemIds: string[]; throughput: number; needed: number }[] }  // executions/min summed over the recipe's rows: its rate, and what its other outputs need
  | { type: 'area-shortfall'; shortfalls: { areaId: string; itemId: string; rate: number; temp?: FluidTag }[] }
  | { type: 'area-cut-off'; cutOffs: { areaId: string; itemId: string; temp?: FluidTag }[] }
  | { type: 'loop-not-converged'; blockIds: string[]; rounds: number }
  | { type: 'request-loop-not-converged'; blockIds: string[]; rounds: number }
  | { type: 'take-credits-not-settled'; takes: { itemId: string; fromBlockId: string }[] }  // takes of the block the credit passes did not settle: each counts as 0 here
  | { type: 'no-fitting-temperature'; itemId: string; min?: number; max?: number; recipeIds: string[] }  // a range of a locked split fluid that nothing in the block makes (critical)
  | { type: 'connection-temperature'; connections: { connectionId: string; itemId: string; offered: { temperature: number; rate: number }[]; needed: { min?: number; max?: number; rate: number }[] }[] }  // a connection of a split fluid offers only known temperatures that fit none of the ranges the block still imports (not critical)
```

`unsatisfied` lists, in this order: goal shortfalls, intermediate slack (items the
LP had to import to balance), and raw-resource consumption. The UI shows it as the
Ingredients pane. A split fluid can appear once per range (`temp`); rates stay keyed by base
item everywhere (`inputRates`, `outputRates`, the snapshot), so every action that writes plan
state keeps acting on the item.

```ts
interface MultiBlockSolve {
  results: Record<string, SolverResult>  // blockId -> result, every block present
  flows: ConnectionFlow[]                // one per BlockConnection
  errors: Record<string, string>         // blockId -> message for a block whose solve threw
  loops: BlockLoop[]                     // one per loop of blocks that supply each other; [] when there is none
  requestLoops: BlockLoop[]              // one per cycle of requests (blocks that request from each other); [] when there is none
  served: Record<string, Record<string, ServedList>>  // sourceBlockId -> itemId -> who was served, in order; only items with a consumer; {} with none
}

interface ServedList {
  consumers: ServedConsumer[]   // one per consumer block (one per entry for a block shown as areas), in the order served
  extra?: ServedExtra           // the source's own extra output of the item, when it has one
}

interface ServedConsumer {
  blockId: string
  connectionId: string          // its counting connection from the source
  kind: ConnectionKind
  share: number                 // items/min asked or credited (a request's amount, a take's credit; 0 when none); for a pair a served list ranks, not the grant the solve reserved
  got: number                   // items/min delivered
  areaId?: string               // set when this line is one area of the consumer block (the block's areas that need the item, ≥ 2, or an area entry of the list); then share, got and need are this area's part. Absent: the line is the whole block
  need?: number                 // items/min of the consumer's need still uncovered when the request pass reached this take; only for a take the pass reached
  notCredited?: true            // a take the request pass flushed while it was blocked and the credit passes did not settle (or a split fluid's), a cycle member's take, or takes that wait on each other: `share` is 0 whatever the list says
  parts?: { temp: FluidTag; share: number; got: number }[]  // a split fluid, block lines only: the line's share and got per key, in the order of ConnectionFlow.parts
  groupInListOrder?: true       // a member of a group of takes the request pass could not share by need (a need, the source or the ranks above not known in time, a member whose group take is not its first of the item, or a consumer of the pair in a cycle of requests): credited and served in list order, not by weights
}

interface ServedExtra {
  place: number                 // consumers served before it (all of them unless a served list puts the extra higher)
  asked: number                 // Σ extraRate of the source's products of the item
  got: number                   // min(asked, what the source has left)
}

interface BlockLoop {
  blockIds: string[]            // member order: the entry block first, then topologically (only cycle-closing connections run backwards)
  connectionIds: string[]       // in-loop connections: members in order, each in inputConnections order
  backConnectionIds: string[]   // connections whose source comes later in blockIds than its consumer
  rounds: number                // rounds solved (demand rounds for a cycle of requests)
  converged: boolean
}

interface ConnectionFlow {
  connectionId: string
  fromBlockId: string
  toBlockId: string
  itemId: string
  available: number   // items/min this consumer could take: the source's unclaimed offer, limited by maxRate
  capped: boolean     // true when maxRate is below the source's unclaimed offer (the limit bounds `available`; for a request, true only when the limit cut the request and the source offered at least the limit)
  rate: number        // items/min actually delivered
  status: ConnectionFlowStatus
  loop?: true         // both ends are members of one loop
  kind: ConnectionKind             // 'request' (the item is a product of the source and the request applies) | 'take'
  requested?: number               // present iff kind is 'request': items/min the consumer asked the source to make (may be 0)
  requestIgnored?: RequestIgnoredReason  // the item is a product of the source but the request is not applied; the connection takes existing output
  parts?: ConnectionPart[]         // a split fluid only: rate, available and requested above, per key (made temperatures ascending with unknown last, then ranges by minimum, open first, then maximum); a key with no rate, no offer and nothing requested is left out
}

interface ConnectionPart {
  temp: FluidTag                   // the key: a made temperature (a take) or a range (a request)
  rate: number                     // items/min delivered of it
  available: number                // items/min the source had on offer of it (capped by maxRate)
  requested?: number               // iff the flow is a request: items/min asked at this range
}

type ConnectionKind = 'request' | 'take'
type RequestIgnoredReason = 'request-loop' | 'source-receives' | 'duplicate'  // request-loop: closes a cycle of requests whose demand did not settle

type ConnectionFlowStatus = 'ok' | 'unused' | 'limited' | 'missing-source' | 'self'
```

`unused` means nothing is delivered and the consumer does not need an outside
supply of the item; `limited` means the consumer takes everything the connection
allows (the source's offer or its `maxRate`; `capped` tells which) and still imports
the item. `missing-source` and `self` flows have `rate` and
`available` 0. `kind` is `'request'` iff `requested` is present; `requestIgnored` is present iff the item is a product of the
source but the request is not applied (and then `kind` is `'take'`), for connections with an existing source other than
the block itself (`duplicate`: the connection repeats an earlier (source, item) pair of the same block, which only imported JSON can produce).

What triggers each warning is described in [solver.md](solver.md); how the UI
presents them is in [ui.md](ui.md).

---

## Snapshot (in-game viewer)

A snapshot is a projection of the plan and its `MultiBlockSolve` for the in-game viewer: only what the in-game table draws, with ids the game knows (no icons, no display names of game objects). Warnings, connections between blocks, areas and power are not part of it, nor is the absorber mark (`byproductConsumer`, `absorberFeeder`, `feedsAbsorber`); the web planner is where those are dealt with. It is transient like the solver state and never stored. `src/snapshot/schema.ts` defines it as a Zod schema (types via `z.output`, `SNAPSHOT_VERSION` = 1); `projectSnapshot` in `src/snapshot/project.ts` builds it; `contract/snapshot.schema.json` (generated by `npm run contract` with `z.toJSONSchema`) and `contract/fixtures/*.json` are the checked-in contract the mod and the bridge test against. A unit test fails when either differs from a fresh generation.

```ts
interface Snapshot {
  v: 1                                // SNAPSHOT_VERSION
  dataSet: PlanDataSetStamp           // as in an exported plan; unknown keys rejected
  blocks: SnapshotBlock[]             // tab order; blocks are referred to by index in this array
}

interface SnapshotBlock {
  name: string
  color: string                       // '#rrggbb'
  products: SnapshotItemRate[]        // items/min: extraRate plus what other blocks request 
  groups?: SnapshotGroup[]            // the sub-factories that hold rows at any depth, pre-order (a parent before its children); present only when there is one
  rows: SnapshotRow[]                 // the plan's rows in table order, solved or not
  imports: SnapshotItemRate[]         // items/min: SolverResult.unsatisfied, one entry per base item (summed over ranges), in order of first appearance
  error?: string                      // the solver's message when the block's solve failed
}

interface SnapshotGroup {
  name: string
  parent?: number                     // index into the block's groups, always lower than this group's own; absent for a top-level sub-factory
  area?: true                         // the sub-factory is a separate area
}

type SnapshotItemType = 'item' | 'fluid' | 'virtual'   // virtual: the electricity and heat pseudo-items, ids 'electricity' and 'heat'
interface SnapshotItemRef { id: string; type: SnapshotItemType }
interface SnapshotItemRate extends SnapshotItemRef { rate: number }   // items/min
interface SnapshotOutputRate extends SnapshotItemRate { primary?: true }   // an output of a row: `primary` marks the row's dedicated product, omitted otherwise

// A row is a game row or a synthetic row.
interface SnapshotRowBase {
  machine?: string                    // the machine the solver used: the row's own, else the default under the plan's horizon and overrides; absent when there is none
  group?: number                      // index into the block's groups: the innermost sub-factory the row sits in; absent for a row of the root plan
  machines?: number                   // machineCountExact
  machinesCeil?: number               // machineCountCeil, an integer
  throughput?: number                 // executions/min
  inputs?: SnapshotItemRate[]         // SolvedNode.inputRates: items/min consumed; omitted when empty or unsolved
  outputs?: SnapshotOutputRate[]      // SolvedNode.outputRates: items/min produced (gross); same rules
  modules?: { id: string; count: number }[]   // the machine's own modules, in order; omitted when none
  beacons?: { id: string; count: number; modules: { id: string; count: number }[] }[]   // beacon configurations in plan order: beacon entity, beacons per machine, the modules of one beacon
}
interface SnapshotGameRow extends SnapshotRowBase { recipe: string }   // the id as in the plan, even when the data set lacks it
interface SnapshotSyntheticRow extends SnapshotRowBase {               // a mining:, offshore: or power: recipe
  kind: 'mining' | 'offshore' | 'power'
  product?: SnapshotItemRef           // the recipe's main product; absent when the data set lacks the recipe
}
```

Rules:

- **No `null`.** The Lua JSON decoder's handling of `null` is undocumented, so an absent value is an omitted key. Every object is closed (unknown keys are rejected).
- **Rates** (rates, machine counts, throughput) are rounded to three decimals. A solved value that is not a finite non-negative number (or, for `machinesCeil`, not an integer) is omitted from its row; a required rate (product, import) with such a value is sent as 0, so one bad value never invalidates the snapshot.
- **No exporter-invented ids.** The `mining:*`, `offshore:*` and `power:*` recipes (`src/data/syntheticRecipes.ts`) and the `power:electricity` and `power:heat` items (`src/data/electricity.ts`) are not game prototypes, so no game-id field contains `:`. A row of such a recipe has `kind` and `product` instead of `recipe`; electricity and heat are sent as `{ id: 'electricity', type: 'virtual' }` and `{ id: 'heat', type: 'virtual' }` everywhere an item appears, and the reader exempts `virtual` from its id check and draws it itself.
- **Item rates per row.** `inputs` and `outputs` come from the solver's `inputRates` and `outputRates`, in the solver's order, rounded to three decimals. Rates that are zero (also after rounding) or not a finite non-negative number are dropped, and so are the electricity and heat items (their rate is MJ per minute, not an item count). A solar panel or other electricity-only power row therefore has neither list, while a boiler or steam-engine row of the Seablock data set keeps its water, fuel and steam. A list with nothing left, and a row with no solved node, omit the key. In `outputs`, the item the row is built for (`dedicatedProduct`: the node's `primaryProduct`, else the recipe's `mainProduct`, else its first product) carries `primary: true` (none is flagged when the recipe's `mainProduct` is `null`, explicitly multi-output, and the node has no `primaryProduct`; a synthetic row's `product` is the same item, falling back to the first product); the other outputs, the byproducts, do not, and neither does any input. A row with no recipe in the data set or no solved node flags nothing, and neither does a dedicated product dropped for a zero rate. The key is optional and `v` stays 1: the mod ignores keys it does not know, and without any flag it ranks a sub-factory's net products by rate only, as it did before the key existed. The mod ranks a sub-factory's net products with those flagged in any of its rows (nested ones too) first, then by rate; its icon is the first of them. Limitation: the flag is not netted against consumption, so an item one row makes as its product and another row nearly consumes entirely still ranks as a product at its small net rate, ahead of a larger byproduct.
- **Modules and beacons.** `modules` is the node's own modules (`moduleId` as `id`); a module entry with an empty `moduleId` (an empty slot) is skipped. `beacons` holds every beacon configuration of the node that has something to place, in plan order: a config with a `beaconId` (a config made without beacon data has none), a `beaconCount` above 0 and at least one module with a non-empty id and a positive count is sent as `{ id: beaconId, count: beaconCount, modules }`; any other is skipped and leaves no hole in the list. There is no cap on the number of configurations. A config's `modules` are its module slots in plan order truncated at the beacon type's slot count, then with repeated ids merged (first appearance order) and empty ids and counts of 0 or less dropped, so a partly filled beacon sends its real count and a beacon with mixed modules sends each of them. The slot count is `moduleSlots` of the data set's beacon, else (when it is 0 or absent) the config's `modulesPerBeacon`; there is no cap when that is 0 or less, and truncation only matters for a hand-edited plan. `beacons` is left out when no config is sendable, never `[]`. Both keys are sent for solved and unsolved rows alike, since they come from the plan.
- **Sub-factory groups.** A sub-plan that holds a recipe row at any depth becomes a group, numbered on entering it while walking in table order, so a parent has a lower index than its children. `parent` is the enclosing sub-plan's group (absent at the top level, where the root plan is not a group) and `area: true` marks a separate area. A sub-plan with no rows at any depth is not sent, and a block without any sends no `groups`. Rows stay in table order, which is not contiguous per group: a sub-factory's rows sit where its handle is, so the plan `P[a, S, b]` gives the rows' groups `P, S, P`. A group's rows are only ever interrupted by its own descendants. `group` on a row is the innermost group it sits in.
- **Item types** come from the loaded game data; an item id it does not know is sent as `item`.
- **The machine** of a row is resolved as the solver wiring does (`resolveRowMachine`, over the plan's `horizonTechnologyIds` and `defaultMachineOverrides`), so it is the machine the solve used.
- **Rows mirror the plan.** A row with no solved node (every row of a failed block, or a row whose recipe the data set lacks) keeps its ids and omits the solved values; an unknown recipe id is kept so the mod can list it.
- **A block whose solve failed** (`MultiBlockSolve.errors`) stays in the snapshot, in its place, with name, colour, products, the solver's message in `error`, its rows without solved values, and the `imports` of its result (the solver leaves them empty).
- **Not sent: warnings, connections, areas and power.** The solver's warnings, the flows into a block, the block's area names, a row's area index and its power draw (`powerKw`) are left out: the in-game table draws none of them. A separate area survives only as `area: true` on its group.
- **Not part of the snapshot:** a snapshot id and any chunking or transport field; those belong to the wire protocol.
