import { usePlansStore } from '../../store/plansStore'
import { openPlan, duplicatePlan, exportStoredPlan } from '../../store/persistence'
import { dataSetBadge, SERVER_DATASETS } from '../../store/dataSets'
import { normalizeDatasetId } from '../../store/sourceId'
import { usePlanDialogs } from '../PlanDialogs'
import { usePlanImport } from '../usePlanImport'
import { useDataSetInfos } from '../useDataSetInfos'
import { savePlanFile } from '../planFiles'
import { formatLastEdited } from './lastEdited'
import { PencilIcon, CopyIcon, DownloadIcon, TrashIcon } from '../icons'

const BUTTON = 'text-xs bg-gray-800 text-gray-200 hover:text-gray-100 border border-gray-600 hover:border-gray-500 rounded px-3 py-1.5 outline-none focus-visible:ring-1 focus-visible:ring-gray-400'
const ROW_BUTTON = 'w-7 h-7 flex items-center justify-center rounded text-gray-300 hover:text-gray-100 hover:bg-gray-700 focus-visible:bg-gray-700 outline-none'

/** The bundled data set `dataSet` belongs to, if it is one. */
function bundledSet(dataSet: string | null) {
  return dataSet === null ? undefined : SERVER_DATASETS.find(d => d.id === normalizeDatasetId(dataSet))
}

/**
 * The screen while no plan is open: every plan with its game and last edit, and what to do with each (open, rename,
 * duplicate, export, delete), plus New plan and Import plan. Works on stored plans; it never needs game data.
 */
export function PlanLibrary() {
  const plans = usePlansStore(s => s.plans)
  const infos = useDataSetInfos()
  const dialogs = usePlanDialogs()
  const { startImport, dialog: importDialog } = usePlanImport()
  const ids = plans.map(p => p.dataSet)
  const now = new Date()

  return (
    <div data-testid="plan-library" className="flex flex-1 min-h-0 overflow-auto bg-gray-900">
      <div className="w-full max-w-2xl mx-auto px-4 py-6">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-base font-semibold text-gray-100">Plans</h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => dialogs.open({ kind: 'new' })} className={BUTTON}>New plan</button>
            <button type="button" onClick={startImport} className={BUTTON}>Import plan…</button>
          </div>
        </div>
        {plans.length === 0 ? (
          <p data-testid="plan-library-empty" className="text-sm text-gray-300">
            A plan is one factory for one game: its blocks, their goals and recipes, and the research horizon. Start one for Nullius, Seablock or your own game data, or import a plan file you exported before.
          </p>
        ) : (
          <ul aria-label="Plans" className="flex flex-col gap-1">
            {plans.map(p => {
              const bundled = bundledSet(p.dataSet)
              const modVersion = bundled ? infos[bundled.id]?.modSet[bundled.mod] : undefined
              return (
                <li key={p.id} data-testid="plan-row" data-plan-id={p.id} className="flex items-center gap-3 bg-gray-800 border border-gray-700 rounded-md px-3 py-2">
                  <button
                    type="button"
                    aria-label={`Open ${p.name}`}
                    onClick={() => void openPlan(p.id).then(r => { if (r.type === 'error') dialogs.open({ kind: 'error', message: r.message }) })}
                    className="flex-1 min-w-0 text-left text-sm font-medium text-gray-100 hover:text-white truncate outline-none focus-visible:underline"
                  >
                    {p.name}
                  </button>
                  <span className="flex items-baseline gap-1.5 shrink-0 text-[11px] text-gray-400">
                    <span data-testid="plan-row-data-set">{dataSetBadge(p.dataSet, ids)}</span>
                    {modVersion && <span>{modVersion}</span>}
                  </span>
                  <time data-testid="plan-row-edited" dateTime={p.updatedAt} data-tip={p.updatedAt} className="shrink-0 text-[11px] text-gray-400 w-20 text-right">
                    Edited {formatLastEdited(p.updatedAt, now)}
                  </time>
                  <span className="flex shrink-0">
                    <button type="button" data-tip="Rename" aria-label={`Rename ${p.name}`} className={ROW_BUTTON} onClick={() => dialogs.open({ kind: 'rename', planId: p.id })}><PencilIcon /></button>
                    <button type="button" data-tip="Duplicate" aria-label={`Duplicate ${p.name}`} className={ROW_BUTTON} onClick={() => dialogs.run(duplicatePlan(p.id))}><CopyIcon /></button>
                    <button
                      type="button"
                      data-tip="Export"
                      aria-label={`Export ${p.name}`}
                      className={ROW_BUTTON}
                      onClick={() => {
                        const r = exportStoredPlan(p.id, bundled ? infos[bundled.id]?.factorioVersion : undefined)
                        if (r.type === 'ok') void savePlanFile(r.json, r.fileName).then(s => { if (s.type === 'error') dialogs.open({ kind: 'error', message: s.message }) })
                        else dialogs.open({ kind: 'error', message: r.message })
                      }}
                    >
                      <DownloadIcon />
                    </button>
                    <button type="button" data-tip="Delete" aria-label={`Delete ${p.name}`} className={`${ROW_BUTTON} text-red-400`} onClick={() => dialogs.open({ kind: 'delete', planId: p.id })}><TrashIcon /></button>
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        {dialogs.dialogs}
        {importDialog}
      </div>
    </div>
  )
}
