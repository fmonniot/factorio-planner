import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import {
  parseGameData,
  parseModSet,
  loadGameDataFromJson,
  parseAppState,
  parsePlanIndex,
  parseLegacyPlanIndex,
  parsePlanDataSetStamp,
  AppStateLoadError,
  GameDataLoadError,
} from './loader'
import { SubPlanSchema, migrateBeaconConfig } from './schema'
import { computeNodeEffects } from '../solver/effects'
import { BLOCK_PALETTE } from './blockColors'
import { ZodError } from 'zod'
import type { GameData, SubPlan, GameRecipeNode } from './types'

// ---------------------------------------------------------------------------
// Local helpers that mirror the old parsePlan / loadPlanFromJson API
// ---------------------------------------------------------------------------

function parsePlan(raw: unknown): SubPlan {
  const result = SubPlanSchema.safeParse(raw)
  if (!result.success) throw result.error
  return result.data
}

function loadPlanFromJson(json: string): SubPlan {
  return parsePlan(JSON.parse(json))
}

// ---------------------------------------------------------------------------
// Minimal valid fixtures
// ---------------------------------------------------------------------------

const minimalItem = {
  id: 'iron-plate',
  name: 'Iron Plate',
  type: 'item' as const,
  iconPath: 'icons/iron-plate.png',
}

const minimalFluid = {
  id: 'water',
  name: 'Water',
  type: 'fluid' as const,
  iconPath: 'icons/water.png',
}

const minimalRecipe = {
  id: 'iron-plate-recipe',
  name: 'Iron Plate',
  category: 'smelting',
  craftingTime: 3.2,
  ingredients: [{ itemId: 'iron-ore', type: 'item' as const, amount: 1 }],
  products: [{ itemId: 'iron-plate', type: 'item' as const, amount: 1 }],
  madeIn: ['electric-furnace'],
  allowProductivity: true,
}

const minimalMachine = {
  id: 'electric-furnace',
  name: 'Electric Furnace',
  type: 'furnace' as const,
  craftingSpeed: 2,
  energyUsageKw: 180,
  energyType: 'electric' as const,
  drainKw: 6,
  moduleSlots: 2,
  allowedEffects: ['speed' as const, 'productivity' as const, 'consumption' as const],
  craftingCategories: ['smelting'],
  iconPath: 'icons/electric-furnace.png',
}

const minimalModule = {
  id: 'productivity-module-3',
  name: 'Productivity Module 3',
  category: 'productivity',
  tier: 3,
  effects: { productivity: 0.1, speed: -0.15, consumption: 0.8 },
  limitation: [],
  limitationBlacklist: [],
}

function minimalGameData(): GameData {
  // The literal omits fields with Zod-applied defaults (subgroup, order, hidden,
  // beacons, itemGroups, itemSubgroups). Cast through unknown — the parser tests
  // here exercise loadGameDataFromJson, which fills those defaults at runtime.
  return structuredClone({
    factorioVersion: '2.0.28',
    modSet: { base: '2.0.28', nullius: '1.8.6' },
    items: { 'iron-plate': minimalItem, water: minimalFluid },
    recipes: { 'iron-plate-recipe': minimalRecipe },
    machines: { 'electric-furnace': minimalMachine },
    modules: { 'productivity-module-3': minimalModule },
    defaultMachines: { smelting: 'electric-furnace' },
  }) as unknown as GameData
}

// minimalPlan is a SubPlan as returned by the schema after migration:
// no goals, no noImportItems — those live on the Block now.
function minimalPlan(): SubPlan {
  return structuredClone({
    id: 'plan-1',
    name: 'Test Plan',
    nodes: [
      {
        kind: 'game-recipe' as const,
        id: 'node-1',
        recipeId: 'iron-plate-recipe',
        modules: [{ moduleId: 'productivity-module-3', count: 2 }],
        byproductPolicy: {},
      },
    ],
    subPlans: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  }) as SubPlan
}

// ---------------------------------------------------------------------------
// GameData — happy path
// ---------------------------------------------------------------------------

