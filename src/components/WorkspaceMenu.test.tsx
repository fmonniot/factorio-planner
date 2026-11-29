import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceMenu } from './WorkspaceMenu'
import { useGameDataStore } from '../store/gameDataStore'
import { usePlansStore } from '../store/plansStore'
import { useBlockStore, makeEmptyBlock } from '../store/blockStore'
import { useUiStore } from '../store/uiStore'
import { activateDataSet } from '../store/persistence'
import type { GameData } from '../data/types'
import { makeMenuGameData } from '../test/menuGameData'
import { clearDataSetInfoCache } from './useDataSetInfos'

const KEY = 'factorio-planner:game-data-source'

const importGameDataUrl = vi.fn()

// Minimal IndexedDB stand-in: the mount effect reads the stored upload, and
// there is never one here. Writes complete immediately.
function fakeIndexedDb(opts: { stored?: unknown; getGate?: Promise<void>; failWrites?: boolean } = {}) {
  const request = (result: unknown, gate?: Promise<void>) => {
    const req: { result: unknown; onsuccess?: () => void } = { result }
    void (gate ?? Promise.resolve()).then(() => req.onsuccess?.())
    return req
  }
  const tx = () => {
    const t: { oncomplete?: () => void; onerror?: () => void; error?: unknown; objectStore: () => unknown } = {
      objectStore: () => ({ get: () => request(opts.stored, opts.getGate), put: () => {}, delete: () => {} }),
    }
    queueMicrotask(() => (opts.failWrites ? (t.error = new Error('blocked'), t.onerror?.()) : t.oncomplete?.()))
    return t
  }
  return { open: () => request({ transaction: tx, createObjectStore: () => {} }) }
}

// What the info.json of each bundled data set says; any other URL is a 404.
const INFOS: Record<string, unknown> = {
  nullius: { factorioVersion: '2.0.76', modSet: { base: '2.0.76', nullius: '2.0.4', flib: '0.14.2' }, recipeCount: 2033 },
  'kompetenz-seablock': { factorioVersion: '2.0.77', modSet: { base: '2.0.77', SeaBlock: '0.6.0' }, recipeCount: 1 },
}
const serveInfos = (infos: Record<string, unknown> = INFOS) => vi.stubGlobal('fetch', vi.fn((url: string) => {
  const id = Object.keys(infos).find(k => url.includes(`/${k}/`))
  return Promise.resolve(id ? Response.json(infos[id]) : new Response('', { status: 404 }))
}))

