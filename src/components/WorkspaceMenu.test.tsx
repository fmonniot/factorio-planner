import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceMenu } from './WorkspaceMenu'
import { useGameDataStore } from '../store/gameDataStore'
import { usePlansStore } from '../store/plansStore'
import { useBlockStore, makeEmptyBlock } from '../store/blockStore'
import { useUiStore } from '../store/uiStore'
import { createPlanFor } from '../store/persistence'
import { SERVER_DATASETS } from '../store/dataSets'
import { uploadSourceId } from '../store/uploadStore'
import { makeFakeIndexedDb } from '../test/fakeIndexedDb'
import type { GameData } from '../data/types'
import { makeMenuGameData } from '../test/menuGameData'
import { clearDataSetInfoCache } from './useDataSetInfos'

const importGameDataUrl = vi.fn()

beforeEach(() => {
  clearDataSetInfoCache()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 404 }))))
  localStorage.clear()
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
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
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
})

const trigger = () => screen.getByRole('button', { name: /^(Plan: |All plans)/ })
const openMenu = () => userEvent.click(trigger())
/** Keyboard open: focus moves into the panel (a mouse open leaves it on the trigger). */
const openMenuWithKeyboard = async (key = '{Enter}') => {
  trigger().focus()
  await userEvent.keyboard(key)
}
const loaded = () => useGameDataStore.setState({
  status: { type: 'loaded', gameData: makeMenuGameData(), sourceId: 'nullius' },
})
/** Nullius is loaded and its plan is open. */
const openPlanOf = (id: 'nullius' | 'kompetenz-seablock' = 'nullius') => {
  useGameDataStore.setState({ status: { type: 'loaded', gameData: makeMenuGameData(), sourceId: id } })
  void createPlanFor(id)
}
const itemNames = () =>
  Array.from(screen.getByRole('menu', { name: 'Plan and game data' }).querySelectorAll('[role^="menuitem"]'))
    .filter(el => el.closest('[role="menu"]') === screen.getByRole('menu', { name: 'Plan and game data' }))
    .map(el => el.getAttribute('aria-label') ?? el.textContent?.replace('✓', '').trim())

