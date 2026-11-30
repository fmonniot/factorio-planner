import { useState } from 'react'
import { TipWrap } from './TipWrap'
import { useGameDataStore, useGameData } from '../store/gameDataStore'
import { useUiStore } from '../store/uiStore'
import { useBlockStore, selectAppState } from '../store/blockStore'
import { usePlansStore, selectActivePlanEntry } from '../store/plansStore'
import { exportFileName, exportPlanJson, makeDataSetStamp } from '../store/persistence'
import { dataSetName } from '../store/dataSets'
import { savePlanFile, type SaveResult } from './planFiles'
import { usePlanImport } from './usePlanImport'
import { useAppView } from './factory/useAppView'
import { MenuButton, ITEM_CLASS } from './MenuButton'
import { usePlanSection } from './PlanMenu'
import { DefaultMachinesMenuItem } from './DefaultMachinesMenu'
import { useViewerTriggerName } from '../viewer/viewer'
import { desktopHost } from '../viewer/desktop'
import { ViewerMenuItem, ViewerStatusDot, ViewerTroubleshootDialog } from './ViewerMenu'
import { UpdateDialog, UpdatesMenuItem, UpdatesStatusDot } from './UpdatesMenu'
import { startUpdateCheck, useUpdatesTriggerName } from '../desktop/updates'
import { LayersIcon, ChevronDownIcon, DownloadIcon, UploadIcon } from './icons'

// ---------------------------------------------------------------------------
// Plan export
// ---------------------------------------------------------------------------

async function exportPlan(): Promise<SaveResult> {
  try {
    const appState = selectAppState(useBlockStore.getState())
    const status = useGameDataStore.getState().status
    if (status.type !== 'loaded') return { type: 'ok' } // The item is disabled outside the editor.
    const json = exportPlanJson(appState, makeDataSetStamp(status.sourceId, dataSetName(status.sourceId), status.gameData.factorioVersion))
    return await savePlanFile(json, exportFileName(selectActivePlanEntry(usePlansStore.getState())?.name ?? '', new Date()))
  } catch (e) {
    return { type: 'error', message: e instanceof Error ? e.message : 'The plan could not be exported.' }
  }
}

/** The editor-only part of the menu: it needs game data, and the editor view guarantees it. */
function EditorMenuItems() {
  const gameData = useGameData()
  return (
    <>
      <DefaultMachinesMenuItem gameData={gameData} />
      <div role="separator" className="my-1 border-t border-gray-700" />
    </>
  )
}

// ---------------------------------------------------------------------------
// WorkspaceMenu
// ---------------------------------------------------------------------------

/**
 * Top-bar menu for the workspace: the plans, the in-game viewer, plan export and import (the editor's
 * default machines too). In the plan library it reads "All plans". Always mounted: the data-set auto-load,
 * the hidden upload input and the plan / import dialogs must outlive the
 * panel, which unmounts when it closes. The trigger is never disabled, since
 * the game data group has to stay reachable.
 */
export function WorkspaceMenu() {
  const opening = usePlansStore(s => s.opening)
  const view = useAppView()
  const { startImport, dialog } = usePlanImport()
  const [troubleshooting, setTroubleshooting] = useState(false)
  const [updatesOpen, setUpdatesOpen] = useState(false)
  const viewerName = useViewerTriggerName()
  const updateName = useUpdatesTriggerName()
  const plans = usePlanSection()
  const defaultMachinesSignal = useUiStore(s => s.defaultMachinesRequest?.seq)
  const planEntry = usePlansStore(selectActivePlanEntry)
  const inEditor = view.type === 'editor'

  const topLine = plans.active?.name ?? 'All plans'
  // The line under the plan name: what the plan's game data is doing, or its name once loaded.
  let subLine: { text: string; tone: 'info' | 'error'; tip?: string } | null = null
  let statusSuffix = ''
  if (opening?.type === 'loading') { subLine = { text: 'Loading…', tone: 'info' }; statusSuffix = ', loading' }
  else if (opening?.type === 'error') { subLine = { text: 'Error loading data', tone: 'error', tip: opening.message }; statusSuffix = ', error loading data' }
  else if (opening?.type === 'missing-upload') { subLine = { text: 'File needed', tone: 'error' }; statusSuffix = ', game data file needed' }
  else if (opening?.type === 'unknown-data-set') { subLine = { text: 'Choose its game', tone: 'error' }; statusSuffix = ', choose its game' }
  else if (inEditor && planEntry?.dataSet) subLine = { text: dataSetName(planEntry.dataSet), tone: 'info' }
  const ariaLabel = (plans.active ? `Plan: ${plans.active.name}` : 'All plans') + statusSuffix + (viewerName ? `. ${viewerName}` : '') + (updateName ? `. ${updateName}` : '')

  return (
    <>
      <MenuButton
        label={
          <>
            <span aria-hidden className="w-6 h-6 rounded bg-gray-700 flex items-center justify-center text-gray-300 shrink-0">
              <LayersIcon />
            </span>
            {/* Below md only the opening lines show: otherwise both other lines are hidden, so the wrapper goes too. */}
            <span className={`flex-col items-start min-w-0 leading-tight text-left ${view.type !== 'opening' ? 'max-md:hidden md:flex' : 'flex'}`}>
              <span className="max-md:hidden text-xs font-semibold text-gray-100 truncate max-w-full">{topLine}</span>
              {subLine && (
                <span
                  className={`${view.type !== 'opening' ? 'max-md:hidden ' : ''}text-[11px] ${subLine.tone === 'error' ? 'text-red-400' : 'text-gray-400'} truncate max-w-full`}
                  data-tip={subLine.tip}
                >
                  {subLine.text}
                </span>
              )}
            </span>
            <ViewerStatusDot />
            <UpdatesStatusDot />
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
            {plans.hasPlans && <div role="separator" className="my-1 border-t border-gray-700" />}
            <ViewerMenuItem onTroubleshoot={() => { setTroubleshooting(true); close(true) }} />
            {desktopHost && <UpdatesMenuItem onOpen={() => { startUpdateCheck(); setUpdatesOpen(true); close(true) }} />}
            <div role="separator" className="my-1 border-t border-gray-700" />
            {inEditor && <EditorMenuItems />}
            <button
              type="button"
              role="menuitem"
              data-tip="Export plan as JSON"
              tabIndex={-1}
              disabled={!inEditor}
              className={`${ITEM_CLASS} disabled:pointer-events-none`}
              onClick={() => { void exportPlan().then(r => { if (r.type === 'error') plans.showError(r.message) }); close(true) }}
            >
              <DownloadIcon />Export plan
            </button>
            <TipWrap tip="Import a plan from a JSON file as a new plan" className="flex flex-col">
              <button
                type="button"
                role="menuitem"
                disabled={opening !== null}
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
      {updatesOpen && <UpdateDialog onClose={() => setUpdatesOpen(false)} />}
      {troubleshooting && <ViewerTroubleshootDialog onClose={() => setTroubleshooting(false)} />}
    </>
  )
}
