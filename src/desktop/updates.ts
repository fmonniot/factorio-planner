import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { useUiStore } from '../store/uiStore'
import { desktopHost } from '../viewer/desktop'

// ---------------------------------------------------------------------------
// The desktop app's self-update, seen from the page. The app's Rust side (src-tauri/src/update.rs) has two commands: one that
// looks for an update, one that installs the update it found and restarts. This is the state around them: what the menu and the
// dialog show, and the automatic check. In a browser nothing here does anything.
// ---------------------------------------------------------------------------

const InfoShape = { version: z.string(), notes: z.string().nullable(), date: z.string().nullable() }
const FailureSchema = z.object({ message: z.string(), detail: z.string().nullable() })

/** What `check_for_update` answers. */
const CheckedSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upToDate') }),
  z.object({ kind: z.literal('available'), ...InfoShape }),
  z.object({ kind: z.literal('failed'), ...FailureSchema.shape }),
])

const ProgressSchema = z.object({ downloaded: z.number(), total: z.number().nullable() })

export type UpdateInfo = z.output<z.ZodObject<typeof InfoShape>>
export type UpdateFailure = z.output<typeof FailureSchema>
export type Checked = z.output<typeof CheckedSchema>
export type Progress = z.output<typeof ProgressSchema>

export type UpdateState =
  /** Nothing to show: no check has found anything. */
  | { phase: 'idle' }
  /** A check the player asked for is under way. The automatic one is silent and never shows. */
  | { phase: 'checking' }
  | { phase: 'available'; info: UpdateInfo }
  | { phase: 'installing'; info: UpdateInfo; progress: Progress }
  /** The install returned and the app did not restart (it always does, so this is a safeguard): the new version runs after the next start. */
  | { phase: 'installed' }
  /** The answer to a check the player asked for. */
  | { phase: 'upToDate' }
  /** A check the player asked for, or an install, that did not work. `info` is the update an install failed on. */
  | { phase: 'failed'; during: 'check' | 'install'; failure: UpdateFailure; info: UpdateInfo | null }

/** The two app commands. */
export interface AppBridge {
  check(): Promise<Checked>
  /** Resolves only if the app did not restart; rejects with what went wrong. */
  install(onProgress: (progress: Progress) => void): Promise<void>
}

/** The real thing, over Tauri's `invoke`, which is imported on demand so that a browser never loads it. */
export function createAppBridge(): AppBridge {
  return {
    async check() {
      const { invoke } = await import('@tauri-apps/api/core')
      return CheckedSchema.parse(await invoke('check_for_update'))
    },
    async install(onProgress) {
      const { invoke, Channel } = await import('@tauri-apps/api/core')
      const channel = new Channel<unknown>()
      channel.onmessage = message => {
        const parsed = ProgressSchema.safeParse(message)
        if (parsed.success) onProgress(parsed.data)
      }
      await invoke('install_update', { onProgress: channel })
    },
  }
}

/** The sentence and details of a rejection: the app's own failure, or whatever else came back. */
function failureOf(error: unknown, fallback: string): UpdateFailure {
  const own = FailureSchema.safeParse(error)
  if (own.success) return own.data
  const detail = typeof error === 'string' ? error : error instanceof Error ? error.message : null
  return { message: fallback, detail }
}

const CHECK_FAILED = 'Could not check for updates.'
const INSTALL_FAILED = 'The update could not be installed.'

export interface Updater {
  getState(): UpdateState
  subscribe(listener: () => void): () => void
  /** `manual`: the player asked, so the answer is shown whatever it is. An automatic check says something only when it finds an update. */
  check(manual: boolean): Promise<void>
  /** Installs the update that was found, and the app restarts. */
  install(): Promise<void>
  /** Closes an answer (up to date, a failure), back to what was known before. */
  dismiss(): void
}