describe('WorkspaceMenu import plan item', () => {
  it('is enabled in the library, where Export plan and Default machines are not offered', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toBeEnabled()
    expect(screen.getByRole('menuitem', { name: 'Export plan' })).toBeDisabled()
    expect(screen.queryByRole('menuitem', { name: 'Default machines' })).not.toBeInTheDocument()
  })

  it('is enabled once a plan is open', async () => {
    openPlanOf()
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toBeEnabled()
  })

  it('is disabled while a plan opens', async () => {
    openPlanOf()
    usePlansStore.setState({ opening: { type: 'loading', planId: usePlansStore.getState().plans[0].id, dataSet: 'nullius' } })
    render(<WorkspaceMenu />)
    await openMenu()
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Export plan' })).toBeDisabled()
    expect(screen.queryByRole('menuitem', { name: 'Default machines' })).not.toBeInTheDocument()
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

  it('lists the items in order on a first visit: no plans, no game data group', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(itemNames()).toEqual(['In-game viewerOff', 'Export plan', 'Import plan…'])
  })

  it('lists the plans and their actions, then the rest, once a plan is open', async () => {
    openPlanOf()
    render(<WorkspaceMenu />)
    await openMenu()
    expect(itemNames()).toEqual(['Plan 1', 'All plans', 'New plan', 'Rename plan', 'Duplicate plan', 'Delete plan', 'In-game viewerOff', 'Default machines', 'Export plan', 'Import plan…'])
  })

  it('focuses the last enabled item when opened with ArrowUp', async () => {
    openPlanOf()
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toHaveFocus()
  })

  it('leaves focus on the trigger after a mouse open', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    expect(trigger()).toHaveFocus()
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
    expect(await screen.findByRole('button', { name: /^(Plan: |All plans)/ })).toHaveFocus()
    expect(screen.queryByRole('menu')).toBeNull()
    outside.remove()
  })

  it('closes on Escape, returns focus and prevents the default', async () => {
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(event)
    expect(event.defaultPrevented, 'Escape must not reach the panes').toBe(true)
    expect(await screen.findByRole('button', { name: /^(Plan: |All plans)/ })).toHaveFocus()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes on an outside pointerdown', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('skips the disabled Export plan item and wraps ArrowDown past Import plan…', async () => {
    render(<WorkspaceMenu />)
    await openMenuWithKeyboard()
    screen.getByRole('menuitem', { name: /^In-game viewer/ }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Import plan…' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: /^In-game viewer/ })).toHaveFocus()
  })

  it('has no hidden file input: uploading goes through the game choice', () => {
    render(<WorkspaceMenu />)
    expect(document.querySelector('input[type="file"]')).not.toBeInTheDocument()
  })

  it('reads All plans in the library', () => {
    render(<WorkspaceMenu />)
    expect(trigger()).toBeEnabled()
    expect(trigger()).toHaveAccessibleName('All plans')
  })

  describe('trigger', () => {
    const entry = { id: 'p', name: 'My plan', dataSet: 'kompetenz-seablock', updatedAt: '2026-01-01T00:00:00.000Z' }
    const withOpening = (opening: NonNullable<ReturnType<typeof usePlansStore.getState>['opening']>) =>
      usePlansStore.setState({ plans: [entry], opening })

    it('shows Loading… under the plan name while a plan opens', () => {
      withOpening({ type: 'loading', planId: 'p', dataSet: 'kompetenz-seablock' })
      render(<WorkspaceMenu />)
      expect(trigger()).toHaveTextContent('My plan')
      expect(trigger()).toHaveTextContent('Loading…')
      expect(trigger()).toHaveAccessibleName('Plan: My plan, loading')
      expect(trigger()).toBeEnabled()
    })

    it('shows the error label, with the message as its tip', () => {
      withOpening({ type: 'error', planId: 'p', dataSet: 'kompetenz-seablock', message: 'boom' })
      render(<WorkspaceMenu />)
      expect(trigger()).toHaveAccessibleName('Plan: My plan, error loading data')
      expect(screen.getByText('Error loading data')).toHaveAttribute('data-tip', 'boom')
    })

    it('says a game data file is needed', () => {
      withOpening({ type: 'missing-upload', planId: 'p', dataSet: 'custom:a.json#0000000a' })
      render(<WorkspaceMenu />)
      expect(trigger()).toHaveTextContent('File needed')
      expect(trigger()).toHaveAccessibleName('Plan: My plan, game data file needed')
    })

    it('asks to choose the game of a plan with none', () => {
      withOpening({ type: 'unknown-data-set', planId: 'p' })
      render(<WorkspaceMenu />)
      expect(trigger()).toHaveTextContent('Choose its game')
      expect(trigger()).toHaveAccessibleName('Plan: My plan, choose its game')
    })

    it('shows the plan\'s game under its name once open', () => {
      openPlanOf('kompetenz-seablock')
      render(<WorkspaceMenu />)
      expect(trigger()).toHaveAccessibleName('Plan: Plan 1')
      expect(trigger()).toHaveTextContent('Seablock')
    })
  })
})