describe('parseGameData', () => {
  it('accepts a valid minimal GameData object', () => {
    const data = parseGameData(minimalGameData())
    expect(data.factorioVersion).toBe('2.0.28')
    expect(Object.keys(data.items)).toHaveLength(2)
    expect(Object.keys(data.recipes)).toHaveLength(1)
  })

  it('accepts a fluid item without stackSize', () => {
    const data = parseGameData(minimalGameData())
    expect(data.items.water.stackSize).toBeUndefined()
  })

  it('accepts a product with probability', () => {
    const gd = minimalGameData()
    gd.recipes['uranium-processing'] = {
      id: 'uranium-processing',
      name: 'Uranium Processing',
      category: 'centrifuging',
      craftingTime: 12,
      ingredients: [{ itemId: 'uranium-ore', type: 'item', amount: 10 }],
      products: [
        { itemId: 'uranium-235', type: 'item', amount: 1, probability: 0.007 },
        { itemId: 'uranium-238', type: 'item', amount: 1, probability: 0.993 },
      ],
      madeIn: ['centrifuge'],
      allowProductivity: true,
      hidden: false,
      subgroup: '',
      order: '',
    }
    const data = parseGameData(gd)
    expect(data.recipes['uranium-processing'].products[0].probability).toBe(0.007)
  })

  it('accepts a product with ignoredByProductivity', () => {
    const gd = minimalGameData()
    gd.recipes['kovarex'] = {
      id: 'kovarex-enrichment-process',
      name: 'Kovarex Enrichment Process',
      category: 'centrifuging',
      craftingTime: 60,
      ingredients: [
        { itemId: 'uranium-235', type: 'item', amount: 40 },
        { itemId: 'uranium-238', type: 'item', amount: 5 },
      ],
      products: [
        { itemId: 'uranium-235', type: 'item', amount: 41, ignoredByProductivity: 40 },
        { itemId: 'uranium-238', type: 'item', amount: 2, ignoredByProductivity: 2 },
      ],
      madeIn: ['centrifuge'],
      allowProductivity: true,
      hidden: false,
      subgroup: '',
      order: '',
    }
    const data = parseGameData(gd)
    expect(data.recipes['kovarex'].products[0].ignoredByProductivity).toBe(40)
  })

  it('accepts a recipe with mainProduct = null (multi-output)', () => {
    const gd = minimalGameData()
    gd.recipes['oil-processing'] = {
      id: 'oil-processing',
      name: 'Advanced Oil Processing',
      category: 'oil-processing',
      craftingTime: 5,
      ingredients: [
        { itemId: 'crude-oil', type: 'fluid', amount: 100 },
        { itemId: 'water', type: 'fluid', amount: 50 },
      ],
      products: [
        { itemId: 'heavy-oil', type: 'fluid', amount: 25 },
        { itemId: 'light-oil', type: 'fluid', amount: 45 },
        { itemId: 'petroleum-gas', type: 'fluid', amount: 55 },
      ],
      madeIn: ['oil-refinery'],
      allowProductivity: false,
      mainProduct: null,
      hidden: false,
      subgroup: '',
      order: '',
    }
    const data = parseGameData(gd)
    expect(data.recipes['oil-processing'].mainProduct).toBeNull()
  })

  it('normalises mainProduct="" (explicit multi-output sentinel) to null', () => {
    // build-game-data.js emits "" when main_product is explicitly empty (multi-output).
    const gd = minimalGameData()
    ;(gd.recipes['iron-plate-recipe'] as Record<string, unknown>).mainProduct = ''
    const data = parseGameData(gd)
    expect(data.recipes['iron-plate-recipe'].mainProduct).toBeNull()
  })

  it('accepts an empty defaultMachines record', () => {
    const gd = minimalGameData()
    gd.defaultMachines = {}
    expect(() => parseGameData(gd)).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// Temperatures
// ---------------------------------------------------------------------------

describe('parseGameData — temperatures', () => {
  it('parses a bundle without temperature data, leaving the fields undefined', () => {
    const data = parseGameData(minimalGameData())
    expect(data.items.water.defaultTemperature).toBeUndefined()
    expect(data.items.water.maxTemperature).toBeUndefined()
    expect(data.recipes['iron-plate-recipe'].products[0].temperature).toBeUndefined()
  })

  it('keeps fluid temperatures and a product temperature', () => {
    const gd = minimalGameData()
    gd.items.steam = { ...minimalFluid, id: 'steam', name: 'Steam', defaultTemperature: 15, maxTemperature: 5000 } as unknown as GameData['items'][string]
    gd.recipes['iron-plate-recipe'].products = [
      { itemId: 'steam', type: 'fluid', amount: 1, temperature: 165 },
    ] as unknown as GameData['recipes'][string]['products']
    const data = parseGameData(gd)
    expect(data.items.steam.defaultTemperature).toBe(15)
    expect(data.items.steam.maxTemperature).toBe(5000)
    expect(data.recipes['iron-plate-recipe'].products[0].temperature).toBe(165)
  })

  it('accepts negative and zero temperatures', () => {
    const gd = minimalGameData()
    gd.items.water = { ...minimalFluid, defaultTemperature: -30, maxTemperature: 100 } as unknown as GameData['items'][string]
    gd.recipes['iron-plate-recipe'].products = [
      { itemId: 'water', type: 'fluid', amount: 1, temperature: 0 },
    ] as unknown as GameData['recipes'][string]['products']
    const data = parseGameData(gd)
    expect(data.items.water.defaultTemperature).toBe(-30)
    expect(data.recipes['iron-plate-recipe'].products[0].temperature).toBe(0)
  })

  it('rejects a non-numeric product temperature', () => {
    const gd = minimalGameData()
    gd.recipes['iron-plate-recipe'].products = [
      { itemId: 'water', type: 'fluid', amount: 1, temperature: '165' },
    ] as unknown as GameData['recipes'][string]['products']
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })
})

describe('parseGameData — burner fuel', () => {
  it('parses a bundle without fuel data, leaving the fields undefined', () => {
    const data = parseGameData(minimalGameData())
    for (const i of Object.values(data.items)) expect(i.fuelValueKj).toBeUndefined()
    for (const m of Object.values(data.machines)) {
      expect(m.fuelCategories).toBeUndefined()
      expect(m.effectivity).toBeUndefined()
    }
  })

  it('keeps item fuel fields and machine fuel categories and effectivity', () => {
    const gd = minimalGameData()
    const itemId = Object.keys(gd.items)[0]
    const machineId = Object.keys(gd.machines)[0]
    gd.items[itemId] = { ...gd.items[itemId], fuelValueKj: 4000, fuelCategory: 'chemical', burntResult: 'ash' } as GameData['items'][string]
    gd.machines[machineId] = { ...gd.machines[machineId], fuelCategories: ['chemical'], effectivity: 0.5 } as GameData['machines'][string]
    const data = parseGameData(gd)
    expect(data.items[itemId]).toMatchObject({ fuelValueKj: 4000, fuelCategory: 'chemical', burntResult: 'ash' })
    expect(data.machines[machineId]).toMatchObject({ fuelCategories: ['chemical'], effectivity: 0.5 })
  })

  it('rejects a non-positive fuel value', () => {
    const gd = minimalGameData()
    const itemId = Object.keys(gd.items)[0]
    gd.items[itemId] = { ...gd.items[itemId], fuelValueKj: 0 } as GameData['items'][string]
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })
})

describe('parseGameData — technologies', () => {
  it('defaults a bundle without technology data to empty collections', () => {
    const data = parseGameData(minimalGameData())
    expect(data.technologies).toEqual({})
    expect(data.startingRecipes).toEqual([])
  })

  it('normalises {} prerequisites to an empty list', () => {
    const gd = minimalGameData() as unknown as Record<string, unknown>
    gd.technologies = { electronics: { id: 'electronics', name: 'Electronics', prerequisites: {}, unlockedRecipes: {} } }
    const data = parseGameData(gd)
    expect(data.technologies.electronics.prerequisites).toEqual([])
    expect(data.technologies.electronics.unlockedRecipes).toEqual([])
  })

  it('strips unknown keys from a technology', () => {
    const gd = minimalGameData() as unknown as Record<string, unknown>
    gd.technologies = { electronics: { id: 'electronics', name: 'Electronics', prerequisites: [], unlockedRecipes: [], bogus: 10 } }
    const data = parseGameData(gd)
    expect(data.technologies.electronics).not.toHaveProperty('bogus')
  })
})

describe('parseGameData — technology cost and icon', () => {
  it('defaults iconPath and leaves cost undefined for an older bundle', () => {
    const gd = minimalGameData() as unknown as Record<string, unknown>
    gd.technologies = { electronics: { id: 'electronics', name: 'Electronics', prerequisites: [], unlockedRecipes: [] } }
    const t = parseGameData(gd).technologies.electronics
    expect(t.iconPath).toBe('')
    expect(t.cost).toBeUndefined()
  })

  it('keeps a cost, a null cost and a null count', () => {
    const gd = minimalGameData() as unknown as Record<string, unknown>
    const base = { prerequisites: [], unlockedRecipes: [] }
    gd.technologies = {
      a: { id: 'a', name: 'A', ...base, cost: { ingredients: [{ itemId: 'p', amount: 1 }], count: 10, time: 5 } },
      b: { id: 'b', name: 'B', ...base, cost: null },
      c: { id: 'c', name: 'C', ...base, cost: { ingredients: {}, count: null, time: 0 } },
    }
    const t = parseGameData(gd).technologies
    expect(t.a.cost?.count).toBe(10)
    expect(t.b.cost).toBeNull()
    expect(t.c.cost).toEqual({ ingredients: [], count: null, time: 0 })
  })
})

describe('parseGameData — extraction', () => {
  it('keeps a mining drill machine and the extraction flag of a recipe', () => {
    const gd = minimalGameData() as unknown as Record<string, Record<string, unknown>>
    gd.machines['electric-mining-drill'] = {
      ...minimalMachine, id: 'electric-mining-drill', type: 'mining-drill', craftingCategories: ['mining:basic-solid'],
    }
    gd.recipes['mining:iron-ore'] = {
      ...minimalRecipe, id: 'mining:iron-ore', category: 'mining:basic-solid', ingredients: [],
      products: [{ itemId: 'iron-ore', type: 'item', amount: 1 }], madeIn: ['electric-mining-drill'], extraction: true,
    }
    const data = parseGameData(gd)
    expect(data.machines['electric-mining-drill'].type).toBe('mining-drill')
    expect(data.recipes['mining:iron-ore'].extraction).toBe(true)
  })

  it('leaves extraction undefined on a recipe without the flag', () => {
    const data = parseGameData(minimalGameData())
    expect(data.recipes['iron-plate-recipe'].extraction).toBeUndefined()
  })
})

describe('parseGameData — power generation', () => {
  it('keeps a generator machine and the power flag of a recipe', () => {
    const gd = minimalGameData() as unknown as Record<string, Record<string, unknown>>
    gd.machines['steam-engine'] = {
      ...minimalMachine, id: 'steam-engine', type: 'generator', energyType: 'void', energyUsageKw: 0,
      craftingCategories: ['power:steam-engine'],
    }
    gd.recipes['power:steam-engine:steam'] = {
      ...minimalRecipe, id: 'power:steam-engine:steam', category: 'power:steam-engine',
      ingredients: [{ itemId: 'steam', type: 'fluid', amount: 30, minimumTemperature: 165 }],
      products: [{ itemId: 'power:electricity', type: 'fluid', amount: 0.9 }], madeIn: ['steam-engine'], power: true,
    }
    const data = parseGameData(gd)
    expect(data.machines['steam-engine'].type).toBe('generator')
    expect(data.recipes['power:steam-engine:steam'].power).toBe(true)
  })

  it('keeps a reactor machine and its neighbourBonus', () => {
    const gd = minimalGameData() as unknown as Record<string, Record<string, unknown>>
    gd.machines['nuclear-reactor'] = {
      ...minimalMachine, id: 'nuclear-reactor', type: 'reactor', energyType: 'void', energyUsageKw: 0,
      craftingCategories: ['power:nuclear-reactor'], neighbourBonus: 1,
    }
    const data = parseGameData(gd)
    expect(data.machines['nuclear-reactor']).toMatchObject({ type: 'reactor', neighbourBonus: 1 })
    expect(parseGameData(minimalGameData()).machines['electric-furnace'].neighbourBonus).toBeUndefined()
  })

  it('leaves power undefined on a recipe without the flag', () => {
    const data = parseGameData(minimalGameData())
    expect(data.recipes['iron-plate-recipe'].power).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// GameData — validation errors
// ---------------------------------------------------------------------------

describe('parseGameData — validation errors', () => {
  it('throws GameDataLoadError for non-object input', () => {
    expect(() => parseGameData('not an object')).toThrow(GameDataLoadError)
    expect(() => parseGameData(null)).toThrow(GameDataLoadError)
    expect(() => parseGameData(42)).toThrow(GameDataLoadError)
  })

  it('throws GameDataLoadError when factorioVersion is missing', () => {
    const gd = minimalGameData() as Record<string, unknown>
    delete gd.factorioVersion
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })

  it('throws GameDataLoadError when item type is invalid', () => {
    const gd = minimalGameData()
    ;(gd.items['iron-plate'] as Record<string, unknown>).type = 'tool'
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })

  it('throws GameDataLoadError when product amount is negative', () => {
    const gd = minimalGameData()
    gd.recipes['iron-plate-recipe'].products[0].amount = -1
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })

  it('throws GameDataLoadError when probability is out of range', () => {
    const gd = minimalGameData()
    gd.recipes['iron-plate-recipe'].products[0] = {
      ...gd.recipes['iron-plate-recipe'].products[0],
      probability: 1.5,
    }
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })

  it('throws GameDataLoadError when machine energyType is invalid', () => {
    const gd = minimalGameData()
    ;(gd.machines['electric-furnace'] as Record<string, unknown>).energyType = 'solar'
    expect(() => parseGameData(gd)).toThrow(GameDataLoadError)
  })

  it('includes readable issue descriptions in error message', () => {
    const gd = minimalGameData() as Record<string, unknown>
    delete gd.factorioVersion
    try {
      parseGameData(gd)
      expect.fail('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(GameDataLoadError)
      expect((e as GameDataLoadError).message).toContain('factorioVersion')
      expect((e as GameDataLoadError).issues.length).toBeGreaterThan(0)
    }
  })
})

// ---------------------------------------------------------------------------
// loadGameDataFromJson
// ---------------------------------------------------------------------------

describe('loadGameDataFromJson', () => {
  it('parses a valid JSON string', () => {
    const json = JSON.stringify(minimalGameData())
    const data = loadGameDataFromJson(json)
    expect(data.factorioVersion).toBe('2.0.28')
  })

  it('throws SyntaxError for malformed JSON', () => {
    expect(() => loadGameDataFromJson('{ bad json ')).toThrow(SyntaxError)
  })

  it('throws GameDataLoadError for valid JSON that fails schema', () => {
    expect(() => loadGameDataFromJson('"just a string"')).toThrow(GameDataLoadError)
  })
})

// ---------------------------------------------------------------------------
// Plan (SubPlan) — happy path
// ---------------------------------------------------------------------------

describe('parsePlan', () => {
  it('accepts a valid minimal plan', () => {
    const plan = parsePlan(minimalPlan())
    expect(plan.id).toBe('plan-1')
    expect(plan.nodes).toHaveLength(1)
  })

  it('accepts a plan with no nodes', () => {
    const plan = minimalPlan()
    plan.nodes = []
    expect(() => parsePlan(plan)).not.toThrow()
  })

  it('accepts a node with optional beacon config', () => {
    const plan = minimalPlan()
    ;(plan.nodes[0] as GameRecipeNode).beaconConfigs = [{
      modules: [{ moduleId: 'speed-module-3', count: 2 }],
      beaconCount: 8,
      modulesPerBeacon: 2,
      distributionEfficiency: 1.0,
    }]
    expect(() => parsePlan(plan)).not.toThrow()
  })

  it('accepts a beacon config without a module and keeps it without one', () => {
    const plan = minimalPlan()
    ;(plan.nodes[0] as GameRecipeNode).beaconConfigs = [{
      beaconId: 'beacon',
      modules: [],
      beaconCount: 4,
      modulesPerBeacon: 2,
      distributionEfficiency: 1.5,
    }]
    const parsed = parsePlan(plan)
    const cfg = (parsed.nodes[0] as GameRecipeNode).beaconConfigs?.[0]
    expect(cfg).toBeDefined()
    expect(cfg?.modules).toEqual([])
  })

  it('accepts a node with a pinned rate', () => {
    const plan = minimalPlan()
    ;(plan.nodes[0] as GameRecipeNode).pinnedRate = 10
    expect(() => parsePlan(plan)).not.toThrow()
  })

  it('normalises the neighbour count: 0 becomes undefined, fractions are kept, negatives fail', () => {
    const plan = minimalPlan()
    const n = plan.nodes[0] as GameRecipeNode
    n.neighbourCount = 0
    expect((parsePlan(plan).nodes[0] as GameRecipeNode).neighbourCount).toBeUndefined()
    n.neighbourCount = 2.5
    expect((parsePlan(plan).nodes[0] as GameRecipeNode).neighbourCount).toBe(2.5)
    n.neighbourCount = -1
    expect(() => parsePlan(plan)).toThrow()
  })

  it('round-trips the fuel choice and loads nodes saved without one', () => {
    const plan = minimalPlan()
    const n = plan.nodes[0] as GameRecipeNode
    expect((parsePlan(plan).nodes[0] as GameRecipeNode).fuelItemId).toBeUndefined()
    n.fuelItemId = 'solid-fuel'
    expect((parsePlan(JSON.parse(JSON.stringify(plan))).nodes[0] as GameRecipeNode).fuelItemId).toBe('solid-fuel')
  })

  it('loads a node saved before the neighbour count existed', () => {
    const plan = minimalPlan()
    expect((parsePlan(plan).nodes[0] as GameRecipeNode).neighbourCount).toBeUndefined()
  })

  it('accepts byproduct policy entries', () => {
    const plan = minimalPlan()
    ;(plan.nodes[0] as GameRecipeNode).byproductPolicy = { 'heavy-oil': 'discard', 'light-oil': 'feed-back' }
    const result = parsePlan(plan)
    expect((result.nodes[0] as GameRecipeNode).byproductPolicy['heavy-oil']).toBe('discard')
  })
})

// ---------------------------------------------------------------------------
// Plan (SubPlan) — validation errors
// ---------------------------------------------------------------------------

describe('parsePlan — validation errors', () => {
  it('throws ZodError for non-object input', () => {
    expect(() => parsePlan(null)).toThrow(ZodError)
  })

  it('throws ZodError when createdAt is not an ISO datetime', () => {
    const plan = minimalPlan() as Record<string, unknown>
    plan.createdAt = '2024-01-01'
    expect(() => parsePlan(plan)).toThrow(ZodError)
  })

  it('throws ZodError when byproductPolicy value is invalid', () => {
    const plan = minimalPlan()
    ;((plan.nodes[0] as GameRecipeNode).byproductPolicy as Record<string, unknown>)['iron-plate'] = 'ignore'
    expect(() => parsePlan(plan)).toThrow(ZodError)
  })
})

// ---------------------------------------------------------------------------
// loadPlanFromJson
// ---------------------------------------------------------------------------

describe('loadPlanFromJson', () => {
  it('parses a valid plan JSON string', () => {
    const json = JSON.stringify(minimalPlan())
    const plan = loadPlanFromJson(json)
    expect(plan.name).toBe('Test Plan')
  })

  it('throws SyntaxError for malformed JSON', () => {
    expect(() => loadPlanFromJson('{{ invalid')).toThrow(SyntaxError)
  })

  it('throws ZodError for valid JSON that fails schema', () => {
    expect(() => loadPlanFromJson('[]')).toThrow(ZodError)
  })
})

// ---------------------------------------------------------------------------
// AppState — block connections
// ---------------------------------------------------------------------------

describe('beacon configuration migration', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const legacy = { moduleId: 'speed-module-3', beaconCount: 8, modulesPerBeacon: 2, distributionEfficiency: 0.5 }
  const other = { beaconId: 'beacon', moduleId: 'efficiency-module', beaconCount: 4, modulesPerBeacon: 2, distributionEfficiency: 1.5 }
  // What the two legacy configurations above load as: the single module fills every slot.
  const migratedLegacy = { modules: [{ moduleId: 'speed-module-3', count: 2 }], beaconCount: 8, modulesPerBeacon: 2, distributionEfficiency: 0.5 }
  const migratedOther = { beaconId: 'beacon', modules: [{ moduleId: 'efficiency-module', count: 2 }], beaconCount: 4, modulesPerBeacon: 2, distributionEfficiency: 1.5 }
  const nodeJson = (extra: Record<string, unknown> = {}) => ({
    kind: 'game-recipe', id: 'n1', recipeId: 'r', modules: [], byproductPolicy: {}, ...extra,
  })
  const planJson = (nodes: unknown[], subPlans: unknown[] = []) => ({
    id: 'p', name: 'P', nodes, subPlans, createdAt: now, updatedAt: now,
  })
  const firstNode = (raw: unknown) => parsePlan(raw).nodes[0] as GameRecipeNode

  it('turns a legacy beaconConfig into a one-element list and drops the legacy key', () => {
    const node = firstNode(planJson([nodeJson({ beaconConfig: legacy })]))
    expect(node.beaconConfigs).toEqual([migratedLegacy])
    expect('beaconConfig' in node).toBe(false)
  })

  it('leaves a node with neither key without a beaconConfigs key', () => {
    expect('beaconConfigs' in firstNode(planJson([nodeJson()]))).toBe(false)
  })

  it('drops an empty beaconConfigs list, so no beacon is always an absent key', () => {
    expect('beaconConfigs' in firstNode(planJson([nodeJson({ beaconConfigs: [] })]))).toBe(false)
  })

  it('does not let an empty beaconConfigs hide a legacy beaconConfig', () => {
    const node = firstNode(planJson([nodeJson({ beaconConfig: legacy, beaconConfigs: [] })]))
    expect(node.beaconConfigs).toEqual([migratedLegacy])
    expect('beaconConfig' in node).toBe(false)
  })

  it('lets a non-empty beaconConfigs win when both keys are present', () => {
    const node = firstNode(planJson([nodeJson({ beaconConfig: legacy, beaconConfigs: [other] })]))
    expect(node.beaconConfigs).toEqual([migratedOther])
    expect('beaconConfig' in node).toBe(false)
  })

  it('round-trips a two-element list in order', () => {
    const node = firstNode(planJson([nodeJson({ beaconConfigs: [other, legacy] })]))
    expect(node.beaconConfigs).toEqual([migratedOther, migratedLegacy])
  })

  it('migrates a legacy node in a sub-plan', () => {
    const sub = planJson([nodeJson({ id: 's1', beaconConfig: legacy })])
    const parsed = parsePlan(planJson([], [sub]))
    expect((parsed.subPlans[0].nodes[0] as GameRecipeNode).beaconConfigs).toEqual([migratedLegacy])
  })

  it('is idempotent', () => {
    const once = parsePlan(planJson([nodeJson({ beaconConfig: legacy })]))
    expect(parsePlan(JSON.parse(JSON.stringify(once)))).toEqual(once)
  })

  it('does not mutate its input', () => {
    const raw = planJson([nodeJson({ beaconConfig: legacy })])
    const copy = structuredClone(raw)
    parsePlan(raw)
    expect(raw).toEqual(copy)
  })

  it('loads a configuration without a moduleId with no modules', () => {
    const { moduleId: _omit, ...noModule } = legacy
    void _omit
    const node = firstNode(planJson([nodeJson({ beaconConfigs: [noModule] })]))
    expect(node.beaconConfigs).toEqual([{ ...noModule, modules: [] }])
  })

  it('loads an empty moduleId as no modules', () => {
    const node = firstNode(planJson([nodeJson({ beaconConfigs: [{ ...legacy, moduleId: '' }] })]))
    expect(node.beaconConfigs?.[0].modules).toEqual([])
    expect('moduleId' in (node.beaconConfigs?.[0] ?? {})).toBe(false)
  })

  it('lets modules win over a legacy moduleId and drops the moduleId', () => {
    const modules = [{ moduleId: 'efficiency-module', count: 1 }]
    const node = firstNode(planJson([nodeJson({ beaconConfigs: [{ ...legacy, modules }] })]))
    expect(node.beaconConfigs?.[0].modules).toEqual(modules)
    expect('moduleId' in (node.beaconConfigs?.[0] ?? {})).toBe(false)
  })

  it('rejects a moduleId that is not a string', () => {
    expect(() => parsePlan(planJson([nodeJson({ beaconConfigs: [{ ...legacy, moduleId: 5 }] })]))).toThrow()
  })

  it('migrates a legacy single beaconConfig through both steps', () => {
    const node = firstNode(planJson([nodeJson({ beaconConfig: other })]))
    expect(node.beaconConfigs).toEqual([migratedOther])
  })

  it('migrateBeaconConfig is pure and idempotent', () => {
    const raw = structuredClone(legacy)
    const once = migrateBeaconConfig(raw)
    expect(raw).toEqual(legacy)
    expect(once).toEqual(migratedLegacy)
    expect(migrateBeaconConfig(once)).toEqual(once)
    expect(migrateBeaconConfig(null)).toBeNull()
    expect(migrateBeaconConfig([1])).toEqual([1])
  })

  it('loads a legacy configuration with the numbers the solver used before', () => {
    const gd = { modules: { 'speed-module-3': { effects: { speed: 0.5 } } }, beacons: {}, recipes: {}, machines: {}, defaultMachines: {} } as unknown as GameData
    const node = firstNode(planJson([nodeJson({ beaconConfigs: [legacy] })]))
    expect(computeNodeEffects(node, gd).speedBonus).toBe(0.5 * (0.5 * 2 * 8))
  })

  it('loads a legacy configuration with the numbers of the former expression for values that are not powers of two', () => {
    const gd = { modules: { 'speed-module-3': { effects: { speed: 0.4 } } }, beacons: {}, recipes: {}, machines: {}, defaultMachines: {} } as unknown as GameData
    const odd = { moduleId: 'speed-module-3', beaconCount: 7, modulesPerBeacon: 3, distributionEfficiency: 1.5 }
    const node = firstNode(planJson([nodeJson({ beaconConfigs: [odd] })]))
    expect(computeNodeEffects(node, gd).speedBonus).toBe(0.4 * (1.5 * 3 * 7))
  })

  it('migrates a legacy beacon configuration through parseAppState', () => {
    const block = {
      id: 'b1', name: 'Block', products: [], noImportItems: [],
      rootPlan: planJson([nodeJson({ beaconConfigs: [{ moduleId: 'speed-module-2', beaconCount: 4, modulesPerBeacon: 2, distributionEfficiency: 0.5 }] })]),
    }
    const state = parseAppState({ blocks: [block], activeBlockId: 'b1' })
    const node = state.blocks[0].rootPlan.nodes[0] as GameRecipeNode
    expect(node.beaconConfigs?.[0].modules).toEqual([{ moduleId: 'speed-module-2', count: 2 }])
  })

  it('loads a stored plan without machinesPerBeacon with no key, and keeps the field when present', () => {
    const cfg = { modules: [], beaconCount: 2, modulesPerBeacon: 2, distributionEfficiency: 1 }
    const load = (c: object) => {
      const block = { id: 'b1', name: 'Block', products: [], noImportItems: [], rootPlan: planJson([nodeJson({ beaconConfigs: [c] })]) }
      const node = parseAppState({ blocks: [block], activeBlockId: 'b1' }).blocks[0].rootPlan.nodes[0] as GameRecipeNode
      return node.beaconConfigs?.[0] as object
    }
    expect(load(cfg)).not.toHaveProperty('machinesPerBeacon')
    expect(load({ ...cfg, machinesPerBeacon: 2.5 })).toHaveProperty('machinesPerBeacon', 2.5)
  })

  it('still rejects an invalid legacy beaconConfig, null included', () => {
    const block = (beaconConfig: unknown) => ({
      id: 'b1', name: 'Block', products: [], noImportItems: [], rootPlan: planJson([nodeJson({ beaconConfig })]),
    })
    expect(() => parseAppState({ blocks: [block(null)], activeBlockId: 'b1' })).toThrow(AppStateLoadError)
    expect(() => parseAppState({ blocks: [block({ beaconCount: -1 })], activeBlockId: 'b1' })).toThrow(AppStateLoadError)
  })

  it('migrates the legacy e2e fixture', () => {
    const raw = JSON.parse(readFileSync('e2e/fixtures/pin-recipe-not-working.json', 'utf8'))
    const state = parseAppState(raw)
    const nodes = state.blocks.flatMap(b => b.rootPlan.nodes)
    const migrated = nodes.find(n => n.kind === 'game-recipe' && n.beaconConfigs) as GameRecipeNode
    expect(migrated.beaconConfigs).toMatchObject([{ modules: [{ moduleId: 'efficiency-module' }], beaconCount: 4 }])
  })
})

describe('parseAppState — inputConnections', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const rootPlan = () => ({ id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now })
  const blockJson = (extra: Record<string, unknown> = {}) => ({
    id: 'b1', name: 'Block', products: [], noImportItems: [], rootPlan: rootPlan(), ...extra,
  })

  it('defaults a block saved without inputConnections to an empty list', () => {
    const state = parseAppState({ blocks: [blockJson()], activeBlockId: 'b1' })
    expect(state.blocks[0].inputConnections).toEqual([])
  })

  describe('servedOrder', () => {
    const load = (extra: Record<string, unknown> = {}) =>
      parseAppState({ blocks: [blockJson(extra)], activeBlockId: 'b1' }).blocks[0]
    const blockEntry = (blockId: string) => ({ kind: 'block', blockId })

    it('loads a block without the key as having none', () => {
      expect('servedOrder' in load()).toBe(false)
    })

    it('round-trips a list', () => {
      const servedOrder = { plate: [blockEntry('b2'), { kind: 'extra' }] }
      expect(load({ servedOrder }).servedOrder).toEqual(servedOrder)
    })

    it('loads an empty record, and an item with an empty list, as absent', () => {
      expect('servedOrder' in load({ servedOrder: {} })).toBe(false)
      expect(load({ servedOrder: { plate: [], gear: [blockEntry('b2')] } }).servedOrder).toEqual({ gear: [blockEntry('b2')] })
      expect('servedOrder' in load({ servedOrder: { plate: [] } })).toBe(false)
    })

    it('collapses duplicates, keeping the first', () => {
      const list = [blockEntry('b2'), { kind: 'extra' }, blockEntry('b3'), blockEntry('b2'), { kind: 'extra' }]
      expect(load({ servedOrder: { plate: list } }).servedOrder).toEqual({ plate: [blockEntry('b2'), { kind: 'extra' }, blockEntry('b3')] })
    })

    it('keeps an entry for an unknown block', () => {
      expect(load({ servedOrder: { plate: [blockEntry('ghost')] } }).servedOrder).toEqual({ plate: [blockEntry('ghost')] })
    })

    it.each([
      ['an unknown kind', { plate: [{ kind: 'sideways' }] }],
      ['a block entry without a blockId', { plate: [{ kind: 'block' }] }],
      ['a list that is not an array', { plate: 'b2' }],
      ['an entry that is not an object', { plate: ['b2'] }],
    ])('rejects %s', (_name, servedOrder) => {
      expect(() => load({ servedOrder })).toThrow()
    })

    it('loads an extra entry with a stray blockId as a plain extra', () => {
      expect(load({ servedOrder: { plate: [{ kind: 'extra', blockId: 'b2' }] } }).servedOrder).toEqual({ plate: [{ kind: 'extra' }] })
    })

    it('round-trips area, tied and share keys', () => {
      const list = [
        { kind: 'block', blockId: 'b2', areaId: 'x', share: 60 },
        { kind: 'block', blockId: 'b2', tied: true, share: 40 },
        { kind: 'extra', tied: true, share: 5 },
      ]
      expect(load({ servedOrder: { plate: list } }).servedOrder).toStrictEqual({ plate: list })
    })

    it('drops a tied flag on the first line', () => {
      expect(load({ servedOrder: { plate: [{ ...blockEntry('b2'), tied: true }, blockEntry('b3')] } }).servedOrder).toStrictEqual({ plate: [blockEntry('b2'), blockEntry('b3')] })
    })

    it('drops a share that is not positive and keeps tied', () => {
      const list = [blockEntry('b2'), { ...blockEntry('b3'), tied: true, share: 0 }, { ...blockEntry('b4'), tied: true, share: -3 }]
      expect(load({ servedOrder: { plate: list } }).servedOrder).toStrictEqual({ plate: [blockEntry('b2'), { ...blockEntry('b3'), tied: true }, { ...blockEntry('b4'), tied: true }] })
    })

    it('drops a share on a line alone in its group', () => {
      expect(load({ servedOrder: { plate: [{ ...blockEntry('b2'), share: 5 }, blockEntry('b3')] } }).servedOrder).toStrictEqual({ plate: [blockEntry('b2'), blockEntry('b3')] })
    })

    it('keeps one entry per block and area', () => {
      const x = { ...blockEntry('b2'), areaId: 'x' }
      const y = { ...blockEntry('b2'), areaId: 'y' }
      expect(load({ servedOrder: { plate: [x, y, blockEntry('b2'), x] } }).servedOrder).toStrictEqual({ plate: [x, y, blockEntry('b2')] })
    })

    it.each([
      ['tied false', { plate: [blockEntry('b2'), { ...blockEntry('b3'), tied: false }] }],
      ['an empty areaId', { plate: [{ ...blockEntry('b2'), areaId: '' }] }],
      ['a share that is not a number', { plate: [{ ...blockEntry('b2'), share: 'x' }] }],
    ])('rejects %s', (_name, servedOrder) => {
      expect(() => load({ servedOrder })).toThrow()
    })

    it('strips an areaId from an extra entry', () => {
      expect(load({ servedOrder: { plate: [{ kind: 'extra', areaId: 'x' }] } }).servedOrder).toStrictEqual({ plate: [{ kind: 'extra' }] })
    })

    it('handles an item id that is an Object.prototype name', () => {
      expect(load({ servedOrder: { constructor: [blockEntry('b2')] } }).servedOrder).toEqual({ constructor: [blockEntry('b2')] })
    })
  })

  describe('sourceRules', () => {
    const load = (extra: Record<string, unknown> = {}) =>
      parseAppState({ blocks: [blockJson(extra)], activeBlockId: 'b1' }).blocks[0]
    const legacyKeys = ['itemSourcing', 'noImportItems', 'connectionsFirstItems']

    it('defaults to an empty map', () => {
      expect(load().sourceRules).toEqual({})
    })

    describe('migration of the stored modes and locks', () => {
      it('loads a locked item as Import off', () => {
        expect(load({ noImportItems: ['x'] }).sourceRules).toEqual({ x: { importOff: true } })
      })

      it('loads connections-first as makeHere after-blocks', () => {
        expect(load({ itemSourcing: { x: 'connections-first' } }).sourceRules).toEqual({ x: { makeHere: 'after-blocks' } })
      })

      it('loads the older connectionsFirstItems list as makeHere after-blocks', () => {
        expect(load({ connectionsFirstItems: ['x', 'y', 'x', 3] }).sourceRules)
          .toEqual({ x: { makeHere: 'after-blocks' }, y: { makeHere: 'after-blocks' } })
      })

      it('loads byproducts-first as makeHere off', () => {
        expect(load({ itemSourcing: { x: 'byproducts-first' } }).sourceRules).toEqual({ x: { makeHere: 'off' } })
      })

      it('drops byproducts-first on a locked item: the lock won in the solver, so only Import off stays', () => {
        expect(load({ itemSourcing: { x: 'byproducts-first' }, noImportItems: ['x'] }).sourceRules)
          .toEqual({ x: { importOff: true } })
      })

      it('keeps both a mode and a lock otherwise', () => {
        expect(load({ itemSourcing: { x: 'connections-first' }, noImportItems: ['x'] }).sourceRules)
          .toEqual({ x: { makeHere: 'after-blocks', importOff: true } })
      })

      it('lists the itemSourcing keys first, then the remaining locked items', () => {
        const rules = load({ itemSourcing: { b: 'connections-first', a: 'byproducts-first' }, noImportItems: ['z', 'b', 'c', 'z'] }).sourceRules
        expect(Object.keys(rules)).toEqual(['b', 'a', 'z', 'c'])
      })

      it('drops entries with an unknown mode and still loads the file', () => {
        expect(load({ itemSourcing: { x: 'imports-first', y: 'byproducts-first', z: 3 } }).sourceRules)
          .toEqual({ y: { makeHere: 'off' } })
      })

      it('prefers itemSourcing over the older connectionsFirstItems list', () => {
        expect(load({ itemSourcing: { y: 'byproducts-first' }, connectionsFirstItems: ['x'] }).sourceRules)
          .toEqual({ y: { makeHere: 'off' } })
      })

      it('drops every legacy key', () => {
        const block = load({ itemSourcing: { x: 'connections-first' }, noImportItems: ['y'], connectionsFirstItems: ['z'] })
        for (const key of legacyKeys) expect(block).not.toHaveProperty(key)
      })

      it('gives a legacy block with sub-plan goals an empty map', () => {
        const legacy = blockJson({ products: undefined, rootPlan: { ...rootPlan(), goals: [{ id: 'g', itemId: 'iron-plate', rate: 60 }] } })
        expect(parseAppState({ blocks: [legacy], activeBlockId: 'b1' }).blocks[0].sourceRules).toEqual({})
      })

      it('reads the oldest shapes at once: connectionsFirstItems and noImportItems on a sub-plan', () => {
        const nested = { ...rootPlan(), subPlans: [{ ...rootPlan(), id: 'sub', noImportItems: ['w', 'x'] }] }
        const block = load({ connectionsFirstItems: ['x', 'y'], rootPlan: nested })
        expect(block.sourceRules).toEqual({
          x: { makeHere: 'after-blocks', importOff: true },
          y: { makeHere: 'after-blocks' },
          w: { importOff: true },
        })
        expect(block.rootPlan.subPlans[0]).not.toHaveProperty('noImportItems')
      })

      it('treats names of Object.prototype as ordinary items', () => {
        expect(load({ noImportItems: ['constructor'] }).sourceRules).toEqual({ constructor: { importOff: true } })
      })

      it('rejects a block-level noImportItems with a non-string, as before', () => {
        expect(() => load({ noImportItems: ['x', 3] })).toThrow()
      })

      it('rejects a malformed legacy map', () => {
        expect(() => load({ itemSourcing: ['x'] })).toThrow()
      })
    })

    describe('a block saved with sourceRules', () => {
      it('keeps the map and ignores the legacy keys that come with it', () => {
        const block = load({
          sourceRules: { y: { makeHere: 'off' } },
          itemSourcing: { x: 'connections-first' },
          noImportItems: ['x'],
          connectionsFirstItems: ['z'],
        })
        expect(block.sourceRules).toEqual({ y: { makeHere: 'off' } })
        for (const key of legacyKeys) expect(block).not.toHaveProperty(key)
      })

      it('drops what a rule cannot hold, as for a legacy entry with an unknown mode', () => {
        expect(load({ sourceRules: { a: { importOff: false }, b: { makeHere: 'sideways', importOff: true }, c: 3, d: { makeHere: 'off' } } }).sourceRules)
          .toEqual({ b: { importOff: true }, d: { makeHere: 'off' } })
      })

      it('drops a rule with no key', () => {
        expect(load({ sourceRules: { x: {}, y: { importOff: true } } }).sourceRules).toEqual({ y: { importOff: true } })
      })

      it('keeps a rule with only leftoverOff, drops leftoverOff: false, and keeps it beside the other keys', () => {
        expect(load({ sourceRules: { x: { leftoverOff: true }, y: { leftoverOff: false }, z: { importOff: true, leftoverOff: true } } }).sourceRules)
          .toEqual({ x: { leftoverOff: true }, z: { importOff: true, leftoverOff: true } })
      })

      it('round-trips a leftoverOff rule', () => {
        const state = parseAppState({ blocks: [blockJson({ sourceRules: { x: { leftoverOff: true }, y: { makeHere: 'off', leftoverOff: true } } })], activeBlockId: 'b1' })
        expect(state.blocks[0].sourceRules).toEqual({ x: { leftoverOff: true }, y: { makeHere: 'off', leftoverOff: true } })
        expect(parseAppState(JSON.parse(JSON.stringify(state)))).toEqual(state)
      })

      it('is idempotent: loading a loaded block changes nothing', () => {
        const once = parseAppState({
          blocks: [blockJson({ itemSourcing: { a: 'connections-first', b: 'byproducts-first' }, noImportItems: ['a', 'b', 'c'] })],
          activeBlockId: 'b1',
        })
        expect(parseAppState(JSON.parse(JSON.stringify(once)))).toEqual(once)
      })

      it('round-trips', () => {
        const state = parseAppState({
          blocks: [blockJson({ sourceRules: { x: { makeHere: 'off' }, y: { makeHere: 'after-blocks', importOff: true } } })],
          activeBlockId: 'b1',
        })
        expect(parseAppState(JSON.parse(JSON.stringify(state)))).toEqual(state)
      })

      it('rejects an array', () => {
        expect(() => load({ sourceRules: ['x'] })).toThrow()
      })
    })
  })

  it('hoists legacy per-subplan goals into products', () => {
    const legacy = blockJson({ products: undefined, rootPlan: { ...rootPlan(), goals: [{ id: 'g', itemId: 'iron-plate', rate: 60 }] } })
    const state = parseAppState({ blocks: [legacy], activeBlockId: 'b1' })
    expect(state.blocks[0].products).toEqual([{ id: 'g', itemId: 'iron-plate', extraRate: 60 }])
    expect(state.blocks[0].inputConnections).toEqual([])
  })

  it('round-trips connections through JSON unchanged', () => {
    const connections = [{ id: 'c1', itemId: 'iron-plate', fromBlockId: 'b0' }]
    const state = parseAppState({
      blocks: [blockJson({ id: 'b0' }), blockJson({ inputConnections: connections })],
      activeBlockId: 'b1',
    })
    expect(parseAppState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(state.blocks[1].inputConnections).toEqual(connections)
  })

  describe('maxRate', () => {
    const parseWith = (maxRate?: number) => parseAppState({
      blocks: [
        blockJson({ id: 'b0' }),
        blockJson({ inputConnections: [{ id: 'c1', itemId: 'iron-plate', fromBlockId: 'b0', ...(maxRate === undefined ? {} : { maxRate }) }] }),
      ],
      activeBlockId: 'b1',
    })

    it('round-trips a limit through JSON', () => {
      const state = parseWith(25)
      expect(state.blocks[1].inputConnections[0].maxRate).toBe(25)
      expect(parseAppState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    })

    it('loads a connection without a limit with no key', () => {
      expect('maxRate' in parseWith().blocks[1].inputConnections[0]).toBe(false)
    })

    it('reads a limit of 0 as no limit', () => {
      const c = parseWith(0).blocks[1].inputConnections[0]
      expect(c.maxRate).toBeUndefined()
      expect('maxRate' in c).toBe(false)
    })

    it('rejects a negative limit', () => {
      expect(() => parseWith(-1)).toThrow(AppStateLoadError)
    })
  })
})

describe('parseAppState — legacy pull connections', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const rootPlan = (extra: Record<string, unknown> = {}) => ({ id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now, ...extra })
  const blockJson = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: id, products: [], noImportItems: [], rootPlan: rootPlan(), ...extra,
  })
  const conn = (id: string, fromBlockId: string, extra: Record<string, unknown> = {}) => ({ id, itemId: 'iron-plate', fromBlockId, ...extra })
  const load = (blocks: Record<string, unknown>[]) => parseAppState({ blocks, activeBlockId: blocks[0].id })
  const byId = (state: ReturnType<typeof load>, id: string) => state.blocks.find(b => b.id === id)!
  const noPull = (state: ReturnType<typeof load>) =>
    expect(state.blocks.flatMap(b => b.inputConnections).every(c => !('pull' in c))).toBe(true)

  it('leaves the products alone when the source already has one for the item', () => {
    const products = [{ id: 'p', itemId: 'iron-plate', extraRate: 60 }]
    const state = load([blockJson('s', { products }), blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] })])
    expect(byId(state, 's').products).toEqual(products)
    noPull(state)
  })

  it('gives the source a product without extra when it had no goal for the item', () => {
    const state = load([blockJson('s'), blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] })])
    expect(byId(state, 's').products).toEqual([{ id: expect.any(String), itemId: 'iron-plate' }])
    expect('extraRate' in byId(state, 's').products[0]).toBe(false)
    noPull(state)
  })

  it('sees a goal that is only on the source root plan (hoisted first)', () => {
    const source = blockJson('s', { products: undefined, rootPlan: rootPlan({ goals: [{ id: 'g', itemId: 'iron-plate', rate: 30 }] }) })
    const state = load([source, blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] })])
    expect(byId(state, 's').products).toEqual([{ id: 'g', itemId: 'iron-plate', extraRate: 30 }])
    noPull(state)
  })

  it('adds nothing when the source receives the item from another block', () => {
    const state = load([
      blockJson('s', { inputConnections: [conn('cz', 'z')] }),
      blockJson('z'),
      blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] }),
    ])
    expect(byId(state, 's').products).toEqual([])
    noPull(state)
  })

  it('still adds the product when the source only "receives" the item from a missing block', () => {
    const state = load([
      blockJson('s', { inputConnections: [conn('cz', 'ghost')] }),
      blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] }),
    ])
    expect(byId(state, 's').products).toHaveLength(1)
    noPull(state)
  })

  it('ignores a pull that repeats an earlier push of the same (source, item)', () => {
    const state = load([
      blockJson('s'),
      blockJson('t', { inputConnections: [conn('c1', 's'), conn('c2', 's', { pull: true })] }),
    ])
    expect(byId(state, 's').products).toEqual([])
    noPull(state)
  })

  it('adds one product when two consumers pull the same item', () => {
    const state = load([
      blockJson('s'),
      blockJson('t', { inputConnections: [conn('c1', 's', { pull: true })] }),
      blockJson('u', { inputConnections: [conn('c2', 's', { pull: true })] }),
    ])
    expect(byId(state, 's').products).toHaveLength(1)
    noPull(state)
  })

  it('adds nothing for a pull from itself or from a missing block, and does not throw', () => {
    const state = load([
      blockJson('t', { inputConnections: [conn('c1', 't', { pull: true }), conn('c2', 'ghost', { pull: true })] }),
    ])
    expect(byId(state, 't').products).toEqual([])
    noPull(state)
  })

  it('drops pull: false and adds nothing', () => {
    const state = load([blockJson('s'), blockJson('t', { inputConnections: [conn('c', 's', { pull: false })] })])
    expect(byId(state, 's').products).toEqual([])
    noPull(state)
  })

  it('leaves a push to a goal item unchanged', () => {
    const products = [{ id: 'p', itemId: 'iron-plate', extraRate: 60 }]
    const state = load([blockJson('s', { products }), blockJson('t', { inputConnections: [conn('c', 's')] })])
    expect(byId(state, 's').products).toEqual(products)
    expect(byId(state, 't').inputConnections).toEqual([conn('c', 's')])
  })

  it('does not mutate the raw input', () => {
    const raw = {
      blocks: [blockJson('s'), blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] })],
      activeBlockId: 's',
    }
    const before = structuredClone(raw)
    parseAppState(raw)
    expect(raw).toEqual(before)
  })

  it('is idempotent', () => {
    const once = load([blockJson('s'), blockJson('t', { inputConnections: [conn('c', 's', { pull: true })] })])
    expect(parseAppState(JSON.parse(JSON.stringify(once)))).toEqual(once)
  })

  it('parses the connection fixture saved before pull existed', () => {
    const raw = JSON.parse(readFileSync('e2e/fixtures/block-connection.json', 'utf8'))
    const state = parseAppState(raw.appState ?? raw)
    noPull(state)
    expect(state.blocks.every(b => b.products.length > 0)).toBe(true)
    expect(state.blocks.every(b => !('goals' in b))).toBe(true)
  })
})

