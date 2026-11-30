import { useEffect, useRef, useState, type ReactNode } from 'react'
import { checkPlanImport, importPlanAsNew, releaseUnusedUpload } from '../store/persistence'
import { routePlanStamp, checkPlanAgainstDataSet } from '../store/planImport'
import type { AppState } from '../data/types'
import { dataSetName } from '../store/dataSets'
import { Modal } from './Modal'
import { DataSetChoice } from './DataSetChoice'
import { UploadFilePrompt } from './UploadFilePrompt'

type ImportDialog =
  | null
  /** Reading the plan's data set. */
  | { kind: 'checking'; fileName: string }
  /** The file does not say which game it is for. */
  | { kind: 'choose-game'; fileName: string; appState: AppState; token: number }
  /** The file names an upload this browser does not have. */
  | { kind: 'needs-file'; fileName: string; appState: AppState; dataSet: string; token: number }
  | {
    kind: 'warning'; fileName: string; appState: AppState; dataSet: string; unknownIds: string[]
    /** Whether the data set came from the file's stamp or from the player's pick. */
    origin: 'stamp' | 'picked'
    /** The data set's file was stored by this import, so the loaded copy may be stale. */
    fresh: boolean
  }
  | { kind: 'error'; fileName: string; message: string }

/**
 * The import flow: `startImport` opens the file picker, `dialog` is the
 * checking / question / warning / error modal. The pick is async, so the owner must stay mounted
 * after the menu closes for the dialog to appear. The file's stamp picks the data set; nothing
 * loaded changes until the imported plan opens.
 */
