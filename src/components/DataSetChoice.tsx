import { useEffect, useRef, useState } from 'react'
import { SERVER_DATASETS, dataSetBadge } from '../store/dataSets'
import { summarizeDataSet, dataSetInfoText } from '../store/dataSetInfo'
import { listUploadIds, storeUploadedFile, describeUploadError, UploadsBlockedError } from '../store/uploadStore'
import { useDataSetInfos } from './useDataSetInfos'

const CHOICE_CLASS = 'flex flex-col items-start gap-0.5 px-4 py-3 text-left bg-gray-800 border border-gray-600 rounded-lg hover:border-gray-500 hover:bg-gray-700 outline-none focus-visible:ring-1 focus-visible:ring-gray-400 disabled:opacity-50 disabled:pointer-events-none'

/**
 * The game to make a plan for: the bundled data sets with their versions, the uploads stored in this browser, and
 * Upload game data…. `onPick` gets a data set that is already known (bundled or stored); `onUploaded` gets the id of a
 * file that was just stored (it may replace one with the same id, so the caller loads it again).
 */
export function DataSetChoice({ onPick, onUploaded, disabled = false }: {
  onPick: (dataSet: string) => void
  onUploaded: (dataSet: string) => void
  disabled?: boolean
}) {
  const infos = useDataSetInfos()
  const [uploadIds, setUploadIds] = useState<string[]>([])
  const [listError, setListError] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    listUploadIds().then(ids => { if (!cancelled) setUploadIds(ids) }).catch((err) => {
      if (!cancelled && err instanceof UploadsBlockedError) setListError(err.message)
    })
    return () => { cancelled = true }
  }, [])

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setUploadError(null)
    let id: string
    try {
      id = await storeUploadedFile(file)
    } catch (err) {
      setUploadError(describeUploadError(err))
      return
    }
    onUploaded(id)
  }

  return (
    <div className="flex flex-col gap-2 w-full max-w-sm">
      <div role="group" aria-label="Game data sets" className="flex flex-col gap-2">
        {SERVER_DATASETS.map(d => {
          const info = infos[d.id]
          const summary = info && summarizeDataSet(info)
          const modVersion = info?.modSet[d.mod]
          const versionId = `data-set-version-${d.id}`
          const infoId = `data-set-info-${d.id}`
          return (
            <button
              key={d.id}
              type="button"
              disabled={disabled}
              aria-label={d.label}
              aria-describedby={summary ? `${modVersion ? `${versionId} ` : ''}${infoId}` : undefined}
              onClick={() => onPick(d.id)}
              className={CHOICE_CLASS}
            >
              <span className="flex items-baseline gap-2">
                <span className="text-sm font-medium text-gray-100">{d.label}</span>
                {modVersion && <span id={versionId} className="text-xs text-gray-400">{modVersion}</span>}
              </span>
              {/* Keeps its line before the versions arrive, so the list does not jump. */}
              <span id={infoId} className="min-h-4 text-[11px] text-gray-400">{summary && dataSetInfoText(summary)}</span>
            </button>
          )
        })}
        {uploadIds.map(id => {
          const label = dataSetBadge(id, uploadIds)
          return (
            <button key={id} type="button" disabled={disabled} aria-label={label} onClick={() => onPick(id)} className={CHOICE_CLASS}>
              <span className="text-sm font-medium text-gray-100 truncate max-w-full">{label}</span>
              <span className="text-[11px] text-gray-400">Uploaded file</span>
            </button>
          )
        })}
      </div>
      {listError && <p className="text-xs text-red-400">{listError}</p>}
      <button type="button" disabled={disabled} onClick={() => fileInputRef.current?.click()} className={CHOICE_CLASS}>
        <span className="text-sm text-gray-100">Upload game data…</span>
      </button>
      <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={e => void handleFile(e)} />
      {uploadError && <p role="alert" className="text-xs text-red-400 whitespace-pre-wrap">{uploadError}</p>}
    </div>
  )
}