describe('parseAppState — products migration', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const plan = (extra: Record<string, unknown> = {}) => ({
    id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now, ...extra,
  })
  const blockJson = (extra: Record<string, unknown> = {}) => ({
    id: 'b1', name: 'Block', noImportItems: [], rootPlan: plan(), ...extra,
  })
  const load = (block: Record<string, unknown>) => parseAppState({ blocks: [block], activeBlockId: 'b1' })

  it('loads block-level legacy goals as products', () => {
    const block = load(blockJson({ goals: [{ id: 'g', itemId: 'iron-plate', rate: 60 }] })).blocks[0]
    expect(block.products).toEqual([{ id: 'g', itemId: 'iron-plate', extraRate: 60 }])
    expect('goals' in block).toBe(false)
  })

  it('hoists sub-plan goals into one summed product and drops non-positive rates', () => {
    const rootPlan = plan({
      goals: [{ id: 'g1', itemId: 'iron-plate', rate: 20 }],
      subPlans: [plan({ id: 'child', goals: [{ id: 'g2', itemId: 'iron-plate', rate: 40 }, { id: 'g3', itemId: 'gear', rate: 0 }] })],
    })
    const block = load(blockJson({ rootPlan })).blocks[0]
    expect(block.products).toHaveLength(1)
    expect(block.products[0]).toMatchObject({ itemId: 'iron-plate', extraRate: 60 })
    expect('goals' in block.rootPlan).toBe(false)
    expect(block.rootPlan.subPlans.some(sp => 'goals' in sp)).toBe(false)
  })

  it('prefers block-level goals over sub-plan goals', () => {
    const rootPlan = plan({ goals: [{ id: 'g2', itemId: 'gear', rate: 5 }] })
    const block = load(blockJson({ rootPlan, goals: [{ id: 'g1', itemId: 'iron-plate', rate: 60 }] })).blocks[0]
    expect(block.products).toEqual([{ id: 'g1', itemId: 'iron-plate', extraRate: 60 }])
  })

  it('falls through an empty legacy goals list to the hoisted sub-plan goals', () => {
    const rootPlan = plan({
      goals: [{ id: 'g', itemId: 'iron-plate', rate: 20 }],
      subPlans: [plan({ id: 'child', goals: [{ id: 'g2', itemId: 'iron-plate', rate: 40 }] })],
    })
    const block = load(blockJson({ rootPlan, goals: [] })).blocks[0]
    expect(block.products, 'one summed product from the sub-plan goals').toHaveLength(1)
    expect(block.products[0]).toMatchObject({ itemId: 'iron-plate', extraRate: 60 })
    expect('goals' in block, 'legacy goals key is dropped').toBe(false)
  })

  it('prefers non-empty products over legacy goals', () => {
    const block = load(blockJson({
      products: [{ id: 'p', itemId: 'gear', extraRate: 7 }],
      goals: [{ id: 'g1', itemId: 'iron-plate', rate: 60 }],
    })).blocks[0]
    expect(block.products).toEqual([{ id: 'p', itemId: 'gear', extraRate: 7 }])
    expect('goals' in block).toBe(false)
  })

  it('passes already-migrated products through unchanged', () => {
    const products = [{ id: 'p', itemId: 'iron-plate', extraRate: 30 }]
    expect(load(blockJson({ products })).blocks[0].products).toEqual(products)
  })

  it('is idempotent', () => {
    const legacy = blockJson({
      goals: [{ id: 'g1', itemId: 'iron-plate', rate: 60 }],
      rootPlan: plan({ goals: [{ id: 'g2', itemId: 'gear', rate: 5 }] }),
    })
    const once = load(legacy)
    expect(parseAppState(JSON.parse(JSON.stringify(once)))).toEqual(once)
  })

  it('loads a legacy goal with rate 0 as a product without extraRate', () => {
    const block = load(blockJson({ goals: [{ id: 'g', itemId: 'iron-plate', rate: 0 }] })).blocks[0]
    expect(block.products).toEqual([{ id: 'g', itemId: 'iron-plate' }])
    expect('extraRate' in block.products[0]).toBe(false)
  })

  it('loads a product with extraRate 0 as an absent key', () => {
    const block = load(blockJson({ products: [{ id: 'p', itemId: 'iron-plate', extraRate: 0 }] })).blocks[0]
    expect(block.products).toEqual([{ id: 'p', itemId: 'iron-plate' }])
    expect('extraRate' in block.products[0]).toBe(false)
  })

  it('round-trips a product without extraRate without the key', () => {
    const once = load(blockJson({ products: [{ id: 'p', itemId: 'iron-plate' }] }))
    expect('extraRate' in once.blocks[0].products[0]).toBe(false)
    expect(parseAppState(JSON.parse(JSON.stringify(once)))).toEqual(once)
  })

  it.each([
    ['a legacy goal with a negative rate', { goals: [{ id: 'g', itemId: 'iron-plate', rate: -5, extraRate: -1 }] }],
    ['a product with a negative extraRate', { products: [{ id: 'p', itemId: 'iron-plate', extraRate: -1 }] }],
  ])('rejects %s', (_name, extra) => {
    expect(() => load(blockJson(extra))).toThrow(AppStateLoadError)
  })
})

