import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from './Modal'
import { MenuButton, SubmenuItem, ITEM_CLASS } from './MenuButton'
import { isUndoBlockedByOverlay } from './factory/sidePanel/useDismiss'

const panelClass = (className?: string) => {
  render(<Modal label="Test" onClose={() => {}} className={className}>x</Modal>)
  return screen.getByTestId('modal-panel').className
}

describe('Modal caps', () => {
  it('caps width and height and scrolls vertically by default', () => {
    const c = panelClass('p-4 w-80')
    expect(c).toContain('max-w-[calc(100vw-1rem)]')
    expect(c).toContain('max-h-[calc(100dvh-1rem)]')
    expect(c).toContain('overflow-y-auto')
  })

  it('leaves the width cap to a caller max-w, also behind a variant prefix', () => {
    expect(panelClass('md:max-w-lg')).not.toContain('max-w-[calc')
  })

  it('keeps the vertical scroll when the caller only sets overflow-x', () => {
    expect(panelClass('overflow-x-hidden')).toContain('overflow-y-auto')
  })

  it('leaves the scroll to a caller that sets overflow on both axes or on y', () => {
    expect(panelClass('overflow-hidden')).not.toContain('overflow-y-auto')
  })
})

describe('Modal Escape', () => {
  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(<Modal label="Test" onClose={onClose}>x</Modal>)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stays open when a popup already took the key (its listener prevented the default)', () => {
    const onClose = vi.fn()
    render(<Modal label="Test" onClose={onClose}>x</Modal>)
    const take = (e: KeyboardEvent) => e.preventDefault()
    window.addEventListener('keydown', take, true)
    fireEvent.keyDown(window, { key: 'Escape' })
    window.removeEventListener('keydown', take, true)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Modal undoable', () => {
  it('blocks the undo shortcuts by default', () => {
    render(<Modal label="Test" onClose={() => {}}>x</Modal>)
    expect(isUndoBlockedByOverlay()).toBe(true)
  })

  it('leaves them working when undoable', () => {
    render(<Modal label="Test" onClose={() => {}} undoable>x</Modal>)
    expect(isUndoBlockedByOverlay()).toBe(false)
  })
})

describe('Modal dialog semantics', () => {
  it('is a named modal dialog, an alertdialog on request', () => {
    const { unmount } = render(<Modal label="Rename block" onClose={() => {}}>x</Modal>)
    const dialog = screen.getByRole('dialog', { name: 'Rename block' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    unmount()
    render(<Modal label="Remove it?" role="alertdialog" onClose={() => {}}>x</Modal>)
    expect(screen.getByRole('alertdialog', { name: 'Remove it?' })).toBeInTheDocument()
  })

  it('moves the focus into the dialog and gives it back on close', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const { unmount } = render(<Modal label="L" onClose={() => {}}><button>a</button></Modal>)
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('gives the focus back to the opener even when a field took it on open', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const { unmount } = render(<Modal label="L" onClose={() => {}}><input aria-label="f" autoFocus /></Modal>)
    unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('leaves the focus on a field that took it itself', () => {
    render(<Modal label="L" onClose={() => {}}><input aria-label="f" autoFocus /></Modal>)
    expect(document.activeElement).toBe(screen.getByLabelText('f'))
  })

  it('wraps Tab and Shift+Tab around its own controls', () => {
    render(<Modal label="L" onClose={() => {}}><button>first</button><button>last</button></Modal>)
    const [first, last] = [screen.getByText('first'), screen.getByText('last')]
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })
})

function MenuOpensModal({ nested = false }: { nested?: boolean }) {
  const [open, setOpen] = useState(false)
  const item = (close: (returnFocus: boolean) => void) => (
    <button type="button" role="menuitem" tabIndex={-1} className={ITEM_CLASS} onClick={() => { close(false); setOpen(true) }}>Open it</button>
  )
  return (
    <>
      <MenuButton label="Menu" menuLabel="Main" align="left">
        {close => nested
          ? <SubmenuItem label="More" menuLabel="More options">{item(close)}</SubmenuItem>
          : item(close)}
      </MenuButton>
      {open && <Modal label="Opened" onClose={() => setOpen(false)}><button>inside</button></Modal>}
    </>
  )
}

describe('Modal focus return from a menu', () => {
  it('lands on the menu trigger when the modal was opened from one of its items', async () => {
    const user = userEvent.setup()
    render(<MenuOpensModal />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Open it' }))
    expect(screen.getByRole('dialog', { name: 'Opened' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Menu' }))
  })

  it('lands on the top-level trigger when the item sat in a flyout', async () => {
    const user = userEvent.setup()
    render(<MenuOpensModal nested />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Open it' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Menu' }))
  })
})

describe('Modal Tab with a popup portalled out', () => {
  function WithPopup() {
    return (
      <Modal label="L" onClose={() => {}}>
        <button>before</button>
        <button>opener</button>
        <button>after</button>
        {createPortal(<div data-testid="popup"><button>p1</button><button>p2</button></div>, document.body)}
      </Modal>
    )
  }

  it('keeps Tab inside the popup while it has controls left', () => {
    render(<WithPopup />)
    const p1 = screen.getByText('p1')
    p1.focus()
    expect(fireEvent.keyDown(p1, { key: 'Tab' })).toBe(true)
  })

  it('goes on in the dialog after the popup\'s last control, from the control that opened it', () => {
    render(<WithPopup />)
    screen.getByText('opener').focus()
    const p2 = screen.getByText('p2')
    p2.focus()
    fireEvent.keyDown(p2, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByText('after'))
  })

  it('goes back to the opening control on Shift+Tab off the popup\'s first control', () => {
    render(<WithPopup />)
    screen.getByText('opener').focus()
    const p1 = screen.getByText('p1')
    p1.focus()
    fireEvent.keyDown(p1, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(screen.getByText('opener'))
  })

  it('leaves a Tab the popup handled itself alone', () => {
    render(<WithPopup />)
    const p2 = screen.getByText('p2')
    p2.focus()
    p2.addEventListener('keydown', e => e.preventDefault())
    fireEvent.keyDown(p2, { key: 'Tab' })
    expect(document.activeElement).toBe(p2)
  })
})