export function usePlanImport(): { startImport: () => void; dialog: ReactNode } {
  const [dialog, setDialog] = useState<ImportDialog>(null)
  // Cancel (or Escape) while the data loads closes the dialog; the late result must not act on what is shown by then.
  const mounted = useRef(true)
  // Bumped by every step and by `close`: a result that finds another value belongs to a dialog that is gone.
  const token = useRef(0)
  // An uploaded game data file stored for this import; released when the dialog closes without a plan using it.
  const pendingUpload = useRef<string | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => {
      // Every late result checks `mounted`, so no token bump is needed here.
      mounted.current = false
      // A no-op when a plan uses the upload.
      const id = pendingUpload.current
      pendingUpload.current = null
      if (id !== null) void releaseUnusedUpload(id)
    }
  }, [])

  /** A store that finishes after its dialog was closed (or the owner left) must not resume the import. */
  function isStale(shown: number, id: string): boolean {
    if (mounted.current && token.current === shown) return false
    void releaseUnusedUpload(id)
    return true
  }

  async function handleFile(file: File) {
    const fileName = file.name
    let json: string
    try {
      json = await file.text()
    } catch {
      setDialog({ kind: 'error', fileName, message: 'Could not read the file.' })
      return
    }
    const parsed = checkPlanImport(json)
    if (parsed.type === 'error') {
      setDialog({ kind: 'error', fileName, message: parsed.message })
      return
    }
    const mine = ++token.current
    setDialog({ kind: 'checking', fileName })
    const route = await routePlanStamp(parsed.stamp)
    if (!mounted.current || token.current !== mine) return
    switch (route.type) {
      case 'error': setDialog({ kind: 'error', fileName, message: route.message }); break
      case 'ask': setDialog({ kind: 'choose-game', fileName, appState: parsed.appState, token: mine }); break
      case 'missing-upload': setDialog({ kind: 'needs-file', fileName, appState: parsed.appState, dataSet: route.dataSet, token: mine }); break
      case 'data-set': void run(parsed.appState, fileName, route.dataSet, 'stamp', false); break
    }
  }

  /** Check the plan against its own data set, then import it or ask about what looks off. */
  async function run(appState: AppState, fileName: string, dataSet: string, origin: 'stamp' | 'picked', fresh: boolean) {
    const mine = ++token.current
    setDialog({ kind: 'checking', fileName })
    const r = await checkPlanAgainstDataSet(appState, dataSet, { fresh })
    if (!mounted.current || token.current !== mine) return
    if (r.type === 'error') setDialog({ kind: 'error', fileName, message: r.message })
    else if (r.unknownIds.length === 0) finish(appState, fileName, dataSet, fresh)
    else setDialog({ kind: 'warning', fileName, appState, dataSet, unknownIds: r.unknownIds, origin, fresh })
  }

  function finish(appState: AppState, fileName: string, dataSet: string, fresh: boolean) {
    const result = importPlanAsNew(appState, dataSet, fileName, { reload: fresh })
    if (result.type === 'error') setDialog({ kind: 'error', fileName, message: result.message })
    else close()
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
    setDialog(null)
    const id = pendingUpload.current
    pendingUpload.current = null
    // A no-op when a plan now uses the upload.
    if (id !== null) void releaseUnusedUpload(id)
  }

  const dialogs = (
    <>
      {dialog?.kind === 'checking' && (
        <Modal onClose={close} label="Reading the game data" className="p-4 w-96 text-sm">
          <p role="status" className="text-gray-200">Reading the game data…</p>
          <p className="text-gray-300 text-xs mt-1 mb-3 truncate">{dialog.fileName}</p>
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
      {dialog?.kind === 'needs-file' && (
        <Modal onClose={close} label={`Import "${dialog.fileName}"?`} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Import &quot;{dialog.fileName}&quot;?</h2>
          <div className="flex flex-col items-start gap-2">
            <UploadFilePrompt dataSet={dialog.dataSet} onStored={() => {
              if (isStale(dialog.token, dialog.dataSet)) return
              pendingUpload.current = dialog.dataSet
              void run(dialog.appState, dialog.fileName, dialog.dataSet, 'stamp', true)
            }} />
          </div>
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
      {dialog?.kind === 'choose-game' && (
        <Modal onClose={close} label="Which game is the plan for?" className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-1">Which game is the plan for?</h2>
          <p className="text-gray-300 text-xs mb-3 truncate">{dialog.fileName}</p>
          <DataSetChoice onPick={id => void run(dialog.appState, dialog.fileName, id, 'picked', false)} onUploaded={id => {
            if (isStale(dialog.token, id)) return
            const previous = pendingUpload.current
            pendingUpload.current = id
            if (previous !== null && previous !== id) void releaseUnusedUpload(previous)
            void run(dialog.appState, dialog.fileName, id, 'picked', true)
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
        <Modal onClose={close} label={`Import "${dialog.fileName}"?`} className="p-4 w-96 text-sm">
          <h2 className="font-semibold text-gray-100 mb-2">Import &quot;{dialog.fileName}&quot;?</h2>
          <p className="text-amber-400 text-xs mb-3" data-testid="import-unknown-ids">
            {dialog.unknownIds.length} recipe(s) or item(s) are not in the game data of {dataSetName(dialog.dataSet)} and cannot be produced: {dialog.unknownIds.slice(0, 5).join(', ')}{dialog.unknownIds.length > 5 ? '…' : ''}.
            {dialog.origin === 'picked' ? ' The plan may have been made for another data set.' : ' The game data may have changed since the plan was exported.'}
          </p>
          <p className="text-gray-300 mb-3">It will be added as a new {dataSetName(dialog.dataSet)} plan.</p>
          <div className="flex justify-end gap-2">
            <button
              onClick={close}
              className="text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1"
            >
              Cancel
            </button>
            <button
              onClick={() => finish(dialog.appState, dialog.fileName, dialog.dataSet, dialog.fresh)}
              className="text-xs bg-blue-600 text-white hover:bg-blue-500 rounded px-3 py-1"
            >
              Import anyway
            </button>
          </div>
        </Modal>
      )}
      {dialog?.kind === 'error' && (
        <Modal onClose={close} label={`Could not import "${dialog.fileName}"`} className="p-4 w-96 text-sm">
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