describe('parseAppState — sub-factory areas', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const plan = (extra: Record<string, unknown> = {}) => ({
    id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now, ...extra,
  })
  const load = (subPlans: unknown[]) =>
    parseAppState({
      blocks: [{ id: 'b1', name: 'Block', noImportItems: [], products: [], rootPlan: plan({ subPlans }) }],
      activeBlockId: 'b1',
    }).blocks[0].rootPlan.subPlans

  it('keeps area: true and adds no key when it is absent', () => {
    const [on, absent] = load([plan({ id: 'a', area: true }), plan({ id: 'b' })])
    expect(on.area).toBe(true)
    expect('area' in absent).toBe(false)
  })

  describe('area source rules', () => {
    const loadRoot = (root: Record<string, unknown>) =>
      parseAppState({
        blocks: [{ id: 'b1', name: 'Block', noImportItems: [], products: [], rootPlan: root }],
        activeBlockId: 'b1',
      }).blocks[0].rootPlan

    it('keeps a keyless rule on an area', () => {
      const [a] = load([plan({ id: 'a', area: true, sourceRules: { plate: {} } })])
      expect(a.sourceRules).toStrictEqual({ plate: {} })
    })

    it('loads an area rule that carries leftoverOff without it (a block-only key)', () => {
      const [a] = load([plan({ id: 'a', area: true, sourceRules: { plate: { importOff: true, leftoverOff: true } } })])
      expect(a.sourceRules).toStrictEqual({ plate: { importOff: true } })
    })

    it('adds no sourceRules key to plans without one', () => {
      const [a] = load([plan({ id: 'a', area: true })])
      expect('sourceRules' in a).toBe(false)
    })

    it('drops the rules of a plan that is not an area', () => {
      const [g] = load([plan({ id: 'g', sourceRules: { plate: { importOff: true } } })])
      expect('sourceRules' in g).toBe(false)
    })

    it('drops the root rules without an area and keeps them with one', () => {
      expect('sourceRules' in loadRoot(plan({ sourceRules: { plate: {} } }))).toBe(false)
      const root = loadRoot(plan({ sourceRules: { plate: {} }, subPlans: [plan({ id: 'a', area: true })] }))
      expect(root.sourceRules).toStrictEqual({ plate: {} })
    })

    it('loads areasOff without repeats, unknown or own ids', () => {
      const root = loadRoot(plan({
        subPlans: [plan({ id: 'a', area: true, sourceRules: { plate: { areasOff: ['a', 'b', 'ghost', 'b'] } } }), plan({ id: 'b', area: true })],
      }))
      expect(root.subPlans[0].sourceRules).toStrictEqual({ plate: { areasOff: ['b'] } })
    })

    it('loads an empty areasOff as no key', () => {
      const [a] = load([plan({ id: 'a', area: true, sourceRules: { plate: { areasOff: [] } } })])
      expect(a.sourceRules).toStrictEqual({ plate: {} })
    })

    it('rejects a malformed rule', () => {
      expect(() => load([plan({ id: 'a', area: true, sourceRules: { plate: { importOff: false } } })])).toThrow(AppStateLoadError)
    })

    it('is idempotent', () => {
      const first = loadRoot(plan({
        sourceRules: { plate: { areasOff: ['a'] } },
        subPlans: [plan({ id: 'a', area: true, sourceRules: { gear: { makeHere: 'off', areasOff: ['root', 'root'] } } })],
      }))
      const again = parseAppState({
        blocks: [{ id: 'b1', name: 'Block', noImportItems: [], products: [], rootPlan: first }],
        activeBlockId: 'b1',
      }).blocks[0].rootPlan
      expect(again).toEqual(first)
    })
  })
})

