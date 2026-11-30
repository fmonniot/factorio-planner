import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUiStore } from '../store/uiStore'
import { CHECK_EVERY_MS, FIRST_CHECK_MS, createUpdater, noteLines, wireUpdates, type AppBridge, type Checked, type Progress } from './updates'

const FOUND: Checked = { kind: 'available', version: '0.22.0', notes: '## Highlights', date: '2026-12-01T10:00:00Z' }
const INFO = { version: '0.22.0', notes: '## Highlights', date: '2026-12-01T10:00:00Z' }

/** A bridge whose answers the test settles by hand. */
function fakeBridge() {
  const checks: Array<{ resolve: (c: Checked) => void; reject: (e: unknown) => void }> = []
  const installs: Array<{ progress: (p: Progress) => void; resolve: () => void; reject: (e: unknown) => void }> = []
  const bridge: AppBridge = {
    check: () => new Promise((resolve, reject) => { checks.push({ resolve, reject }) }),
    install: onProgress => new Promise((resolve, reject) => { installs.push({ progress: onProgress, resolve, reject }) }),
  }
  return { bridge, checks, installs }
}

describe('the updater', () => {
  it('shows nothing for an automatic check that finds nothing or fails', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const seen: string[] = []
    updater.subscribe(() => seen.push(updater.getState().phase))
    const first = updater.check(false)
    expect(updater.getState().phase).toBe('idle')
    checks[0].resolve({ kind: 'upToDate' })
    await first
    const second = updater.check(false)
    checks[1].resolve({ kind: 'failed', message: 'Could not check for updates.', detail: '404' })
    await second
    const third = updater.check(false)
    checks[2].reject(new Error('ipc'))
    await third
    expect(updater.getState()).toEqual({ phase: 'idle' })
    expect(seen).toEqual([])
  })

  it('shows an update an automatic check found', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const done = updater.check(false)
    checks[0].resolve(FOUND)
    await done
    expect(updater.getState()).toEqual({ phase: 'available', info: INFO })
  })

  it('answers a check the player asked for, whatever the answer is', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const up = updater.check(true)
    expect(updater.getState()).toEqual({ phase: 'checking' })
    checks[0].resolve({ kind: 'upToDate' })
    await up
    expect(updater.getState()).toEqual({ phase: 'upToDate' })
    updater.dismiss()
    expect(updater.getState()).toEqual({ phase: 'idle' })

    const failed = updater.check(true)
    checks[1].resolve({ kind: 'failed', message: 'Could not check for updates.', detail: 'offline' })
    await failed
    expect(updater.getState()).toEqual({
      phase: 'failed', during: 'check', failure: { message: 'Could not check for updates.', detail: 'offline' }, info: null,
    })
    updater.dismiss()
    expect(updater.getState()).toEqual({ phase: 'idle' })
  })

  it('turns a rejected check into a failure with a plain sentence', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const done = updater.check(true)
    checks[0].reject('command check_for_update not allowed')
    await done
    expect(updater.getState()).toMatchObject({
      phase: 'failed', failure: { message: 'Could not check for updates.', detail: 'command check_for_update not allowed' },
    })
  })

  it('runs one check at a time', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const first = updater.check(true)
    await updater.check(true)
    expect(checks).toHaveLength(1)
    checks[0].resolve({ kind: 'upToDate' })
    await first
  })

  it('installs what was found, streams the progress and keeps the state if the app restarts', async () => {
    const { bridge, checks, installs } = fakeBridge()
    const updater = createUpdater(bridge)
    const found = updater.check(false)
    checks[0].resolve(FOUND)
    await found
    void updater.install()
    expect(updater.getState()).toEqual({ phase: 'installing', info: INFO, progress: { downloaded: 0, total: null } })
    installs[0].progress({ downloaded: 50, total: 200 })
    expect(updater.getState()).toEqual({ phase: 'installing', info: INFO, progress: { downloaded: 50, total: 200 } })
    // A manual check while installing changes nothing.
    await updater.check(true)
    expect(checks).toHaveLength(1)
  })

  it('shows the app\'s own failure, and a retry goes back through the install', async () => {
    const { bridge, checks, installs } = fakeBridge()
    const updater = createUpdater(bridge)
    const found = updater.check(false)
    checks[0].resolve(FOUND)
    await found
    const first = updater.install()
    installs[0].reject({ message: 'The update could not be downloaded.', detail: 'status 502' })
    await first
    expect(updater.getState()).toEqual({
      phase: 'failed', during: 'install', failure: { message: 'The update could not be downloaded.', detail: 'status 502' }, info: INFO,
    })
    void updater.install()
    expect(updater.getState().phase).toBe('installing')
    installs[1].reject(new Error('boom'))
    await vi.waitFor(() => expect(updater.getState()).toMatchObject({ phase: 'failed', failure: { message: 'The update could not be installed.', detail: 'boom' } }))
    updater.dismiss()
    expect(updater.getState()).toEqual({ phase: 'available', info: INFO })
  })

  it('installs nothing it was not told about', async () => {
    const { bridge, installs } = fakeBridge()
    const updater = createUpdater(bridge)
    await updater.install()
    expect(installs).toHaveLength(0)
  })
})

