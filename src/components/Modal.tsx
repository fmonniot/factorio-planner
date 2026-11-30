import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { useOverlayOpen } from './factory/sidePanel/useDismiss'
import { useDialogFocus } from './useDialogFocus'

interface ModalProps {
  onClose: () => void
  children: ReactNode
  /** Accessible name of the dialog (normally its heading's text). */
  label: string
  /** `alertdialog` for a confirmation that interrupts the user. */
  role?: 'dialog' | 'alertdialog'
  className?: string
  /** Leave the undo and redo shortcuts working while this modal is open (the factory overview edits and undoes plan data). */
  undoable?: boolean
}

export function Modal({ onClose, children, label, role = 'dialog', className = '', undoable = false }: ModalProps) {
  const { panelRef, onKeyDown } = useDialogFocus()
  // An open modal owns Escape: the side panel drawer underneath must not also close on it.
  useOverlayOpen(true, undoable)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // A popup that took the key (its capture listener prevents the default) has handled it: the modal stays.
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function handleBackdropClick(e: React.MouseEvent) {
    if (e.target === e.currentTarget) onClose()
  }

  // Caps apply unless the caller sets its own (utility order in the stylesheet, not class order, would pick the winner).
  // Variant-prefixed overrides (`md:max-w-lg`) count too; only an `overflow-y-*` or bare `overflow-*` (both axes) replaces the vertical scroll.
  const hasMaxW = /(^|\s)(?:[\w-]+:)*max-w-/.test(className)
  const hasOverflowY = /(^|\s)(?:[\w-]+:)*overflow-(?:y-|auto|hidden|visible|scroll|clip)/.test(className)
  const capClasses = [
    hasMaxW ? '' : 'max-w-[calc(100vw-1rem)]',
    'max-h-[calc(100dvh-1rem)]',
    hasOverflowY ? '' : 'overflow-y-auto',
  ].join(' ')

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onMouseDown={handleBackdropClick}
    >
      <div
        ref={panelRef}
        data-testid="modal-panel"
        role={role}
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={`bg-gray-900 border border-gray-700 rounded-lg shadow-2xl outline-none ${capClasses} ${className}`}
      >
        {children}
      </div>
    </div>
  )
}
