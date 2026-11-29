import { describe, it, expect } from 'vitest'
import { selectShownPlanId, selectShownPlanEntry, selectActivePlanEntry, type PlansState } from './plansStore'

const T0 = '2026-01-01T00:00:00.000Z'
const state = (over: Partial<PlansState>): PlansState => ({
  sourceId: 'nullius',
  plans: [{ id: 'a', name: 'A', dataSet: 'nullius', updatedAt: T0 }, { id: 'b', name: 'B', dataSet: 'kompetenz-seablock', updatedAt: T0 }],
  activePlanId: 'a',
  opening: null,
  ...over,
})

describe('plansStore selectors', () => {
  it('shows the open plan when nothing is opening', () => {
    expect(selectShownPlanId(state({}))).toBe('a')
    expect(selectShownPlanEntry(state({}))).toMatchObject({ name: 'A' })
  })

  it('shows the plan being opened while one is', () => {
    const s = state({ opening: { type: 'loading', planId: 'b', dataSet: 'kompetenz-seablock' } })
    expect(selectShownPlanId(s)).toBe('b')
    expect(selectShownPlanEntry(s)).toMatchObject({ name: 'B' })
    expect(selectActivePlanEntry(s)).toMatchObject({ name: 'A' })
  })

  it('has nothing to show before a plan is open', () => {
    const s = state({ activePlanId: null, sourceId: null })
    expect(selectShownPlanId(s)).toBeNull()
    expect(selectShownPlanEntry(s)).toBeUndefined()
  })
})
