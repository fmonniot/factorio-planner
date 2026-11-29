import { useRef, useState } from 'react'
import { customDisplayName } from '../store/sourceId'
import { storeNeededUpload } from '../store/uploadStore'

const BUTTON = 'text-xs bg-gray-800 text-gray-200 hover:text-gray-100 border border-gray-600 hover:border-gray-500 rounded px-3 py-1.5 outline-none focus-visible:ring-1 focus-visible:ring-gray-400'

/** Asks for the game data file a plan was made with, checks it is that very file and stores it. */
export function UploadFilePrompt({ dataSet, onStored }: { dataSet: string; onStored: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setMessage(null)
    const result = await storeNeededUpload(dataSet, file)
    if (result.type === 'refused') { setMessage(result.message); return }
    onStored()
  }

  return (
    <>
      <p className="text-sm text-gray-300 max-w-md">
        This plan needs the game data file &quot;{customDisplayName(dataSet) ?? dataSet}&quot;, which is not stored in this browser.
      </p>
      <button type="button" onClick={() => inputRef.current?.click()} className={BUTTON}>Upload file…</button>
      <input ref={inputRef} type="file" accept=".json" className="hidden" onChange={e => void handleFile(e)} />
      {message && <p role="alert" className="text-xs text-red-400 max-w-md">{message}</p>}
    </>
  )
}