describe('overlapping checks', () => {
  it('a check the player asks for while the automatic one is on its way shares its answer', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const auto = updater.check(false)
    const manual = updater.check(true)
    expect(checks).toHaveLength(1)
    expect(updater.getState()).toEqual({ phase: 'checking' })
    checks[0].resolve(FOUND)
    await Promise.all([auto, manual])
    expect(updater.getState()).toEqual({ phase: 'available', info: INFO })
  })

  it('an automatic check does not replace an answer the player is looking at', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const up = updater.check(true)
    checks[0].resolve({ kind: 'upToDate' })
    await up
    const auto = updater.check(false)
    checks[1].resolve(FOUND)
    await auto
    expect(updater.getState()).toEqual({ phase: 'upToDate' })
    // Once the answer is closed, the next one counts.
    updater.dismiss()
    const again = updater.check(false)
    checks[2].resolve(FOUND)
    await again
    expect(updater.getState()).toEqual({ phase: 'available', info: INFO })
  })

  it('a check whose dialog was closed leaves nothing on screen, unless it found an update', async () => {
    const { bridge, checks } = fakeBridge()
    const updater = createUpdater(bridge)
    const closed = updater.check(true)
    updater.dismiss()
    expect(updater.getState()).toEqual({ phase: 'idle' })
    checks[0].resolve({ kind: 'failed', message: 'Could not check for updates.', detail: null })
    await closed
    expect(updater.getState()).toEqual({ phase: 'idle' })

    const found = updater.check(true)
    updater.dismiss()
    checks[1].resolve(FOUND)
    await found
    expect(updater.getState()).toEqual({ phase: 'available', info: INFO })
  })
})

describe('an install that returns', () => {
  it('says the update is installed when the app did not restart, and can be closed', async () => {
    const { bridge, checks, installs } = fakeBridge()
    const updater = createUpdater(bridge)
    const found = updater.check(false)
    checks[0].resolve(FOUND)
    await found
    const done = updater.install()
    installs[0].resolve()
    await done
    expect(updater.getState()).toEqual({ phase: 'installed' })
    updater.dismiss()
    expect(updater.getState()).toEqual({ phase: 'idle' })
  })
})

describe('the automatic check', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useUiStore.setState({ checkForUpdates: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function recordingUpdater() {
    const check = vi.fn(() => Promise.resolve())
    return { check, updater: { check, getState: () => ({ phase: 'idle' as const }), subscribe: () => () => {}, install: vi.fn(), dismiss: vi.fn() } }
  }

  it('checks a few seconds after launch and then once a day', () => {
    const { check, updater } = recordingUpdater()
    const stop = wireUpdates(updater, true)
    vi.advanceTimersByTime(FIRST_CHECK_MS - 1)
    expect(check).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenLastCalledWith(false)
    vi.advanceTimersByTime(CHECK_EVERY_MS)
    expect(check).toHaveBeenCalledTimes(2)
    stop()
    vi.advanceTimersByTime(CHECK_EVERY_MS)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('does nothing in a browser', () => {
    const { check, updater } = recordingUpdater()
    wireUpdates(updater, false)
    vi.advanceTimersByTime(CHECK_EVERY_MS * 2)
    expect(check).not.toHaveBeenCalled()
  })

  it('makes no request while the setting is off, and starts when it is turned on', () => {
    useUiStore.setState({ checkForUpdates: false })
    const { check, updater } = recordingUpdater()
    const stop = wireUpdates(updater, true)
    vi.advanceTimersByTime(CHECK_EVERY_MS * 2)
    expect(check).not.toHaveBeenCalled()
    useUiStore.getState().setCheckForUpdates(true)
    vi.advanceTimersByTime(FIRST_CHECK_MS)
    expect(check).toHaveBeenCalledTimes(1)
    useUiStore.getState().setCheckForUpdates(false)
    vi.advanceTimersByTime(CHECK_EVERY_MS * 2)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })
})

describe('the release notes', () => {
  it('become plain headings, bullets and text, without the changelog line', () => {
    expect(noteLines([
      '## Highlights',
      '',
      '### Power **generation**',
      'Set an [Electricity](https://x.test) product.',
      '- **Generators:** boilers and `engines`.',
      '1. Faster *solver*, less _noise_ and snake_case_name.',
      '![chart](x.png)',
      '',
      '**Full Changelog**: https://github.com/a/b/compare/v1...v2',
    ].join('\r\n'))).toEqual([
      { kind: 'heading', text: 'Highlights' },
      { kind: 'heading', text: 'Power generation' },
      { kind: 'text', text: 'Set an Electricity product.' },
      { kind: 'item', text: 'Generators: boilers and engines.' },
      { kind: 'item', text: 'Faster solver, less noise and snake_case_name.' },
      { kind: 'text', text: 'chart' },
    ])
    expect(noteLines(null)).toEqual([])
  })
})