beforeEach(() => {
  clearDataSetInfoCache()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 404 }))))
  vi.stubGlobal('indexedDB', fakeIndexedDb())
  localStorage.clear()
  useBlockStore.setState({ defaultMachineOverrides: {} })
  useUiStore.setState({ rateUnit: 'min', defaultMachinesRequest: null })
  importGameDataUrl.mockReset().mockResolvedValue(undefined)
  useGameDataStore.setState({
    status: { type: 'empty' },
    importGameDataUrl,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const trigger = () => screen.getByRole('button', { name: /^(Plan: |Choose game data)/ })
const openMenu = () => userEvent.click(trigger())
/** Keyboard open: focus moves into the panel (a mouse open leaves it on the trigger). */
const openMenuWithKeyboard = async (key = '{Enter}') => {
  trigger().focus()
  await userEvent.keyboard(key)
}
const loaded = () => useGameDataStore.setState({
  status: { type: 'loaded', gameData: makeMenuGameData(), sourceId: 'nullius' },
})
const itemNames = () =>
  Array.from(screen.getByRole('menu', { name: 'Plan and game data' }).querySelectorAll('[role^="menuitem"]'))
    .filter(el => el.closest('[role="menu"]') === screen.getByRole('menu', { name: 'Plan and game data' }))
    .map(el => el.getAttribute('aria-label') ?? el.textContent?.replace('✓', '').trim())

describe('WorkspaceMenu persisted id', () => {
  it('normalises and rewrites a legacy kompetenz-seablock/ value', async () => {
    localStorage.setItem(KEY, 'kompetenz-seablock/')
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' }), 'Seablock is the checked data set').toHaveAttribute('aria-checked', 'true')
    expect(localStorage.getItem(KEY)).toBe('kompetenz-seablock')
  })

  it('still uses the normalised id when the rewrite throws', async () => {
    localStorage.setItem(KEY, 'kompetenz-seablock/')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    expect(() => render(<WorkspaceMenu />)).not.toThrow()
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' }), 'Seablock is the checked data set').toHaveAttribute('aria-checked', 'true')
  })
})

describe('WorkspaceMenu import plan item', () => {
  it('is disabled until game data is loaded', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toBeDisabled()
  })

  it('is enabled once game data is loaded', async () => {
    loaded()
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toBeEnabled()
  })
})

describe('WorkspaceMenu', () => {
  it('exposes a menu button that toggles the panel', async () => {
    render(<WorkspaceMenu />)
    expect(trigger()).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('menu')).toBeNull()
    await openMenu()
    expect(trigger()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menu', { name: 'Plan and game data' })).toBeInTheDocument()
  })

  it('lists the items in order', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(itemNames()).toEqual(['Nullius', 'Seablock', 'Upload file…', 'In-game viewerOff', 'Export plan', 'Import plan…'])
  })

  it('adds the default machines entry once game data is loaded', async () => {
    loaded()
    render(<WorkspaceMenu />)
    await openMenu()
    expect(itemNames()).toEqual(['Nullius', 'Seablock', 'Upload file…', 'In-game viewerOff', 'Default machines', 'Export plan', 'Import plan…'])
  })

  it('focuses Nullius on first visit with nothing checked', async () => {
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    expect(document.querySelectorAll('[role="menuitemradio"][aria-checked="true"]')).toHaveLength(0)
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveFocus()
  })

  it('focuses the checked data set when one is persisted', async () => {
    localStorage.setItem(KEY, 'kompetenz-seablock')
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' })).toHaveFocus()
  })

  it('leaves focus on the trigger after a mouse open', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(trigger()).toHaveFocus()
  })

  it('focuses the last enabled item when opened with ArrowUp', async () => {
    loaded()
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toHaveFocus()
  })

  it('focuses the checked data set on a keyboard open when loaded', async () => {
    localStorage.setItem(KEY, 'nullius')
    loaded()
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveFocus()
  })

  it('ignores arrow keys while focus is outside the menu', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    const outside = document.body.appendChild(document.createElement('button'))
    outside.focus()
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    outside.dispatchEvent(event)
    expect(event.defaultPrevented, 'the page keeps its arrow keys').toBe(false)
    expect(outside).toHaveFocus()
    outside.remove()
  })

  it('still closes on Escape when focus is outside the menu', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    const outside = document.body.appendChild(document.createElement('button'))
    outside.focus()
    outside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(await screen.findByRole('button', { name: /^(Plan: |Choose game data)/ })).toHaveFocus()
    expect(screen.queryByRole('menu')).toBeNull()
    outside.remove()
  })

  it('closes on Escape, returns focus and prevents the default', async () => {
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(event)
    expect(event.defaultPrevented, 'Escape must not reach the panes').toBe(true)
    expect(await screen.findByRole('button', { name: /^(Plan: |Choose game data)/ })).toHaveFocus()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes on an outside pointerdown', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('wraps ArrowDown past the disabled Import plan… item', async () => {
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    screen.getByRole('menuitem', { name: 'Export plan' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveFocus()
  })

  it('loads the picked bundled data set and closes', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Seablock' }))
    expect(importGameDataUrl).toHaveBeenCalledWith(
      expect.stringContaining('kompetenz-seablock/game-data.json'),
      'kompetenz-seablock',
    )
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does not reload when the checked data set is picked again', async () => {
    localStorage.setItem(KEY, 'nullius')
    render(<WorkspaceMenu />)
    expect(importGameDataUrl).toHaveBeenCalledTimes(1)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Nullius' }))
    expect(importGameDataUrl).toHaveBeenCalledTimes(1)
  })

  it('does not let a pending stored-upload read override an early pick', async () => {
    let release!: () => void
    const getGate = new Promise<void>(r => { release = r })
    const importGameData = vi.fn()
    vi.stubGlobal('indexedDB', fakeIndexedDb({ stored: { json: '{}', filename: 'mine.json' }, getGate }))
    useGameDataStore.setState({ importGameData })
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Nullius' }))
    release()
    await new Promise(r => setTimeout(r, 0))
    expect(importGameData, 'the stored upload is abandoned').not.toHaveBeenCalled()
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByLabelText('mine.json')).toBeNull()
  })

  it('reports a failed switch and keeps the previous choice checked', async () => {
    localStorage.setItem(KEY, 'nullius')
    vi.stubGlobal('indexedDB', fakeIndexedDb({ failWrites: true }))
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Seablock' }))
    expect(await screen.findByText('Error loading data')).toHaveAttribute('data-tip', expect.stringContaining('blocked'))
    expect(importGameDataUrl).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(KEY)).toBe('nullius')
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' })).toHaveAttribute('aria-checked', 'false')
  })

  it('reports a failed upload save instead of rejecting', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDb({ failWrites: true }))
    const importGameDataFile = vi.fn()
    useGameDataStore.setState({ importGameDataFile })
    render(<WorkspaceMenu />)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    await userEvent.upload(input, new File(['{}'], 'mine.json', { type: 'application/json' }))
    expect(await screen.findByText('Error loading data')).toBeInTheDocument()
    expect(importGameDataFile).not.toHaveBeenCalled()
    await openMenu()
    expect(screen.queryByLabelText('mine.json')).toBeNull()
  })

  it('opens the hidden file input from Upload file…', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Upload file…' }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(click.mock.contexts[0]).toBe(document.querySelector('input[type="file"]'))
  })

  it('keeps the hidden file input mounted while the menu is closed', () => {
    render(<WorkspaceMenu />)
    expect(document.querySelector('input[type="file"]')).toBeInTheDocument()
  })

  it('is enabled before game data loads and invites a data set pick', () => {
    render(<WorkspaceMenu />)
    expect(trigger()).toBeEnabled()
    expect(trigger()).toHaveAccessibleName('Choose game data')
  })

  it('shows Loading… on the trigger', () => {
    useGameDataStore.setState({ status: { type: 'loading' } })
    render(<WorkspaceMenu />)
    expect(trigger()).toHaveTextContent('Loading…')
    expect(trigger()).toHaveAccessibleName('Choose game data, loading')
    expect(trigger()).toBeEnabled()
  })

  it('shows the error label on the trigger', () => {
    useGameDataStore.setState({ status: { type: 'error', message: 'boom' } })
    render(<WorkspaceMenu />)
    expect(trigger()).toHaveTextContent('Error loading data')
    expect(trigger()).toHaveAccessibleName('Choose game data, error loading data')
    expect(screen.getByText('Error loading data')).toHaveAttribute('data-tip', 'boom')
  })

  it('shows the data set label under the plan name once loaded', () => {
    localStorage.setItem(KEY, 'kompetenz-seablock')
    loaded()
    activateDataSet('kompetenz-seablock')
    render(<WorkspaceMenu />)
    expect(trigger()).toHaveAccessibleName('Plan: Plan 1')
    expect(trigger()).toHaveTextContent('Seablock')
  })
})