describe('WorkspaceMenu default machines', () => {
  /** Opens a plan (which replaces the block store with its content), then `setup`, then the flyout. */
  const openFlyout = async (setup?: () => void) => {
    openPlanOf()
    setup?.()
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
    const flyout = await openFlyout(() => useBlockStore.setState({ defaultMachineOverrides: { crafting: 'asm2', electronics: 'asm2' } }))
    expect(flyout).toHaveTextContent('Not listed above')
    await userEvent.click(within(flyout).getByRole('menuitem', { name: 'Clear default for Electronics' }))
    expect(useBlockStore.getState().defaultMachineOverrides).toEqual({ crafting: 'asm2' })
    expect(flyout).not.toHaveTextContent('Not listed above')
  })

  it('keeps the focus in the flyout after Clear removes the focused button', async () => {
    const flyout = await openFlyout(() => useBlockStore.setState({ defaultMachineOverrides: { electronics: 'asm2' } }))
    const clear = within(flyout).getByRole('menuitem', { name: 'Clear default for Electronics' })
    clear.focus()
    await userEvent.keyboard('{Enter}')
    expect(useBlockStore.getState().defaultMachineOverrides).toEqual({})
    expect(flyout.contains(document.activeElement)).toBe(true)
  })

  it('puts a category used by a default row under "Used in this plan"', async () => {
    const flyout = await openFlyout(defaultRowBlock)
    expect(within(flyout).getByRole('group', { name: 'Crafting' })).toHaveTextContent('1 row')
    expect(flyout).toHaveTextContent('Used in this plan')
    expect(flyout).not.toHaveTextContent('Other categories')
  })

  it('opens the menu and the flyout, focused on the requested category, on a request', async () => {
    openPlanOf()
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
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
    useGameDataStore.setState({
      status: { type: 'loaded', gameData: { ...makeMenuGameData(), recipes: {}, items: {} } as GameData, sourceId: 'nullius' },
    })
    void createPlanFor('nullius')
  })

  afterEach(() => { usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null }) })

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

  const NULLIUS_STAMP = { id: 'nullius' }
  /** Bundled data sets answer with the menu game data; the rest is a 404. */
  const stubBundled = () => vi.stubGlobal('fetch', vi.fn((url: string) =>
    Promise.resolve(SERVER_DATASETS.some(d => d.url === String(url)) ? new Response(JSON.stringify(makeMenuGameData())) : new Response('', { status: 404 }))))
  /** An `importGameDataUrl` that loads like the real one, noting what the store held when it was called. */
  const loadingImport = () => {
    const held: unknown[] = []
    importGameDataUrl.mockImplementation(async (_url: string, id: string) => {
      const status = useGameDataStore.getState().status
      held.push(status.type === 'loaded' ? status.gameData : null)
      useGameDataStore.setState({ status: { type: 'loaded', gameData: makeMenuGameData(), sourceId: id } })
    })
    return held
  }

  it('imports a clean stamped file as a new plan without asking', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('clean.json', undefined, NULLIUS_STAMP))
    await waitFor(() => expect(planCount()).toBe(2))
    expect(usePlansStore.getState().plans[1].name).toBe('clean')
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('warns about unknown ids and adds nothing on Cancel', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item', NULLIUS_STAMP))
    expect(await screen.findByTestId('import-unknown-ids')).toHaveTextContent('ghost-item')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(planCount()).toBe(1)
    expect(screen.queryByTestId('import-unknown-ids')).not.toBeInTheDocument()
  })

  it('adds the plan on Import anyway', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item', NULLIUS_STAMP))
    await userEvent.click(await screen.findByRole('button', { name: 'Import anyway' }))
    expect(planCount()).toBe(2)
  })

  it('says the game data may have changed when the stamp names the data set but ids are unknown', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item', NULLIUS_STAMP))
    const warning = await screen.findByTestId('import-unknown-ids')
    expect(warning).toHaveTextContent('may have changed')
    expect(warning).toHaveTextContent('game data of Nullius')
  })

  it('asks which game for an unstamped file, and imports on the pick', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('plain.json'))
    expect(await screen.findByRole('heading', { name: 'Which game is the plan for?' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nullius' }))
    await waitFor(() => expect(planCount()).toBe(2))
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('adds nothing when the question is cancelled', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('plain.json'))
    await screen.findByRole('heading', { name: 'Which game is the plan for?' })
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(planCount()).toBe(1)
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('keeps the another-data-set hint for a picked game with unknown ids', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('ghost.json', 'ghost-item'))
    await userEvent.click(await screen.findByRole('button', { name: 'Nullius' }))
    expect(await screen.findByTestId('import-unknown-ids')).toHaveTextContent('another data set')
  })

  it('asks which game for a stamp it does not know', async () => {
    render(<WorkspaceMenu />)
    await pick(planFile('old.json', undefined, { id: 'old-set' }))
    expect(await screen.findByRole('heading', { name: 'Which game is the plan for?' })).toBeInTheDocument()
  })

  it('imports a Seablock-stamped file into Seablock without touching the loaded game data', async () => {
    stubBundled()
    const held = loadingImport()
    const loadedData = (useGameDataStore.getState().status as { gameData: GameData }).gameData
    render(<WorkspaceMenu />)
    await pick(planFile('sea.json', undefined, seablockStamp))
    await waitFor(() => expect(importGameDataUrl).toHaveBeenCalledWith(SERVER_DATASETS[1].url, 'kompetenz-seablock'))
    expect(held).toEqual([loadedData])
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(usePlansStore.getState().plans.map(p => p.dataSet)).toEqual(['nullius', 'kompetenz-seablock'])
  })

  it('checks a Seablock-stamped file against Seablock and adds nothing until Import anyway', async () => {
    stubBundled()
    loadingImport()
    render(<WorkspaceMenu />)
    await pick(planFile('sea.json', 'ghost-item', seablockStamp))
    expect(await screen.findByTestId('import-unknown-ids')).toHaveTextContent('game data of Seablock')
    expect(screen.getByText('It will be added as a new Seablock plan.')).toBeInTheDocument()
    expect(importGameDataUrl).not.toHaveBeenCalled()
    expect(planCount()).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Import anyway' }))
    expect(planCount()).toBe(2)
    await waitFor(() => expect(importGameDataUrl).toHaveBeenCalledTimes(1))
  })

  describe('with stored uploads', () => {
    const json = JSON.stringify(makeMenuGameData())
    const id = uploadSourceId(json, 'mine.json')
    const stored = () => makeFakeIndexedDb({ version: 2, records: { [id]: { json, filename: 'mine.json', uploadedAt: '2026-01-01T00:00:00.000Z' } } })

    it('imports a file stamped with a stored upload into it', async () => {
      loadingImport()
      vi.stubGlobal('indexedDB', stored().factory)
      render(<WorkspaceMenu />)
      await pick(planFile('up.json', undefined, { id, name: 'mine.json' }))
      await waitFor(() => expect(planCount()).toBe(2))
      expect(usePlansStore.getState().plans[1].dataSet).toBe(id)
      expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    })

    describe('not stored', () => {
      const upload = (file: File) => userEvent.upload(document.querySelector('input[type="file"]:not([data-plan-import-input])')!, file)

      it('asks for the file, refuses another one and stores the right one', async () => {
        const fake = makeFakeIndexedDb({ version: 2, records: {} })
        vi.stubGlobal('indexedDB', fake.factory)
        loadingImport()
        render(<WorkspaceMenu />)
        await pick(planFile('up.json', undefined, { id, name: 'mine.json' }))
        expect(await screen.findByText(/This plan needs the game data file "mine\.json"/)).toBeInTheDocument()
        await upload(new File([json], 'other.json'))
        expect(await screen.findByRole('alert')).toHaveTextContent('the file you picked is called "other.json"')
        expect(fake.records.size).toBe(0)
        expect(planCount()).toBe(1)
        await upload(new File([json], 'mine.json'))
        await waitFor(() => expect(planCount()).toBe(2))
        expect(usePlansStore.getState().plans[1].dataSet).toBe(id)
        expect(fake.records.has(id)).toBe(true)
      })

      it('adds nothing on Cancel', async () => {
        vi.stubGlobal('indexedDB', makeFakeIndexedDb({ version: 2, records: {} }).factory)
        render(<WorkspaceMenu />)
        await pick(planFile('up.json', undefined, { id, name: 'mine.json' }))
        await screen.findByText(/This plan needs the game data file/)
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(planCount()).toBe(1)
        expect(screen.queryByText(/This plan needs/)).not.toBeInTheDocument()
      })

      it('ignores a file that finishes storing after Cancel, and releases it', async () => {
        const fake = makeFakeIndexedDb({ version: 2, records: {} })
        vi.stubGlobal('indexedDB', fake.factory)
        loadingImport()
        render(<WorkspaceMenu />)
        await pick(planFile('up.json', undefined, { id, name: 'mine.json' }))
        await screen.findByText(/This plan needs the game data file/)
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        const slow = new File([json], 'mine.json')
        slow.text = async () => { await gate; return json }
        await upload(slow)
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        release()
        await waitFor(() => expect(fake.records.has(id)).toBe(false))
        expect(planCount()).toBe(1)
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(screen.queryByRole('heading')).not.toBeInTheDocument()
      })
    })
  })
})

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