describe('parseAppState — sub-plans stored under the plan that holds their handle', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const plan = (id: string, nodes: unknown[] = [], subPlans: unknown[] = []) => ({
    id, name: id, nodes, subPlans, createdAt: now, updatedAt: now,
  })
  const handle = (subPlanId: string) => ({ kind: 'subplan', id: `h-${subPlanId}`, subPlanId })
  const load = (rootPlan: unknown) =>
    parseAppState({
      blocks: [{ id: 'b1', name: 'Block', noImportItems: [], products: [], rootPlan }],
      activeBlockId: 'b1',
    }).blocks[0].rootPlan

  it('moves a sub-plan under the plan whose handle shows it', () => {
    // Dragging the handle of "group" into "bottom" used to leave group stored under the root.
    const loaded = load(plan('root', [handle('top'), handle('bottom')], [
      plan('group'), plan('top'), plan('bottom', [handle('group')]),
    ]))
    expect(loaded.subPlans.map(sp => sp.id)).toEqual(['top', 'bottom'])
    expect(loaded.subPlans[1].subPlans.map(sp => sp.id)).toEqual(['group'])
  })

  it('leaves a well-formed tree as it is', () => {
    const loaded = load(plan('root', [handle('b'), handle('a')], [plan('a', [handle('c')], [plan('c')]), plan('b')]))
    expect(loaded.subPlans.map(sp => sp.id)).toEqual(['a', 'b'])
    expect(loaded.subPlans[0].subPlans.map(sp => sp.id)).toEqual(['c'])
  })

  it('is stable: a saved, migrated plan loads to the same tree', () => {
    const once = load(plan('root', [handle('bottom')], [plan('group'), plan('bottom', [handle('group')])]))
    expect(load(structuredClone(once))).toEqual(once)
  })
})

