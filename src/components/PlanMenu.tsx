import { useState, type ReactNode } from 'react'
import { useGameDataStore } from '../store/gameDataStore'
import { useBlockStore } from '../store/blockStore'
import { usePlansStore, selectShownPlanEntry, selectShownPlanId } from '../store/plansStore'
import { dataSetBadge } from '../store/dataSets'
import type { LoadAppStateResult } from '../store/persistence'
import { openPlan, duplicatePlan, renamePlan, deletePlan } from '../store/persistence'
import { Modal } from './Modal'
import { PlanNameDialog } from './PlanNameDialog'
import { NewPlanDialog } from './NewPlanDialog'
import { ITEM_CLASS } from './MenuButton'
import { PlusIcon, PencilIcon, CopyIcon, TrashIcon } from './icons'

type PlanDialog = null | { kind: 'new' } | { kind: 'rename' } | { kind: 'delete' } | { kind: 'error'; message: string }

const SECONDARY_BUTTON = 'text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1'

const TILE_CLASS = 'flex flex-col items-center gap-0.5 py-1.5 bg-gray-900 border border-gray-700 rounded-md text-[11px] hover:bg-gray-700 focus:bg-gray-700 outline-none disabled:opacity-50 disabled:cursor-not-allowed'

interface PlanSection {
  /** The plan the screen is about (the one being opened, else the open one), or null while there is none. */
  active: { id: string; name: string } | null
  /** The Plans heading, radio group and action tiles, for the workspace panel. */
  renderItems: (close: (returnFocus: boolean) => void) => ReactNode
  /** Rename / delete / error modals; render them outside the panel, which unmounts on close. */
  dialogs: ReactNode
}

/**
 * Every plan (open, create, rename, duplicate, delete) as a section of the
 * workspace menu. Rename, duplicate and delete apply to the open plan. The
 * owner must stay mounted so the dialogs outlive the panel.
 */
export function usePlanSection(): PlanSection {
  const status = useGameDataStore(s => s.status)
  const listed = usePlansStore(s => s.plans)
  const activePlanId = usePlansStore(s => s.activePlanId)
  const opening = usePlansStore(s => s.opening)
  const shownId = usePlansStore(selectShownPlanId)
  const active = usePlansStore(selectShownPlanEntry)
  const activeBlockCount = useBlockStore(s => s.blocks.length)
  const [dialog, setDialog] = useState<PlanDialog>(null)

  const ready = status.type === 'loaded' && opening === null && activePlanId !== null
  const dataSets = listed.map(p => p.dataSet)

  const close = () => setDialog(null)
  // Run a plan action; a refused one (stale plan, changed game data) is shown instead of silently ignored.
  const run = (result: LoadAppStateResult) => setDialog(result.type === 'error' ? { kind: 'error', message: result.message } : null)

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
                  void openPlan(p.id).then(r => { if (r.type === 'error') setDialog({ kind: 'error', message: r.message }) })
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
        <div className="grid grid-cols-4 gap-1 px-2 py-1">
          <button type="button" role="menuitem" aria-label="New plan" tabIndex={-1} className={`${TILE_CLASS} text-gray-200`} onClick={() => { setDialog({ kind: 'new' }); closeMenu(false) }}>
            <PlusIcon /><span aria-hidden>New</span>
          </button>
          <button type="button" role="menuitem" aria-label="Rename plan" disabled={!ready} tabIndex={-1} className={`${TILE_CLASS} text-gray-200`} onClick={() => { setDialog({ kind: 'rename' }); closeMenu(false) }}>
            <PencilIcon /><span aria-hidden>Rename</span>
          </button>
          <button type="button" role="menuitem" aria-label="Duplicate plan" disabled={!ready} tabIndex={-1} className={`${TILE_CLASS} text-gray-200`} onClick={() => { run(duplicatePlan()); closeMenu(true) }}>
            <CopyIcon /><span aria-hidden>Duplicate</span>
          </button>
          <button type="button" role="menuitem" aria-label="Delete plan" disabled={!ready} tabIndex={-1} className={`${TILE_CLASS} text-red-400`} onClick={() => { setDialog({ kind: 'delete' }); closeMenu(false) }}>
            <TrashIcon /><span aria-hidden>Delete</span>
          </button>
        </div>
      </>
    )
  }

  const dialogs = (
    <>
      {dialog?.kind === 'new' && <NewPlanDialog onClose={close} />}
      {dialog?.kind === 'rename' && active && (
        <PlanNameDialog
          initialName={active.name}
          onClose={close}
          onSubmit={name => run(renamePlan(active.id, name))}
        />
      )}
      {dialog?.kind === 'delete' && active && (
        <Modal onClose={close} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Delete plan &quot;{active.name}&quot;?</h2>
          <p className="text-gray-300 mb-3">
            Its {activeBlockCount} {activeBlockCount === 1 ? 'block' : 'blocks'} will be lost. This cannot be undone; export it first to keep it.
            {listed.length === 1 && ' An empty plan replaces it.'}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} className={SECONDARY_BUTTON}>Cancel</button>
            <button
              type="button"
              onClick={() => run(deletePlan(active.id))}
              className="text-xs bg-red-600 text-white hover:bg-red-500 rounded px-3 py-1"
            >
              Delete plan
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'error' && (
        <Modal onClose={close} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Plan action failed</h2>
          <pre className="whitespace-pre-wrap text-red-400 text-xs mb-3">{dialog.message}</pre>
          <div className="flex justify-end">
            <button type="button" onClick={close} className={SECONDARY_BUTTON}>Close</button>
          </div>
        </Modal>
      )}
    </>
  )

  return { active: active ?? null, renderItems, dialogs }
}