describe('WorkspaceMenu game data info', () => {
  it('describes the checked data set with version, mod and recipe counts', async () => {
    localStorage.setItem(KEY, 'nullius')
    loaded()
    render(<WorkspaceMenu />)
    await openMenu()
    const radio = screen.getByRole('menuitemradio', { name: 'Nullius' })
    expect(radio).toHaveAccessibleDescription('Factorio 2.0.0 · 1 mod · 1 recipe')
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' })).not.toHaveAccessibleDescription()
  })

  it('shows the versions of every bundled data set, loaded or not', async () => {
    serveInfos()
    localStorage.setItem(KEY, 'nullius')
    loaded()
    render(<WorkspaceMenu />)
    await openMenu()
    // Seablock is not the loaded one: its line comes from its info.json.
    expect(await screen.findByText('Factorio 2.0.77 · 1 mod · 1 recipe')).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' })).toHaveAccessibleDescription('0.6.0 Factorio 2.0.77 · 1 mod · 1 recipe')
    // The loaded one keeps what the loaded data says, and gains its version.
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveAccessibleDescription('2.0.4 Factorio 2.0.0 · 1 mod · 1 recipe')
  })

  it('shows the versions while nothing is loaded, so a choice can be made on them', async () => {
    serveInfos()
    render(<WorkspaceMenu />)
    await openMenu()
    expect(await screen.findByText('Factorio 2.0.76 · 2 mods · 2033 recipes')).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveAccessibleDescription('2.0.4 Factorio 2.0.76 · 2 mods · 2033 recipes')
  })

  it('keeps the loaded data set\'s version when its info.json cannot be read', async () => {
    localStorage.setItem(KEY, 'nullius')
    useGameDataStore.setState({ status: { type: 'loaded', gameData: { ...makeMenuGameData(), modSet: { base: '2.0.0', nullius: '2.0.4' } }, sourceId: 'nullius' } })
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).toHaveAccessibleDescription('2.0.4 Factorio 2.0.0 · 1 mod · 1 recipe')
  })

  it('reads the versions only once the menu is opened', async () => {
    serveInfos()
    render(<WorkspaceMenu />)
    expect(fetch).not.toHaveBeenCalled()
    await openMenu()
    await screen.findByText('Factorio 2.0.76 · 2 mods · 2033 recipes')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('lists a data set without versions when its info cannot be read', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' })).toBeEnabled()
    expect(screen.getByRole('menuitemradio', { name: 'Seablock' })).not.toHaveAccessibleDescription()
  })

  it('shows no description while nothing is loaded', async () => {
    localStorage.setItem(KEY, 'nullius')
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitemradio', { name: 'Nullius' })).not.toHaveAccessibleDescription()
  })
})

