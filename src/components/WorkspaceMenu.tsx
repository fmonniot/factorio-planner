import { useState, type ReactNode } from 'react'
import { TipWrap } from './TipWrap'
import { useGameDataStore, selectGameData } from '../store/gameDataStore'
import { useUiStore } from '../store/uiStore'
import { useBlockStore, selectAppState } from '../store/blockStore'
import { usePlansStore, selectActivePlanEntry } from '../store/plansStore'
import { checkPlanImport, importPlanAsNew, exportFileName, exportPlanJson, makeDataSetStamp, dataSetMismatchMessage } from '../store/persistence'
import type { AppState, PlanDataSetStamp } from '../data/types'
import { dataSetName } from '../store/dataSets'
import { Modal } from './Modal'
import { MenuButton, ITEM_CLASS } from './MenuButton'
import { usePlanSection } from './PlanMenu'
import { DefaultMachinesMenuItem } from './DefaultMachinesMenu'
import { useViewerTriggerName } from '../viewer/viewer'
import { ViewerMenuItem, ViewerStatusDot, ViewerTroubleshootDialog } from './ViewerMenu'
import { LayersIcon, ChevronDownIcon, DownloadIcon, UploadIcon } from './icons'

// ---------------------------------------------------------------------------
// Plan export and import
// ---------------------------------------------------------------------------