describe('parsePlanDataSetStamp', () => {
  it('returns a full stamp whole', () => {
    const dataSet = { id: 'nullius', name: 'Nullius', factorioVersion: '2.0.9' }
    expect(parsePlanDataSetStamp({ dataSet })).toEqual(dataSet)
  })

  it('accepts a stamp with only an id', () => {
    expect(parsePlanDataSetStamp({ dataSet: { id: 'x' } })).toEqual({ id: 'x' })
  })

  it.each([
    ['no dataSet key', {}],
    ['a non-object stamp', { dataSet: 5 }],
    ['an empty id', { dataSet: { id: '' } }],
    ['a missing id', { dataSet: { name: 'N' } }],
    ['null', null],
    ['an array', []],
  ])('returns null for %s', (_label, raw) => {
    expect(parsePlanDataSetStamp(raw)).toBeNull()
  })

  it('is stripped by parseAppState', () => {
    const now = '2026-01-01T00:00:00.000Z'
    const block = {
      id: 'b1', name: 'Block', products: [], noImportItems: [],
      rootPlan: { id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now },
    }
    const state = parseAppState({ blocks: [block], activeBlockId: 'b1', dataSet: { id: 'nullius' } })
    expect(state, 'stamp is stripped').not.toHaveProperty('dataSet')
  })
})