describe('WorkspaceMenu plan export', () => {
  let blobs: Blob[]
  const originalUrl = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  beforeEach(() => {
    blobs = []
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
    useGameDataStore.setState({
      status: { type: 'loaded', gameData: { ...makeMenuGameData(), recipes: {}, items: {} } as GameData, sourceId: 'nullius' },
    })
    void createPlanFor('nullius')
    URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:test' })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    URL.createObjectURL = originalUrl.create
    URL.revokeObjectURL = originalUrl.revoke
    usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
  })

  it('stamps the exported file with the loaded data set', async () => {
    render(<WorkspaceMenu />)
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export plan' }))
    expect(blobs).toHaveLength(1)
    const exported = JSON.parse(await blobs[0].text()) as { dataSet: unknown }
    expect(exported.dataSet).toEqual({ id: 'nullius', name: 'Nullius', factorioVersion: '2.0.0' })
  })

  describe('in the desktop app', () => {
    beforeEach(() => {
      vi.stubGlobal('__FACTORIO_PLANNER_DESKTOP__', { bridge: 'running' })
      invoke.mockReset()
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it('asks the app to save the file instead of downloading it', async () => {
      invoke.mockResolvedValue(null)
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitem', { name: 'Export plan' }))
      await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
      const [command, args] = invoke.mock.calls[0] as [string, { fileName: string; contents: string }]
      expect(command).toBe('save_plan_file')
      expect(args.fileName).toMatch(/^factorio-plan-.*\.json$/)
      expect(JSON.parse(args.contents)).toMatchObject({ dataSet: { id: 'nullius' }, blocks: expect.any(Array) })
      expect(blobs).toHaveLength(0)
    })

    it('shows why the file could not be saved', async () => {
      invoke.mockRejectedValue('Could not write /x/plan.json: Permission denied')
      render(<WorkspaceMenu />)
      await openMenu()
      await userEvent.click(screen.getByRole('menuitem', { name: 'Export plan' }))
      expect(await screen.findByText('Plan action failed')).toBeInTheDocument()
      expect(screen.getByText('Could not write /x/plan.json: Permission denied')).toBeInTheDocument()
    })
  })
})

describe('WorkspaceMenu plan import from the library', () => {
  const planFile = (name: string, dataSet?: unknown) => {
    const block = makeEmptyBlock('Imported')
    const state = { blocks: [block], activeBlockId: block.id, ...(dataSet === undefined ? {} : { dataSet }) }
    return new File([JSON.stringify(state)], name, { type: 'application/json' })
  }
  async function pick(file: File) {
    await openMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Import plan…' }))
    const input = document.querySelector<HTMLInputElement>('[data-plan-import-input]')!
    Object.defineProperty(input, 'files', { value: [file] })
    fireEvent.change(input)
  }

  it('asks which game the plan is for, loads it, then imports and opens the plan', async () => {
    loaded()
    render(<WorkspaceMenu />)
    await pick(planFile('from-library.json'))
    expect(await screen.findByRole('heading', { name: 'Which game is the plan for?' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nullius' }))
    await waitFor(() => expect(usePlansStore.getState().activePlanId).not.toBeNull())
    const [entry] = usePlansStore.getState().plans
    expect(entry.name).toBe('from-library')
    expect(entry.dataSet).toBe('nullius')
    expect(screen.queryByRole('heading', { name: 'Which game is the plan for?' })).not.toBeInTheDocument()
  })

  it('imports nothing on Cancel', async () => {
    loaded()
    render(<WorkspaceMenu />)
    await pick(planFile('from-library.json'))
    await screen.findByRole('heading', { name: 'Which game is the plan for?' })
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('heading', { name: 'Which game is the plan for?' })).not.toBeInTheDocument()
    expect(usePlansStore.getState().plans).toEqual([])
  })

  it('imports a Nullius-stamped file and opens it without asking', async () => {
    loaded()
    render(<WorkspaceMenu />)
    await pick(planFile('stamped.json', { id: 'nullius' }))
    await waitFor(() => expect(usePlansStore.getState().activePlanId).not.toBeNull())
    expect(screen.queryByRole('heading', { name: 'Which game is the plan for?' })).not.toBeInTheDocument()
    expect(usePlansStore.getState().plans[0].dataSet).toBe('nullius')
  })

  it('imports a Seablock-stamped file into Seablock', async () => {
    loaded()
    vi.stubGlobal('fetch', vi.fn((url: string) =>
      Promise.resolve(String(url) === SERVER_DATASETS[1].url ? new Response(JSON.stringify(makeMenuGameData())) : new Response('', { status: 404 }))))
    importGameDataUrl.mockImplementation(async (_url: string, id: string) => {
      useGameDataStore.setState({ status: { type: 'loaded', gameData: makeMenuGameData(), sourceId: id } })
    })
    render(<WorkspaceMenu />)
    await pick(planFile('sea.json', { id: 'kompetenz-seablock', name: 'Seablock' }))
    await waitFor(() => expect(usePlansStore.getState()).toMatchObject({ sourceId: 'kompetenz-seablock', opening: null }))
    expect(screen.queryByRole('heading', { name: 'Which game is the plan for?' })).not.toBeInTheDocument()
    expect(usePlansStore.getState().plans[0].dataSet).toBe('kompetenz-seablock')
  })
})
