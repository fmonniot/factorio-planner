import { useRef, useState } from 'react'
import { usePlansStore, type Opening } from '../../store/plansStore'
import { openPlan, chooseDataSetFor, openLibrary } from '../../store/persistence'
import { dataSetName, dataSetBadge } from '../../store/dataSets'
import { customDisplayName } from '../../store/sourceId'
import { uploadSourceId, saveUpload, describeUploadError, uploadMismatchReason } from '../../store/uploadStore'
import { DataSetChoice } from '../DataSetChoice'

const BUTTON = 'text-xs bg-gray-800 text-gray-200 hover:text-gray-100 border border-gray-600 hover:border-gray-500 rounded px-3 py-1.5 outline-none focus-visible:ring-1 focus-visible:ring-gray-400'

/** The other plans, to get out of a screen whose plan cannot be opened. */
function OtherPlans({ planId }: { planId: string }) {
  const plans = usePlansStore(s => s.plans)
  const others = plans.filter(p => p.id !== planId)
  if (others.length === 0) return null
  const ids = plans.map(p => p.dataSet)
  return (
    <div className="flex flex-col items-center gap-2 w-full max-w-sm">
      <h3 className="text-xs text-gray-400">Other plans</h3>
      {others.map(p => (
        <button key={p.id} type="button" onClick={() => void openPlan(p.id)} className={`${BUTTON} w-full flex items-baseline justify-between gap-3`}>
          <span className="truncate">{p.name}</span>
          <span className="text-[11px] text-gray-400 shrink-0">{dataSetBadge(p.dataSet, ids)}</span>
        </button>
      ))}
    </div>
  )
}

function AllPlansButton() {
  return <button type="button" onClick={() => openLibrary()} className={BUTTON}>All plans</button>
}

function MissingUpload({ planId, dataSet }: { planId: string; dataSet: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setMessage(null)
    try {
      const json = await file.text()
      const fileId = uploadSourceId(json, file.name)
      const reason = uploadMismatchReason(dataSet, fileId)
      if (reason !== null) { setMessage(reason); return }
      await saveUpload(fileId, json, file.name)
    } catch (err) {
      setMessage(describeUploadError(err))
      return
    }
    void openPlan(planId, { reload: true })
  }

  return (
    <>
      <p className="text-sm text-gray-300 max-w-md">
        This plan needs the game data file &quot;{customDisplayName(dataSet) ?? dataSet}&quot;, which is not stored in this browser.
      </p>
      <button type="button" onClick={() => inputRef.current?.click()} className={BUTTON}>Upload file…</button>
      <input ref={inputRef} type="file" accept=".json" className="hidden" onChange={e => void handleFile(e)} />
      {message && <p role="alert" className="text-xs text-red-400 max-w-md">{message}</p>}
      <OtherPlans planId={planId} />
      <AllPlansButton />
    </>
  )
}

/**
 * Stands in for the editor while a plan opens or cannot: its game data loading, failing to load, being an upload this
 * browser no longer has, or the plan having no game at all.
 */
export function OpeningScreen({ opening }: { opening: Opening }) {
  const planName = usePlansStore(s => s.plans.find(p => p.id === opening.planId)?.name)
  return (
    <div data-testid="plan-opening" className="flex flex-1 min-h-0 min-w-0 flex-col items-center justify-center gap-4 px-4 text-center bg-gray-900">
      {opening.type === 'loading' && (
        <div role="status" className="flex flex-col items-center gap-1">
          <p className="text-sm text-gray-300">Loading {dataSetName(opening.dataSet)}…</p>
          {planName && <p className="text-xs text-gray-400">{planName}</p>}
        </div>
      )}
      {opening.type === 'error' && (
        <>
          <p role="alert" className="text-sm text-red-400 max-w-md whitespace-pre-wrap">{opening.message}</p>
          <button type="button" onClick={() => void openPlan(opening.planId)} className={BUTTON}>Retry</button>
          <OtherPlans planId={opening.planId} />
          <AllPlansButton />
        </>
      )}
      {opening.type === 'missing-upload' && <MissingUpload planId={opening.planId} dataSet={opening.dataSet} />}
      {opening.type === 'unknown-data-set' && (
        <>
          <h2 className="text-sm text-gray-300">Which game is this plan for?</h2>
          {planName && <p className="text-xs text-gray-400">{planName}</p>}
          <DataSetChoice
            onPick={id => void chooseDataSetFor(opening.planId, id)}
            onUploaded={id => void chooseDataSetFor(opening.planId, id, { reload: true })}
          />
          <AllPlansButton />
        </>
      )}
    </div>
  )
}