export function createUpdater(bridge: AppBridge): Updater {
  let state: UpdateState = { phase: 'idle' }
  const listeners = new Set<() => void>()
  const set = (next: UpdateState) => {
    state = next
    listeners.forEach(listener => listener())
  }
  const busy = () => state.phase === 'checking' || state.phase === 'installing'
  // One request at a time: a check that starts while another is on its way shares that one's answer, so the two cannot disagree.
  let inFlight: Promise<Checked> | null = null
  const ask = (): Promise<Checked> => {
    inFlight ??= bridge.check()
      .catch((error): Checked => ({ kind: 'failed', ...failureOf(error, CHECK_FAILED) }))
      .finally(() => { inFlight = null })
    return inFlight
  }
  // Counts the checks the player asked for, so that one whose dialog was closed can tell.
  let manualChecks = 0

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async check(manual) {
      if (busy()) return
      const mine = manual ? ++manualChecks : manualChecks
      if (manual) set({ phase: 'checking' })
      const answer = await ask()
      // An install may have started while the answer was on its way: it owns the state.
      if (state.phase === 'installing') return
      if (answer.kind === 'available') {
        // An automatic check does not replace an answer the player is looking at (a failure, "up to date").
        const quiet = state.phase === 'idle' || state.phase === 'available' || state.phase === 'checking'
        if (manual || quiet) set({ phase: 'available', info: { version: answer.version, notes: answer.notes, date: answer.date } })
      } else if (!manual || mine !== manualChecks) {
        // Silent, or asked for by a dialog that was closed since: nobody is waiting for it.
      } else if (answer.kind === 'upToDate') set({ phase: 'upToDate' })
      else set({ phase: 'failed', during: 'check', failure: { message: answer.message, detail: answer.detail }, info: null })
    },
    async install() {
      const info = state.phase === 'available' ? state.info : state.phase === 'failed' ? state.info : null
      if (!info) return
      set({ phase: 'installing', info, progress: { downloaded: 0, total: null } })
      try {
        await bridge.install(progress => set({ phase: 'installing', info, progress }))
        set({ phase: 'installed' })
      } catch (error) {
        set({ phase: 'failed', during: 'install', failure: failureOf(error, INSTALL_FAILED), info })
      }
    },
    dismiss() {
      if (state.phase === 'checking') {
        manualChecks++
        set({ phase: 'idle' })
      } else if (state.phase === 'upToDate' || state.phase === 'installed' || (state.phase === 'failed' && state.during === 'check')) set({ phase: 'idle' })
      else if (state.phase === 'failed') set({ phase: 'available', info: state.info! })
    },
  }
}

/** The version an update is for, while one waits or installs (or failed to install). */
export function waitingVersion(state: UpdateState): string | null {
  if (state.phase === 'available' || state.phase === 'installing') return state.info.version
  if (state.phase === 'failed' && state.info) return state.info.version
  return null
}

/** The app's updater. It opens nothing until it is asked: a check is a request to github.com, made by the app. */
export const updates = createUpdater(createAppBridge())

/** The update state, for React. */
export function useUpdateState(): UpdateState {
  return useSyncExternalStore(updates.subscribe, updates.getState)
}

/** What the workspace menu's trigger adds to its accessible name while an update waits. */
export function useUpdatesTriggerName(): string {
  const version = waitingVersion(useUpdateState())
  return version ? `Update ${version} available` : ''
}

/** Starts the check the player asked for, unless an update is already waiting or a check is under way: the dialog shows either. */
export function startUpdateCheck(): void {
  const state = updates.getState()
  if (waitingVersion(state) === null && state.phase !== 'checking') void updates.check(true)
}

// ---------------------------------------------------------------------------
// The automatic check
// ---------------------------------------------------------------------------

/** After launch, long enough that the planner is up first. */
export const FIRST_CHECK_MS = 5_000
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000

/**
 * Checks once shortly after launch and then every 24 hours, for as long as "Check for updates automatically" is on. Does nothing
 * in a browser, and no request is made while the setting is off.
 */
export function wireUpdates(updater: Updater = updates, inDesktopApp: boolean = desktopHost !== undefined): () => void {
  if (!inDesktopApp) return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = () => {
    void updater.check(false)
    timer = setTimeout(run, CHECK_EVERY_MS)
  }
  const apply = (on: boolean) => {
    clearTimeout(timer)
    timer = on ? setTimeout(run, FIRST_CHECK_MS) : undefined
  }
  apply(useUiStore.getState().checkForUpdates)
  const unsubscribe = useUiStore.subscribe((state, prev) => {
    if (state.checkForUpdates !== prev.checkForUpdates) apply(state.checkForUpdates)
  })
  return () => {
    clearTimeout(timer)
    unsubscribe()
  }
}

// ---------------------------------------------------------------------------
// The release notes, as the dialog shows them
// ---------------------------------------------------------------------------

export interface NoteLine {
  kind: 'heading' | 'item' | 'text'
  text: string
}

/** The release notes (Markdown, as written for GitHub) as a few plain lines: headings, bullets and text, without the markup and without the changelog link line. */
export function noteLines(notes: string | null): NoteLine[] {
  if (!notes) return []
  const lines: NoteLine[] = []
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^\*{0,2}Full Changelog/i.test(line)) continue
    const text = (s: string) => s
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '')
      .replace(/\*([^*\s][^*]*)\*/g, '$1')
      .replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, '$1$2')
      .trim()
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const item = /^(?:[-*]|\d+[.)])\s+(.*)$/.exec(line)
    if (heading) lines.push({ kind: 'heading', text: text(heading[1]) })
    else if (item) lines.push({ kind: 'item', text: text(item[1]) })
    else lines.push({ kind: 'text', text: text(line) })
  }
  return lines
}
