import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'

const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function tabbablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(el => !el.closest('[inert]') && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true })))
}

/**
 * The trigger of the menu an element sits in (through nested flyouts), or null when it is not in a menu. A modal opened from a menu
 * item closes that menu with it, so the item is gone when the modal closes; the trigger is the control the focus should go back to.
 */
function menuTriggerOf(el: Element): HTMLElement | null {
  let trigger: HTMLElement | null = null
  let current: Element = el
  for (let depth = 0; depth < 8; depth++) {
    const menu = current.closest<HTMLElement>('[role="menu"], [data-flyout-controls]')
    if (!menu?.id) break
    const owner = Array.from(document.querySelectorAll<HTMLElement>('[aria-controls]')).find(c => c.getAttribute('aria-controls') === menu.id)
    if (!owner) break
    trigger = owner
    current = owner
  }
  return trigger
}

/** The element a Tab press at `target` in a popup (portalled out of the dialog) would leave the popup for, or null while it stays inside. */
function popupRootOf(target: Node): HTMLElement | null {
  let node: Node | null = target
  while (node && node.parentNode !== document.body) node = node.parentNode
  return node instanceof HTMLElement ? node : null
}

/**
 * Focus handling of a modal dialog: the focus moves into the panel on open (unless a child, like an autofocused field, took it),
 * goes back on close, and Tab wraps around the dialog instead of reaching the page behind it.
 *
 * - Back goes to the control that was focused when the dialog opened; when that control left the page with the dialog's opener (an
 *   item of a menu that closed), to the menu's trigger. A caller that moved the focus itself on close keeps its choice.
 * - Tab wraps around the panel's own controls. In a popup the dialog portalled out (a picker, a dropdown) the popup keeps its own
 *   Tab behaviour (one that closes itself and puts the focus back sets the key's default as handled); a Tab off either end of one
 *   that does not handle it goes on in the dialog, from the control the popup was opened from.
 *
 * Put `ref` on the panel (it needs `tabIndex={-1}`) and `onKeyDown` on the same element: React delivers a popup's keys to it too.
 */
export function useDialogFocus(): { panelRef: RefObject<HTMLDivElement | null>; onKeyDown: (e: KeyboardEvent) => void } {
  const panelRef = useRef<HTMLDivElement>(null)
  // Read during the first render, before a child's autoFocus has run: the control the user opened the dialog from.
  const [origin] = useState(() => {
    const opener = document.activeElement
    return { opener, trigger: opener ? menuTriggerOf(opener) : null }
  })
  // The last control of the panel itself that had the focus: where a popup's Tab goes on from.
  const lastInside = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
    function track(e: FocusEvent) {
      if (e.target instanceof HTMLElement && panel?.contains(e.target)) lastInside.current = e.target
    }
    document.addEventListener('focusin', track)
    return () => {
      document.removeEventListener('focusin', track)
      // Only when the focus was lost with the panel: a caller that already put it somewhere (back on its button) keeps its choice.
      const lost = !document.activeElement || document.activeElement === document.body
      if (!lost) return
      const { opener, trigger } = origin
      const target = opener instanceof HTMLElement && opener.isConnected ? opener : trigger?.isConnected ? trigger : null
      target?.focus({ preventScroll: true })
    }
  }, [origin])

  function onKeyDown(e: KeyboardEvent) {
    const panel = panelRef.current
    if (e.key !== 'Tab' || e.defaultPrevented || !panel || !(e.target instanceof Node)) return
    if (!panel.contains(e.target)) {
      leavePopup(e, panel, e.target)
      return
    }
    const tabbable = tabbablesIn(panel)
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

  // A Tab off the end of a popup would reach whatever follows it in the page: carry on in the dialog instead.
  function leavePopup(e: KeyboardEvent, panel: HTMLElement, target: Node) {
    const popup = popupRootOf(target)
    if (!popup) return
    const inside = tabbablesIn(popup)
    const leavesForward = !e.shiftKey && e.target === inside[inside.length - 1]
    const leavesBackward = e.shiftKey && (e.target === inside[0] || e.target === popup)
    if (!leavesForward && !leavesBackward) return
    const tabbable = tabbablesIn(panel)
    const from = lastInside.current && tabbable.includes(lastInside.current) ? lastInside.current : null
    const index = from ? tabbable.indexOf(from) : -1
    const next = leavesBackward ? from : tabbable[(index + 1) % tabbable.length]
    const destination = next ?? tabbable[0] ?? panel
    e.preventDefault()
    destination.focus()
  }

  return { panelRef, onKeyDown }
}
