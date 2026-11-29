import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useGameDataStore } from '../store/gameDataStore'
import { usePlansStore } from '../store/plansStore'
import { checkPlanImport, importPlanAsNew, loadDataSetForImport, dataSetMismatchMessage, releaseUnusedUpload } from '../store/persistence'
import type { AppState, PlanDataSetStamp } from '../data/types'
import { dataSetName } from '../store/dataSets'
import { Modal } from './Modal'
import { DataSetChoice } from './DataSetChoice'

type ImportDialog =
  | null
  | {
    kind: 'warning'; fileName: string; appState: AppState; unknownIds: string[]; sourceId: string
    /** The file's stamp: none, naming the loaded data set, or naming another one. */
    stamp: { kind: 'none' } | { kind: 'match' } | { kind: 'mismatch'; stamp: PlanDataSetStamp }
    loadedName: string; loadedVersion: string
  }
  | { kind: 'error'; fileName: string; message: string }
  /** Library only: which game the picked file is imported into, asked before it is checked. */
  | { kind: 'choose-game'; fileName: string; json: string }

/**
 * The import flow: `startImport` opens the file picker, `dialog` is the
 * warning / error modal. The pick is async, so the owner must stay mounted
 * after the menu closes for the dialog to appear.
 */
export function usePlanImport(): { startImport: () => void; dialog: ReactNode } {
  const [dialog, setDialog] = useState<ImportDialog>(null)
  const [busy, setBusy] = useState(false)
  // Cancel (or Escape) while the data loads closes the dialog; the late result must not act on what is shown by then.
  const mounted = useRef(true)
  // Bumped by every `go` and by `close`: a load result that finds another value belongs to a dialog that is gone.
  const token = useRef(0)
  // An uploaded game data file stored for this import; released when the dialog closes without a plan using it.
  const pendingUpload = useRef<string | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function handleFile(file: File) {
    let json: string
    try {
      json = await file.text()
    } catch {
      setDialog({ kind: 'error', fileName: file.name, message: 'Could not read the file.' })
      return
    }
    // Without an open plan nothing says which game the file is for yet (phase 5 reads the stamp): ask first.
    if (usePlansStore.getState().activePlanId === null) {
      setDialog({ kind: 'choose-game', fileName: file.name, json })
      return
    }
    proceed(json, file.name)
  }

  /** Check the file against the loaded game data, then import it or ask about what looks off. */
  function proceed(json: string, fileName: string) {
    const current = useGameDataStore.getState().status
    if (current.type !== 'loaded') {
      setDialog({ kind: 'error', fileName, message: 'Load game data before importing a plan.' })
      return
    }
    const check = checkPlanImport(json, current.gameData, current.sourceId)
    if (check.type === 'error') {
      setDialog({ kind: 'error', fileName, message: check.message })
    } else if (check.unknownIds.length === 0 && !check.dataSetMismatch) {
      // Nothing is overwritten and nothing looks off: no need to ask.
      const result = importPlanAsNew(check.appState, check.sourceId, fileName)
      if (result.type === 'error') setDialog({ kind: 'error', fileName, message: result.message })
    } else {
      setDialog({
        kind: 'warning',
        fileName,
        appState: check.appState,
        unknownIds: check.unknownIds,
        sourceId: check.sourceId,
        stamp: check.stamp === null ? { kind: 'none' } : check.dataSetMismatch ? { kind: 'mismatch', stamp: check.stamp } : { kind: 'match' },
        loadedName: dataSetName(current.sourceId),
        loadedVersion: current.gameData.factorioVersion,
      })
    }
  }

  // The input lives in the DOM only while a pick is in flight (some WebKit
  // versions do not fire `change` on a detached input); a fresh one per click
  // lets the same file be picked twice.
  function startImport() {
    document.querySelectorAll('[data-plan-import-input]').forEach(el => el.remove())
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.hidden = true
    input.style.display = 'none'
    input.setAttribute('data-plan-import-input', '')
    input.onchange = () => {
      const file = input.files?.[0]
      input.remove()
      if (file) void handleFile(file)
    }
    input.addEventListener('cancel', () => input.remove())
    document.body.appendChild(input)
    input.click()
  }

  function close() {
    token.current++
    setBusy(false)
    setDialog(null)
    const id = pendingUpload.current
    pendingUpload.current = null
    // A no-op when a plan now uses the upload.
    if (id !== null) void releaseUnusedUpload(id)
  }

  function go(dialogState: { fileName: string; json: string }, dataSet: string, reload?: boolean) {
    setBusy(true)
    const mine = ++token.current
    void loadDataSetForImport(dataSet, { reload }).then(r => {
      if (!mounted.current || token.current !== mine) return
      setBusy(false)
      if (r.type === 'failed') { setDialog({ kind: 'error', fileName: dialogState.fileName, message: r.message }); return }
      setDialog(null)
      proceed(dialogState.json, dialogState.fileName)
    })
  }

  const dialogs = (
    <>
      {dialog?.kind === 'choose-game' && (
        <Modal onClose={close} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-1">Which game is the plan for?</h2>
          <p className="text-gray-300 text-xs mb-3 truncate">{dialog.fileName}</p>
          <DataSetChoice disabled={busy} onPick={id => go(dialog, id)} onUploaded={id => {
            const previous = pendingUpload.current
            pendingUpload.current = id
            if (previous !== null && previous !== id) void releaseUnusedUpload(previous)
            go(dialog, id, true)
          }} />
          <div className="flex justify-end mt-3">
            <button
              onClick={close}
              className="text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1"
            >
              Cancel
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'warning' && (
        <Modal onClose={close} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Import &quot;{dialog.fileName}&quot;?</h2>
          {dialog.stamp.kind === 'mismatch' && (
            <p className="text-amber-400 text-xs mb-3" data-testid="import-data-set-mismatch">
              {dataSetMismatchMessage(dialog.stamp.stamp, dialog.loadedName, dialog.loadedVersion)}{dialog.unknownIds.length === 0 ? ' All its recipes and goal items exist in the loaded game data.' : ''}
            </p>
          )}
          {dialog.unknownIds.length > 0 && (
            <p className="text-amber-400 text-xs mb-3" data-testid="import-unknown-ids">
              {dialog.unknownIds.length} recipe(s) or item(s) are not in the loaded game data and cannot be produced: {dialog.unknownIds.slice(0, 5).join(', ')}{dialog.unknownIds.length > 5 ? '…' : ''}.
              {dialog.stamp.kind === 'none' ? ' The plan may have been made for another data set.' : dialog.stamp.kind === 'mismatch' ? '' : ' The game data may have changed since the plan was exported.'}
            </p>
          )}
          <p className="text-gray-300 mb-3">It will be added as a new plan.</p>
          <div className="flex justify-end gap-2">
            <button
              onClick={close}
              className="text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1"
            >
              Cancel
            </button>
            <button
              onClick={() => {
                const result = importPlanAsNew(dialog.appState, dialog.sourceId, dialog.fileName)
                if (result.type === 'error') {
                  setDialog({ kind: 'error', fileName: dialog.fileName, message: result.message })
                } else {
                  close()
                }
              }}
              className="text-xs bg-blue-600 text-white hover:bg-blue-500 rounded px-3 py-1"
            >
              Import anyway
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'error' && (
        <Modal onClose={close} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Could not import &quot;{dialog.fileName}&quot;</h2>
          <pre className="whitespace-pre-wrap text-red-400 text-xs mb-3">{dialog.message}</pre>
          <div className="flex justify-end">
            <button
              onClick={close}
              className="text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1"
            >
              Close
            </button>
          </div>
        </Modal>
      )}
    </>
  )

  return { startImport, dialog: dialogs }
}