describe('WorkspaceMenu default machines', () => {
  const openFlyout = async () => {
    loaded()
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Default machines' }))
    return screen.getByRole('menu', { name: 'Default machines' })
  }
  const defaultRowBlock = () => {
    const block = makeEmptyBlock('Factory')
    block.rootPlan.nodes = [{ kind: 'game-recipe', id: 'n1', recipeId: 'r1', modules: [], byproductPolicy: {} }]
    useBlockStore.setState({ blocks: [block], activeBlockId: block.id })
  }

  it('lists the categories with several machines, not those with one', async () => {
    const flyout = await openFlyout()
    expect(within(flyout).getByRole('group', { name: 'Crafting' })).toBeInTheDocument()
    expect(within(flyout).queryByRole('group', { name: 'Smelting' })).not.toBeInTheDocument()
  })

  it('checks the effective default and sets an override on click, keeping the menu open', async () => {
    const flyout = await openFlyout()
    const group = within(flyout).getByRole('group', { name: 'Crafting' })
    expect(within(group).getByRole('menuitemradio', { name: 'Assembler 1' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Assembler 2' }))
    expect(useBlockStore.getState().defaultMachineOverrides).toEqual({ crafting: 'asm2' })
    expect(within(group).getByRole('menuitemradio', { name: 'Assembler 2' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menu', { name: 'Default machines' })).toBeInTheDocument()
  })

  it('disables Reset all without overrides and clears them otherwise', async () => {
    const flyout = await openFlyout()
    expect(within(flyout).getByRole('menuitem', { name: 'Reset all' })).toBeDisabled()
    await userEvent.click(within(flyout).getByRole('menuitemradio', { name: 'Assembler 2' }))
    await userEvent.click(within(flyout).getByRole('menuitem', { name: 'Reset all' }))
    expect(useBlockStore.getState().defaultMachineOverrides).toEqual({})
    expect(within(flyout).getByRole('menuitemradio', { name: 'Assembler 1' })).toHaveAttribute('aria-checked', 'true')
  })

  it('lists an override for an unlisted category and clears it singly', async () => {
    useBlockStore.setState({ defaultMachineOverrides: { crafting: 'asm2', electronics: 'asm2' } })
    const flyout = await openFlyout()
    expect(flyout).toHaveTextContent('Not listed above')
    await userEvent.click(within(flyout).getByRole('menuitem', { name: 'Clear default for Electronics' }))
    expect(useBlockStore.getState().defaultMachineOverrides).toEqual({ crafting: 'asm2' })
    expect(flyout).not.toHaveTextContent('Not listed above')
  })

  it('keeps the focus in the flyout after Clear removes the focused button', async () => {
    useBlockStore.setState({ defaultMachineOverrides: { electronics: 'asm2' } })
    const flyout = await openFlyout()
    const clear = within(flyout).getByRole('menuitem', { name: 'Clear default for Electronics' })
    clear.focus()
    await userEvent.keyboard('{Enter}')
    expect(useBlockStore.getState().defaultMachineOverrides).toEqual({})
    expect(flyout.contains(document.activeElement)).toBe(true)
  })

  it('puts a category used by a default row under "Used in this plan"', async () => {
    defaultRowBlock()
    const flyout = await openFlyout()
    expect(within(flyout).getByRole('group', { name: 'Crafting' })).toHaveTextContent('1 row')
    expect(flyout).toHaveTextContent('Used in this plan')
    expect(flyout).not.toHaveTextContent('Other categories')
  })

  it('opens the menu and the flyout, focused on the requested category, on a request', async () => {
    loaded()
    render(<WorkspaceMenu />)
    act(() => useUiStore.getState().requestDefaultMachines('crafting'))
    const flyout = await screen.findByRole('menu', { name: 'Default machines' })
    const checked = within(within(flyout).getByRole('group', { name: 'Crafting' })).getByRole('menuitemradio', { name: 'Assembler 1' })
    await waitFor(() => expect(checked).toHaveFocus())
    expect(useUiStore.getState().defaultMachinesRequest, 'the request is consumed').toBeNull()
  })
})

describe('WorkspaceMenu plan import', () => {
  beforeEach(() => {
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
    useGameDataStore.setState({
      status: { type: 'loaded', gameData: { ...makeMenuGameData(), recipes: {}, items: {} } as GameData, sourceId: 'nullius' },
    })
    activateDataSet('nullius')
  })

  afterEach(() => { usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null }) })

  const planCount = () => usePlansStore.getState().plans.length
  const planFile = (name: string, goalItem?: string, dataSet?: unknown) => {
    const block = makeEmptyBlock('Imported')
    if (goalItem) block.products = [{ id: 'g', itemId: goalItem, extraRate: 60 }]
    const state = { blocks: [block], activeBlockId: block.id, ...(dataSet === undefined ? {} : { dataSet }) }
    return new File([JSON.stringify(state)], name, { type: 'application/json' })
  }
  const seablockStamp = { id: 'kompetenz-seablock', name: 'Seablock', factorioVersion: '2.0.9' }
  async function pick(file: File) {
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Import plan…' }))
    const input = document.querySelector<HTMLInputElement>('[data-plan-import-input]')!
    Object.defineProperty(input, 'files', { value: [file] })
    fireEvent.change(input)
  }

  it('imports a clean file as a new plan without asking', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('clean.json'))
    await waitFor(() => expect(planCount()).toBe(2))
    expect(usePlansStore.getState().plans[1].name).toBe('clean')
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('warns about unknown ids and adds nothing on Cancel', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item'))
    expect(await screen.findByTestId('import-unknown-ids')).toHaveTextContent('ghost-item')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(planCount()).toBe(1)
    expect(screen.queryByTestId('import-unknown-ids')).not.toBeInTheDocument()
  })

  it('adds the plan on Import anyway', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item'))
    await userEvent.click(await screen.findByRole('button', { name: 'Import anyway' }))
    expect(planCount()).toBe(2)
  })

  it('imports silently when the stamp names the loaded data set', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('same.json', undefined, { id: 'nullius' }))
    await waitFor(() => expect(planCount()).toBe(2))
    expect(screen.queryByTestId('import-data-set-mismatch')).not.toBeInTheDocument()
  })

  it('warns about a data set mismatch even when every id exists', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('other.json', undefined, seablockStamp))
    const warning = await screen.findByTestId('import-data-set-mismatch')
    expect(warning).toHaveTextContent('Seablock (Factorio 2.0.9)')
    expect(warning).toHaveTextContent('All its recipes')
    expect(screen.queryByTestId('import-unknown-ids')).not.toBeInTheDocument()
    expect(planCount()).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Import anyway' }))
    expect(planCount()).toBe(2)
  })

  it('shows both warnings for a mismatch with unknown ids, without the generic hint', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('other.json', 'ghost-item', seablockStamp))
    expect(await screen.findByTestId('import-data-set-mismatch')).toBeInTheDocument()
    const unknown = screen.getByTestId('import-unknown-ids')
    expect(unknown).toHaveTextContent('ghost-item')
    expect(unknown).not.toHaveTextContent('another data set')
  })

  it('says the game data may have changed when the stamp matches but ids are unknown', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item', { id: 'nullius' }))
    expect(await screen.findByTestId('import-unknown-ids')).toHaveTextContent('may have changed')
    expect(screen.queryByTestId('import-data-set-mismatch')).not.toBeInTheDocument()
  })

  it('keeps the generic hint for an unstamped file with unknown ids', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item'))
    expect(await screen.findByTestId('import-unknown-ids')).toHaveTextContent('another data set')
  })
})

describe('WorkspaceMenu plan export', () => {
  let blobs: Blob[]
  const originalUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  beforeEach(() => {
    blobs = []
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
    useGameDataStore.setState({
      status: { type: 'loaded', gameData: { ...makeMenuGameData(), recipes: {}, items: {} } as GameData, sourceId: 'nullius' },
    })
    activateDataSet('nullius')
    URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:test' })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    URL.createObjectURL = originalUrl.create
    URL.revokeObjectURL = originalUrl.revoke
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null })
  })

  it('stamps the exported file with the loaded data set', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export plan' }))
    expect(blobs).toHaveLength(1)
    const exported = JSON.parse(await blobs[0].text()) as { dataSet: unknown }
    expect(exported.dataSet).toEqual({ id: 'nullius', name: 'Nullius', factorioVersion: '2.0.0' })
  })
})
