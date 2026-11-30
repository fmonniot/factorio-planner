import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useOverlayOpen } from './factory/sidePanel/useDismiss'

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

const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal({ onClose, children, label, role = 'dialog', className = '', undoable = false }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  // Read during the first render, before a child's autoFocus has run: the control the user opened the modal from.
  const [opener] = useState(() => document.activeElement)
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

  // Focus moves into the modal on open (unless a child already took it, like an autofocused field) and goes back to where it was on close when nothing else took it.
  useEffect(() => {
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
    return () => {
      // Only when the focus was lost with the panel: a caller that already put it somewhere (back on its button) keeps its choice.
      const lost = !document.activeElement || document.activeElement === document.body
      if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opener])

  // Tab wraps around the modal's own controls instead of reaching the page behind it.
  function handleKeyDown(e: React.KeyboardEvent) {
    const panel = panelRef.current
    if (e.key !== 'Tab' || e.defaultPrevented || !panel || !(e.target instanceof Node) || !panel.contains(e.target)) return
    const tabbable = Array.from(panel.querySelectorAll<HTMLElement>(TABBABLE)).filter(el => !el.closest('[inert]') && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true })))
    const first = tabbable[0]
    const last = tabbable[tabbable.length - 1]
    if (!first || !last) {
      e.preventDefault()
      panel.focus()
    } else if (e.shiftKey && (e.target === first || e.target === panel)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && e.target === last) {
      e.preventDefault()
      first.focus()
    }
  }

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
        onKeyDown={handleKeyDown}
        className={`bg-gray-900 border border-gray-700 rounded-lg shadow-2xl outline-none ${capClasses} ${className}`}
      >
        {children}
      </div>
    </div>
  )
}