describe('parseAppState — block colours', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const blockJson = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: id, products: [], noImportItems: [],
    rootPlan: { id: `${id}-root`, name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now },
    ...extra,
  })

  it('gives a legacy block without a colour a palette colour', () => {
    const state = parseAppState({ blocks: [blockJson('a'), blockJson('b')], activeBlockId: 'a' })
    expect(state.blocks.map(b => b.color)).toEqual([BLOCK_PALETTE[0], BLOCK_PALETTE[1]])
  })

  it('gives the same colours when the same JSON is parsed twice', () => {
    const raw = { blocks: [blockJson('a'), blockJson('b'), blockJson('c')], activeBlockId: 'a' }
    expect(parseAppState(raw).blocks.map(b => b.color)).toEqual(parseAppState(raw).blocks.map(b => b.color))
  })

  it('keeps the colours a plan already has', () => {
    const state = parseAppState({
      blocks: [blockJson('a'), blockJson('b', { color: '#60a5fa' })],
      activeBlockId: 'a',
    })
    expect(state.blocks.map(b => b.color)).toEqual([BLOCK_PALETTE[1], '#60a5fa'])
  })
})

describe('parseAppState — legacy gameDataVersion', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const rootPlan = () => ({ id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now })
  const blockJson = (extra: Record<string, unknown> = {}) => ({
    id: 'b1', name: 'Block', products: [], noImportItems: [], rootPlan: rootPlan(), ...extra,
  })

  it('accepts a block with an empty legacy gameDataVersion and strips it', () => {
    const state = parseAppState({ blocks: [blockJson({ gameDataVersion: '' })], activeBlockId: 'b1' })
    expect(state.blocks[0], 'legacy key is stripped').not.toHaveProperty('gameDataVersion')
  })

  it('accepts a non-empty legacy gameDataVersion', () => {
    const state = parseAppState({ blocks: [blockJson({ gameDataVersion: '2.0.76' })], activeBlockId: 'b1' })
    expect(state.blocks[0].name).toBe('Block')
  })

  it('accepts a block without the key', () => {
    const state = parseAppState({ blocks: [blockJson()], activeBlockId: 'b1' })
    expect(state.blocks[0].name).toBe('Block')
  })

  it('does not re-export the legacy key', () => {
    const legacy = { blocks: [blockJson({ gameDataVersion: '2.0.76' })], activeBlockId: 'b1' }
    expect(JSON.stringify(parseAppState(legacy)), 'export drops the key').not.toContain('gameDataVersion')
  })
})

