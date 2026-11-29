import { create } from 'zustand'
import type { PlanEntry } from '../data/types'

export interface PlansState {
  /** Normalised id of the loaded data set whose plans the menu shows; null until one is active. */
  sourceId: string | null
  /** Every plan of every data set, in library order, kept in step with the stored list. */
  plans: PlanEntry[]
  /** This tab's open plan; null until a data set is active. */
  activePlanId: string | null
}

/**
 * The plan list. Only `persistence.ts` writes to it; it also tells the
 * autosave which key the current plan belongs to.
 */
export const usePlansStore = create<PlansState>(() => ({ sourceId: null, plans: [], activePlanId: null }))

export function selectActivePlanEntry(s: PlansState): PlanEntry | undefined {
  return s.plans.find(p => p.id === s.activePlanId)
}

/** The plans of one data set, in list order (pure; call through useMemo, it returns a new array). */
export function plansOfDataSet(plans: readonly PlanEntry[], sourceId: string | null): PlanEntry[] {
  return sourceId === null ? [] : plans.filter(p => p.dataSet === sourceId)
}
