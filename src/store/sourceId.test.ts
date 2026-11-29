import { describe, it, expect } from 'vitest'
import {
  normalizeDatasetId, legacyPlanStorageKey, legacyPlanIndexKey, legacyPlanKey, legacyPlanKeyPrefix, planKey, isStorageKeyOf,
  isSameDataSet, customDisplayName, parseLegacyPlanStorageKey, PLAN_KEY_PREFIX, PLAN_LIST_KEY,
} from './sourceId'

describe('normalizeDatasetId', () => {
  it('drops trailing slashes', () => {
    expect(normalizeDatasetId('kompetenz-seablock/')).toBe('kompetenz-seablock')
    expect(normalizeDatasetId('kompetenz-seablock//')).toBe('kompetenz-seablock')
  })

  it('leaves ids without a trailing slash unchanged', () => {
    expect(normalizeDatasetId('nullius')).toBe('nullius')
  })
})

describe('plan storage keys', () => {
  it('ignores trailing slashes in the source id of the old-layout keys', () => {
    expect(legacyPlanStorageKey('kompetenz-seablock/')).toBe(legacyPlanStorageKey('kompetenz-seablock'))
    expect(legacyPlanIndexKey('kompetenz-seablock/')).toBe(legacyPlanIndexKey('kompetenz-seablock'))
    expect(legacyPlanKey('kompetenz-seablock/', 'p1')).toBe(legacyPlanKey('kompetenz-seablock', 'p1'))
  })

  it('keys a plan by its id alone', () => {
    expect(planKey('p')).toBe('factorio-planner:plan:p')
  })

  it('keeps the plan list key out of the plan key prefix, though both start alike', () => {
    expect(PLAN_LIST_KEY.startsWith(PLAN_KEY_PREFIX)).toBe(false)
    expect(PLAN_LIST_KEY.startsWith('factorio-planner:plan')).toBe(true)
  })

  it('differs per source', () => {
    expect(legacyPlanStorageKey('nullius')).not.toBe(legacyPlanStorageKey('custom:a.json'))
  })

  it('puts an old-layout plan key under its data set prefix, which ends in a slash', () => {
    expect(legacyPlanKeyPrefix('nullius').endsWith('/')).toBe(true)
    expect(legacyPlanKey('nullius', 'p1').startsWith(legacyPlanKeyPrefix('nullius'))).toBe(true)
  })
})

describe('isStorageKeyOf', () => {
  it('matches the old-layout single, index and plan keys of a data set, with :corrupt copies', () => {
    const id = 'custom:a.json#1'
    for (const key of [legacyPlanStorageKey(id), legacyPlanIndexKey(id), legacyPlanKey(id, 'p'), legacyPlanKey(id, 'p') + ':corrupt', legacyPlanIndexKey(id) + ':corrupt']) {
      expect(isStorageKeyOf(key, id), key).toBe(true)
    }
  })

  it('does not match an upload whose name only starts like it', () => {
    const id = 'custom:a.json#1'
    const other = 'custom:a.json#12'
    for (const key of [legacyPlanStorageKey(other), legacyPlanIndexKey(other), legacyPlanKey(other, 'p'), legacyPlanStorageKey(other) + ':corrupt']) {
      expect(isStorageKeyOf(key, id), key).toBe(false)
    }
  })
})

describe('parseLegacyPlanStorageKey', () => {
  it('classifies each kind of old key, with its :corrupt copy', () => {
    expect(parseLegacyPlanStorageKey('factorio-planner:app-state:nullius')).toEqual({ kind: 'single', sourceId: 'nullius' })
    expect(parseLegacyPlanStorageKey('factorio-planner:plan-index:nullius')).toEqual({ kind: 'index', sourceId: 'nullius', corrupt: false })
    expect(parseLegacyPlanStorageKey('factorio-planner:plan-index:nullius:corrupt')).toEqual({ kind: 'index', sourceId: 'nullius', corrupt: true })
    expect(parseLegacyPlanStorageKey('factorio-planner:plan:nullius/abc')).toEqual({ kind: 'plan', sourceId: 'nullius', planId: 'abc', corrupt: false })
    expect(parseLegacyPlanStorageKey('factorio-planner:plan:nullius/abc:corrupt')).toEqual({ kind: 'plan', sourceId: 'nullius', planId: 'abc', corrupt: true })
  })

  it('normalises the source id', () => {
    expect(parseLegacyPlanStorageKey('factorio-planner:plan-index:kompetenz-seablock/')).toEqual({ kind: 'index', sourceId: 'kompetenz-seablock', corrupt: false })
    expect(parseLegacyPlanStorageKey('factorio-planner:app-state:kompetenz-seablock/')).toEqual({ kind: 'single', sourceId: 'kompetenz-seablock' })
  })

  it('reads an upload\'s source id with its fingerprint', () => {
    expect(parseLegacyPlanStorageKey('factorio-planner:plan:custom:a.json#0000000a/p')).toEqual({ kind: 'plan', sourceId: 'custom:a.json#0000000a', planId: 'p', corrupt: false })
    expect(parseLegacyPlanStorageKey('factorio-planner:plan-index:custom:a.json#0000000a')).toEqual({ kind: 'index', sourceId: 'custom:a.json#0000000a', corrupt: false })
  })

  it('is null for new-layout keys, a corrupt single plan, the global key and other keys', () => {
    for (const key of [
      'factorio-planner:plan:3f2c', 'factorio-planner:plan:3f2c:corrupt', 'factorio-planner:plans', 'factorio-planner:plans:corrupt',
      'factorio-planner:app-state:nullius:corrupt', 'factorio-planner:app-state', 'factorio-planner:plan:nullius/', 'factorio-planner:game-data-source', 'x',
    ]) expect(parseLegacyPlanStorageKey(key), key).toBeNull()
  })
})

describe('isSameDataSet', () => {
  it.each([
    ['nullius', 'nullius', true],
    ['kompetenz-seablock/', 'kompetenz-seablock', true],
    ['kompetenz-seablock', 'nullius', false],
    ['custom:a.json#0000abcd', 'custom:b.json#0000abcd', true],
    ['custom:a.json#0000abcd', 'custom:a.json#1111ffff', false],
    ['custom:a.json', 'custom:b.json', false],
    ['nullius', 'custom:nullius#0000abcd', false],
  ])('%s vs %s is %s', (a, b, expected) => {
    expect(isSameDataSet(a, b)).toBe(expected)
  })
})

describe('customDisplayName', () => {
  it('drops the fingerprint of an upload id', () => {
    expect(customDisplayName('custom:my#file.json#0000abcd')).toBe('my#file.json')
  })

  it('is null for bundled ids', () => {
    expect(customDisplayName('nullius')).toBeNull()
  })
})
