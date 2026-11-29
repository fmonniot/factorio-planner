import type { ReactNode } from 'react'
import { usePlansStore, selectShownPlanEntry, selectShownPlanId } from '../store/plansStore'
import { dataSetBadge } from '../store/dataSets'
import { openPlan, duplicatePlan, openLibrary } from '../store/persistence'
import { usePlanDialogs } from './PlanDialogs'
import { ITEM_CLASS } from './MenuButton'
import { PlusIcon, PencilIcon, CopyIcon, TrashIcon, LayersIcon } from './icons'

const TILE_CLASS = 'flex flex-col items-center gap-0.5 py-1.5 bg-gray-900 border border-gray-700 rounded-md text-[11px] hover:bg-gray-700 focus:bg-gray-700 outline-none disabled:opacity-50 disabled:cursor-not-allowed'

interface PlanSection {
  /** The plan the screen is about (the one being opened, else the open one), or null while there is none. */
  active: { id: string; name: string } | null
  /** Whether any plan is listed (the panel then has a Plans section). */
  hasPlans: boolean
  /** The Plans heading and radio group, and while a plan is shown the All plans item and the action tiles, for the workspace panel. */
  renderItems: (close: (returnFocus: boolean) => void) => ReactNode
  /** New / rename / delete / error modals; render them outside the panel, which unmounts on close. */
  dialogs: ReactNode
  /** Shows the "Plan action failed" modal with `message`. */
  showError: (message: string) => void
}

/**
 * The plans (open, create, rename, duplicate, delete) as a section of the
 * workspace menu. Rename, duplicate and delete apply to the plan shown; the
 * library (no plan shown) carries them on its rows instead. The
 * owner must stay mounted so the dialogs outlive the panel.
 */
export function usePlanSection(): PlanSection {
  const listed = usePlansStore(s => s.plans)
  const activePlanId = usePlansStore(s => s.activePlanId)
  const opening = usePlansStore(s => s.opening)
  const shownId = usePlansStore(selectShownPlanId)
  const active = usePlansStore(selectShownPlanEntry)
  const { open, run, dialogs } = usePlanDialogs()

  const inPlan = shownId !== null
  const ready = activePlanId !== null && opening === null
  const dataSets = listed.map(p => p.dataSet)

  function renderItems(closeMenu: (returnFocus: boolean) => void) {
    if (listed.length === 0) return null
    return (
      <>
        <div aria-hidden className="text-[11px] uppercase tracking-wide text-gray-400 px-3 pt-2 pb-1">Plans</div>
        <div role="group" aria-label="Plans" className="flex flex-col">
          {listed.map(p => {
            const checked = p.id === shownId
            const badgeId = `plan-data-set-${p.id}`
            return (
              <button
                key={p.id}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                aria-label={p.name}
                aria-describedby={badgeId}
                data-tip={p.name}
                tabIndex={-1}
                className={ITEM_CLASS}
                onClick={() => {
                  void openPlan(p.id).then(r => { if (r.type === 'error') open({ kind: 'error', message: r.message }) })
                  closeMenu(true)
                }}
              >
                <span aria-hidden className="w-3 inline-block shrink-0">{checked ? '✓' : ''}</span>
                <span className="truncate max-w-44">{p.name}</span>
                <span id={badgeId} data-testid="plan-data-set" className="ml-auto pl-2 text-[11px] text-gray-400 truncate max-w-24 shrink-0">{dataSetBadge(p.dataSet, dataSets)}</span>
              </button>
            )
          })}
        </div>
        {inPlan && active && (
          <>
            <button type="button" role="menuitem" aria-label="All plans" tabIndex={-1} className={`${ITEM_CLASS} text-gray-200`} onClick={() => { openLibrary(); closeMenu(true) }}>
              <LayersIcon />All plans
            </button>
            <div className="grid grid-cols-4 gap-1 px-2 py-1">
              <button type="button" role="menuitem" aria-label="New plan" tabIndex={-1} className={`${TILE_CLASS} text-gray-200`} onClick={() => { open({ kind: 'new' }); closeMenu(false) }}>
                <PlusIcon /><span aria-hidden>New</span>
              </button>
              <button type="button" role="menuitem" aria-label="Rename plan" disabled={!ready} tabIndex={-1} className={`${TILE_CLASS} text-gray-200`} onClick={() => { open({ kind: 'rename', planId: active.id }); closeMenu(false) }}>
                <PencilIcon /><span aria-hidden>Rename</span>
              </button>
              <button type="button" role="menuitem" aria-label="Duplicate plan" disabled={!ready} tabIndex={-1} className={`${TILE_CLASS} text-gray-200`} onClick={() => { run(duplicatePlan()); closeMenu(true) }}>
                <CopyIcon /><span aria-hidden>Duplicate</span>
              </button>
              <button type="button" role="menuitem" aria-label="Delete plan" disabled={!ready} tabIndex={-1} className={`${TILE_CLASS} text-red-400`} onClick={() => { open({ kind: 'delete', planId: active.id }); closeMenu(false) }}>
                <TrashIcon /><span aria-hidden>Delete</span>
              </button>
            </div>
          </>
        )}
      </>
    )
  }

  return { active: active ?? null, hasPlans: listed.length > 0, renderItems, dialogs, showError: (message: string) => open({ kind: 'error', message }) }
}
