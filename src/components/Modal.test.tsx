import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Modal } from './Modal'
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