describe('parseAppState — horizonTechnologyIds', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const block = {
    id: 'b1', name: 'Block', products: [], noImportItems: [],
    rootPlan: { id: 'root', name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now },
  }

  it('defaults a plan saved without a horizon to an empty list', () => {
    expect(parseAppState({ blocks: [block], activeBlockId: 'b1' }).horizonTechnologyIds).toEqual([])
  })

  it('round-trips the horizon through JSON unchanged', () => {
    const state = parseAppState({ blocks: [block], activeBlockId: 'b1', horizonTechnologyIds: ['electronics'] })
    expect(parseAppState(JSON.parse(JSON.stringify(state))).horizonTechnologyIds).toEqual(['electronics'])
  })

  it('defaults missing default machine overrides to an empty record and keeps stored ones', () => {
    expect(parseAppState({ blocks: [block], activeBlockId: 'b1' }).defaultMachineOverrides).toEqual({})
    const state = parseAppState({ blocks: [block], activeBlockId: 'b1', defaultMachineOverrides: { crafting: 'asm-2' } })
    expect(state.defaultMachineOverrides).toEqual({ crafting: 'asm-2' })
  })
})

describe('parsePlanIndex', () => {
  const entry = { id: 'a', name: 'Plan 1', dataSet: 'nullius', updatedAt: '2026-01-01T00:00:00.000Z' }

  it('accepts a valid list', () => {
    const index = { lastPlanId: 'a', plans: [entry] }
    expect(parsePlanIndex(index)).toEqual(index)
  })

  it('accepts a plan of no known data set and no last plan', () => {
    const index = { lastPlanId: null, plans: [{ ...entry, dataSet: null }] }
    expect(parsePlanIndex(index)).toEqual(index)
  })

  it('throws AppStateLoadError when plans is missing', () => {
    expect(() => parsePlanIndex({ lastPlanId: 'a' })).toThrow(AppStateLoadError)
  })

  it('throws AppStateLoadError when a plan has no updatedAt', () => {
    const { updatedAt: _updatedAt, ...withoutTime } = entry
    void _updatedAt
    expect(() => parsePlanIndex({ lastPlanId: 'a', plans: [withoutTime] })).toThrow(AppStateLoadError)
  })

  it('throws AppStateLoadError on the index of older versions', () => {
    expect(() => parsePlanIndex({ activePlanId: 'a', plans: [{ id: 'a', name: 'Plan 1' }] })).toThrow(AppStateLoadError)
  })
})

describe('parseLegacyPlanIndex', () => {
  it('accepts the per-data-set index of older versions', () => {
    const index = { activePlanId: 'a', plans: [{ id: 'a', name: 'Plan 1' }] }
    expect(parseLegacyPlanIndex(index)).toEqual(index)
  })

  it('throws AppStateLoadError when plans is missing', () => {
    expect(() => parseLegacyPlanIndex({ activePlanId: 'a' })).toThrow(AppStateLoadError)
  })
})

describe('parseAppState — one product per item', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const blockJson = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: id, noImportItems: [],
    rootPlan: { id: `${id}-root`, name: 'Main', nodes: [], subPlans: [], createdAt: now, updatedAt: now },
    ...extra,
  })
  const load = (blocks: Record<string, unknown>[]) => parseAppState({ blocks, activeBlockId: blocks[0].id })
  const productsOf = (products: unknown[]) => load([blockJson('b1', { products })]).blocks[0].products
  const iron = (id: string, extraRate?: number) => ({ id, itemId: 'iron-plate', ...(extraRate === undefined ? {} : { extraRate }) })
  const gear = { id: 'g', itemId: 'gear', extraRate: 5 }

  it('folds a later product of an item into the first, keeping its id and position and summing the rates', () => {
    expect(productsOf([iron('a', 20), gear, iron('b', 30)])).toEqual([iron('a', 50), gear])
  })

  it('sums with a product that has no extraRate', () => {
    expect(productsOf([iron('a'), iron('b', 30)])).toEqual([iron('a', 30)])
    expect(productsOf([iron('a', 30), iron('b')])).toEqual([iron('a', 30)])
  })

  it('keeps the extraRate key absent when nothing is extra', () => {
    for (const products of [[iron('a'), iron('b')], [iron('a', 0), iron('b', 0)]]) {
      const [p] = productsOf(products)
      expect('extraRate' in p).toBe(false)
    }
  })

  it('folds three duplicates, and keeps the first product first', () => {
    expect(productsOf([iron('a', 1), iron('b', 2), iron('c', 3)])).toEqual([iron('a', 6)])
    expect(productsOf([gear, iron('a', 1), { ...gear, id: 'g2', extraRate: 1 }])[0].itemId).toBe('gear')
  })

  it('folds duplicates of a legacy block-level goals list', () => {
    const goals = [{ id: 'a', itemId: 'iron-plate', rate: 20 }, { id: 'b', itemId: 'iron-plate', rate: 30 }]
    expect(load([blockJson('b1', { goals })]).blocks[0].products).toEqual([iron('a', 50)])
  })

  it('is idempotent', () => {
    const first = load([blockJson('b1', { products: [iron('a', 20), gear, iron('b', 30)] })])
    expect(parseAppState(JSON.parse(JSON.stringify(first)))).toEqual(first)
  })

  it('leaves a block without duplicates as it was', () => {
    expect(productsOf([iron('a', 20), gear])).toEqual([iron('a', 20), gear])
  })

  it('keeps the connections that point at the merged block', () => {
    const inputConnections = [{ id: 'c', itemId: 'iron-plate', fromBlockId: 'S' }]
    const state = load([blockJson('T', { inputConnections }), blockJson('S', { products: [iron('a', 1), iron('b', 2)] })])
    expect(state.blocks[0].inputConnections).toEqual(inputConnections)
    expect(state.blocks[1].products).toEqual([iron('a', 3)])
  })
})

describe('parseModSet', () => {
  it('reads the same mod set as the full load, so a migrated upload keeps the id plans use', () => {
    const json = readFileSync('public/data/kompetenz-seablock/game-data.json', 'utf8')
    expect(parseModSet(json)).toEqual(loadGameDataFromJson(json).modSet)
  })
})