function exportPlan() {
  const appState = selectAppState(useBlockStore.getState())
  const status = useGameDataStore.getState().status
  const json = status.type === 'loaded'
    ? exportPlanJson(appState, makeDataSetStamp(status.sourceId, dataSetName(status.sourceId), status.gameData.factorioVersion))
    : JSON.stringify(appState, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = exportFileName(selectActivePlanEntry(usePlansStore.getState())?.name ?? '', new Date())
  a.click()
  // Not revoked at once: WebKit (the desktop app on macOS and Linux) decides on the download asynchronously and reads
  // the blob after `click()` returns, so an immediate revoke can save nothing. A minute is far longer than that takes.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

type ImportDialog =
  | null
  | {
    kind: 'warning'; fileName: string; appState: AppState; unknownIds: string[]; sourceId: string
    /** The file's stamp: none, naming the loaded data set, or naming another one. */
    stamp: { kind: 'none' } | { kind: 'match' } | { kind: 'mismatch'; stamp: PlanDataSetStamp }
    loadedName: string; loadedVersion: string
  }
  | { kind: 'error'; fileName: string; message: string }

/**
 * The import flow: `startImport` opens the file picker, `dialog` is the
 * warning / error modal. The pick is async, so the owner must stay mounted
 * after the menu closes for the dialog to appear.
 */
function usePlanImport(): { startImport: () => void; dialog: ReactNode } {
  const [dialog, setDialog] = useState<ImportDialog>(null)

  async function handleFile(file: File) {
    let json: string
    try {
      json = await file.text()
    } catch {
      setDialog({ kind: 'error', fileName: file.name, message: 'Could not read the file.' })
      return
    }
    const current = useGameDataStore.getState().status
    if (current.type !== 'loaded') {
      setDialog({ kind: 'error', fileName: file.name, message: 'Load game data before importing a plan.' })
      return
    }
    const check = checkPlanImport(json, current.gameData, current.sourceId)
    if (check.type === 'error') {
      setDialog({ kind: 'error', fileName: file.name, message: check.message })
    } else if (check.unknownIds.length === 0 && !check.dataSetMismatch) {
      // Nothing is overwritten and nothing looks off: no need to ask.
      const result = importPlanAsNew(check.appState, check.sourceId, file.name)
      if (result.type === 'error') setDialog({ kind: 'error', fileName: file.name, message: result.message })
    } else {
      setDialog({
        kind: 'warning',
        fileName: file.name,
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

  const close = () => setDialog(null)

  const dialogs = (
    <>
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

// ---------------------------------------------------------------------------
// WorkspaceMenu
// ---------------------------------------------------------------------------

/**
 * Top-bar menu for the workspace: the plans of the active data set, the game
 * data set, plan export and import. Always mounted: the data-set auto-load,
 * the hidden upload input and the plan / import dialogs must outlive the
 * panel, which unmounts when it closes. The trigger is never disabled, since
 * the game data group has to stay reachable.
 */
export function WorkspaceMenu() {
  const status = useGameDataStore(s => s.status)
  const opening = usePlansStore(s => s.opening)
  const { startImport, dialog } = usePlanImport()
  const [troubleshooting, setTroubleshooting] = useState(false)
  const viewerName = useViewerTriggerName()
  const plans = usePlanSection()
  const gameData = useGameDataStore(selectGameData)
  const defaultMachinesSignal = useUiStore(s => s.defaultMachinesRequest?.seq)
  const planEntry = usePlansStore(selectActivePlanEntry)
  const ready = status.type === 'loaded' && opening === null

  const topLine = plans.active?.name ?? 'Choose game data'
  // The line under the plan name: what the plan's game data is doing, or its name once loaded.
  let subLine: { text: string; tone: 'info' | 'error'; tip?: string } | null = null
  let statusSuffix = ''
  if (opening?.type === 'loading') { subLine = { text: 'Loading…', tone: 'info' }; statusSuffix = ', loading' }
  else if (opening?.type === 'error') { subLine = { text: 'Error loading data', tone: 'error', tip: opening.message }; statusSuffix = ', error loading data' }
  else if (opening?.type === 'missing-upload') { subLine = { text: 'File needed', tone: 'error' }; statusSuffix = ', game data file needed' }
  else if (opening?.type === 'unknown-data-set') { subLine = { text: 'Choose its game', tone: 'error' }; statusSuffix = ', choose its game' }
  else if (status.type === 'loading') { subLine = { text: 'Loading…', tone: 'info' }; statusSuffix = ', loading' }
  else if (status.type === 'error') { subLine = { text: 'Error loading data', tone: 'error', tip: status.message }; statusSuffix = ', error loading data' }
  else if (ready && planEntry?.dataSet) subLine = { text: dataSetName(planEntry.dataSet), tone: 'info' }
  const ariaLabel = (plans.active ? `Plan: ${plans.active.name}` : 'Choose game data') + statusSuffix + (viewerName ? `. ${viewerName}` : '')

  return (
    <>
      <MenuButton
        label={
          <>
            <span aria-hidden className="w-6 h-6 rounded bg-gray-700 flex items-center justify-center text-gray-300 shrink-0">
              <LayersIcon />
            </span>
            {/* Below md only the loading and error lines show: when loaded, both other lines are hidden, so the wrapper goes too. */}
            <span className={`flex-col items-start min-w-0 leading-tight text-left ${ready ? 'max-md:hidden md:flex' : 'flex'}`}>
              <span className="max-md:hidden text-xs font-semibold text-gray-100 truncate max-w-full">{topLine}</span>
              {subLine && (
                <span
                  className={`${ready ? 'max-md:hidden ' : ''}text-[11px] ${subLine.tone === 'error' ? 'text-red-400' : 'text-gray-400'} truncate max-w-full`}
                  data-tip={subLine.tip}
                >
                  {subLine.text}
                </span>
              )}
            </span>
            <ViewerStatusDot />
          </>
        }
        ariaLabel={ariaLabel}
        title={plans.active ? `${plans.active.name}. Plans, in-game viewer, export and import` : 'Plans, in-game viewer, export and import'}
        menuLabel="Plan and game data"
        align="right"
        triggerClassName="relative flex items-center max-md:h-9 max-md:gap-2.5 max-md:pl-1.5 max-md:pr-2 max-md:bg-gray-800 max-md:border max-md:border-gray-600 max-md:hover:border-gray-500 max-md:rounded-lg md:h-8 md:w-[132px] md:justify-center md:gap-1.5 md:px-1.5 md:rounded-md md:hover:bg-gray-800 md:focus-visible:bg-gray-800 outline-none focus-visible:ring-1 focus-visible:ring-gray-500"
        caret={<ChevronDownIcon className="w-3.5 h-3.5 text-gray-400" />}
        panelClassName="w-72"
        openSignal={defaultMachinesSignal}
      >
        {close => (
          <>
            {plans.renderItems(close)}
            {plans.active && <div role="separator" className="my-1 border-t border-gray-700" />}
            <ViewerMenuItem onTroubleshoot={() => { setTroubleshooting(true); close(true) }} />
            <div role="separator" className="my-1 border-t border-gray-700" />
            {ready && gameData && (
              <>
                <DefaultMachinesMenuItem gameData={gameData} />
                <div role="separator" className="my-1 border-t border-gray-700" />
              </>
            )}
            <button
              type="button"
              role="menuitem"
              data-tip="Export plan as JSON"
              tabIndex={-1}
              disabled={opening !== null}
              className={`${ITEM_CLASS} disabled:pointer-events-none`}
              onClick={() => { exportPlan(); close(true) }}
            >
              <DownloadIcon />Export plan
            </button>
            <TipWrap tip="Import a plan from a JSON file as a new plan" className="flex flex-col">
              <button
                type="button"
                role="menuitem"
                disabled={!ready}
                tabIndex={-1}
                className={`${ITEM_CLASS} disabled:pointer-events-none`}
                onClick={() => { startImport(); close(true) }}
              >
                <UploadIcon />Import plan…
              </button>
            </TipWrap>
          </>
        )}
      </MenuButton>
      {plans.dialogs}
      {dialog}
      {troubleshooting && <ViewerTroubleshootDialog onClose={() => setTroubleshooting(false)} />}
    </>
  )
}
