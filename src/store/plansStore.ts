import { create } from 'zustand'
import type { PlanEntry } from '../data/types'

/**
 * A plan that is being opened, or that could not be: the editor is replaced by
 * a state screen while this is set, and nothing is autosaved.
 */
export type Opening =
  | { type: 'loading'; planId: string; dataSet: string }
  | { type: 'error'; planId: string; dataSet: string; message: string }
  | { type: 'missing-upload'; planId: string; dataSet: string }
  | { type: 'unknown-data-set'; planId: string }

export interface PlansState {
  /** Normalised id of the loaded data set of the open plan; null while no plan is open (the library). */
  sourceId: string | null
  /** Every plan of every data set, in library order, kept in step with the stored list. */
  plans: PlanEntry[]
  /** This tab's open plan; null while no plan is open (the library). */
  activePlanId: string | null
  /** The plan being opened (or that failed to open); `sourceId` and `activePlanId` keep describing the open one until the swap. */
  opening: Opening | null
}

/**
 * The plan list. Only `persistence.ts` writes to it; it also tells the
 * autosave which key the current plan belongs to.
 */
export const usePlansStore = create<PlansState>(() => ({ sourceId: null, plans: [], activePlanId: null, opening: null }))

export function selectActivePlanEntry(s: PlansState): PlanEntry | undefined {
  return s.plans.find(p => p.id === s.activePlanId)
}

/** The plan the screen is about: the one being opened, else the open one. */
export function selectShownPlanId(s: PlansState): string | null {
  return s.opening?.planId ?? s.activePlanId
}

export function selectShownPlanEntry(s: PlansState): PlanEntry | undefined {
  const id = selectShownPlanId(s)
  return id === null ? undefined : s.plans.find(p => p.id === id)
}
