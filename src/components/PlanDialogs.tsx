import { useMemo, useState, type ReactNode } from 'react'
import { usePlansStore } from '../store/plansStore'
import { renamePlan, deletePlan, storedBlockCount, type LoadAppStateResult } from '../store/persistence'
import { Modal } from './Modal'
import { PlanNameDialog } from './PlanNameDialog'
import { NewPlanDialog } from './NewPlanDialog'

export type PlanDialog =
  | null
  | { kind: 'new' }
  | { kind: 'rename'; planId: string }
  | { kind: 'delete'; planId: string }
  | { kind: 'error'; message: string }

const SECONDARY_BUTTON = 'text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1'

export interface PlanDialogs {
  open: (d: Exclude<PlanDialog, null>) => void
  /** Closes the dialog on an ok result, shows an error result in the error dialog. */
  run: (result: LoadAppStateResult) => void
  /** The new, rename, delete and error modals; render them outside any panel that unmounts on close. */
  dialogs: ReactNode
}

/**
 * The plan dialogs shared by the workspace menu and the plan library. Rename and delete are pinned to the plan they
 * were opened for: when it is gone from the list the dialog closes instead of following another plan.
 */
export function usePlanDialogs(): PlanDialogs {
  const [shown, setDialog] = useState<PlanDialog>(null)
  const plans = usePlansStore(s => s.plans)
  const activePlanId = usePlansStore(s => s.activePlanId)

  // A rename or delete dialog whose plan is gone from the list (deleted in another tab) shows nothing.
  const pinned = shown?.kind === 'rename' || shown?.kind === 'delete' ? plans.find(p => p.id === shown.planId) : undefined
  const dialog = (shown?.kind === 'rename' || shown?.kind === 'delete') && pinned === undefined ? null : shown

  const close = () => setDialog(null)
  const run = (result: LoadAppStateResult) => setDialog(result.type === 'error' ? { kind: 'error', message: result.message } : null)

  // Reads and parses the stored plan: once per dialog, not on every render.
  const deleteId = dialog?.kind === 'delete' ? pinned?.id : undefined
  const count = useMemo(() => (deleteId === undefined ? null : storedBlockCount(deleteId)), [deleteId])
  let deleteBody: ReactNode = null
  if (dialog?.kind === 'delete' && pinned) {
    deleteBody = (
      <p className="text-gray-300 mb-3">
        {count !== null && `Its ${count} ${count === 1 ? 'block' : 'blocks'} will be lost. `}This cannot be undone; export it first to keep it.
        {plans.length === 1 && activePlanId === pinned.id && ' You will be back at the plan library.'}
      </p>
    )
  }

  const dialogs = (
    <>
      {dialog?.kind === 'new' && <NewPlanDialog onClose={close} />}
      {dialog?.kind === 'rename' && pinned && (
        <PlanNameDialog
          initialName={pinned.name}
          onClose={close}
          onSubmit={name => run(renamePlan(pinned.id, name))}
        />
      )}
      {dialog?.kind === 'delete' && pinned && (
        <Modal onClose={close} label={`Delete plan "${pinned.name}"?`} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Delete plan &quot;{pinned.name}&quot;?</h2>
          {deleteBody}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} className={SECONDARY_BUTTON}>Cancel</button>
            <button
              type="button"
              onClick={() => run(deletePlan(pinned.id))}
              className="text-xs bg-red-600 text-white hover:bg-red-500 rounded px-3 py-1"
            >
              Delete plan
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'error' && (
        <Modal onClose={close} label="Plan action failed" className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Plan action failed</h2>
          <pre className="whitespace-pre-wrap text-red-400 text-xs mb-3">{dialog.message}</pre>
          <div className="flex justify-end">
            <button type="button" onClick={close} className={SECONDARY_BUTTON}>Close</button>
          </div>
        </Modal>
      )}
    </>
  )

  return { open: setDialog, run, dialogs }
}
