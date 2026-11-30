import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'
import { DataSetChoice } from './DataSetChoice'
import { createPlanFor, type OpenPlanResult } from '../store/persistence'

/** Asks which game a new plan is for, then creates and opens it. */
export function NewPlanDialog({ onClose }: { onClose: () => void }) {
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Cancel (or Escape) while the data loads closes the dialog; the late result must not close, or write into, what is open by then.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  function run(result: Promise<OpenPlanResult>) {
    setBusy(true)
    void result.then(r => {
      if (!mounted.current) return
      // Opened, failed (the opening screen shows why) and superseded all leave the dialog's job done.
      if (r.type === 'error') { setMessage(r.message); setBusy(false) } else onClose()
    })
  }

  return (
    <Modal onClose={onClose} label="New plan" className="p-4 w-96 text-sm">
      <h2 className="font-semibold text-gray-100 mb-1">New plan</h2>
      <p className="text-gray-300 text-xs mb-3">Which game is the plan for?</p>
      <DataSetChoice disabled={busy} onPick={id => run(createPlanFor(id))} onUploaded={id => run(createPlanFor(id, { reload: true }))} />
      {message && <p role="alert" className="text-xs text-red-400 mt-2">{message}</p>}
      <div className="flex justify-end mt-3">
        <button type="button" onClick={onClose} className="text-xs bg-gray-800 text-gray-300 hover:text-gray-100 border border-gray-600 rounded px-3 py-1">Cancel</button>
      </div>
    </Modal>
  )
}
