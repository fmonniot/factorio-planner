import { useEffect, type ReactNode } from 'react'
import { useUiStore } from '../store/uiStore'
import { noteLines, updates, useUpdateState, waitingVersion, type UpdateFailure } from '../desktop/updates'
import { DownloadIcon, XIcon } from './icons'
import { SubmenuItem } from './MenuButton'
import { Modal } from './Modal'

// ---------------------------------------------------------------------------
// The desktop app's updates, as part of the workspace menu (WorkspaceMenu shows them only in the app): a dot on the menu's
// trigger while an update waits, a flyout under the menu with the automatic-check switch and the button that checks or updates,
// and a dialog that carries the answer. The dialog lives with the always-mounted menu, since the flyout unmounts when it closes.
// ---------------------------------------------------------------------------

/** A dot on the workspace menu's trigger while an update waits; nothing otherwise. */
export function UpdatesStatusDot() {
  if (!waitingVersion(useUpdateState())) return null
  return (
    <span
      aria-hidden
      data-testid="update-dot"
      className="absolute -top-1 -left-1 w-[9px] h-[9px] rounded-full bg-blue-400 ring-2 ring-gray-900 pointer-events-none"
    />
  )
}

function UpdatesFlyout({ onOpen }: { onOpen: () => void }) {
  const automatic = useUiStore(s => s.checkForUpdates)
  const setAutomatic = useUiStore(s => s.setCheckForUpdates)
  const version = waitingVersion(useUpdateState())

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span id="updates-automatic-label" className="text-[13px] font-semibold text-gray-100">Check for updates automatically</span>
        <button
          type="button"
          role="switch"
          aria-checked={automatic}
          aria-labelledby="updates-automatic-label"
          onClick={() => setAutomatic(!automatic)}
          className={`relative w-9 h-5 rounded-full shrink-0 ${automatic ? 'bg-blue-600' : 'bg-gray-600'}`}
        >
          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white ${automatic ? 'left-[18px]' : 'left-0.5'}`} />
        </button>
      </div>
      <p className="text-gray-400 leading-snug">
        Asks github.com for the newest version number when the app starts and once a day. Nothing else is sent.
      </p>
      <button
        type="button"
        onClick={onOpen}
        className="w-full text-xs font-semibold px-2 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-500"
      >
        {version ? `Update to ${version}…` : 'Check for updates…'}
      </button>
    </>
  )
}

/** The workspace menu's "Updates" entry: the waiting version on the row, the controls in a flyout. `onOpen` shows the dialog. */
export function UpdatesMenuItem({ onOpen }: { onOpen: () => void }) {
  const version = waitingVersion(useUpdateState())
  return (
    <SubmenuItem
      label={<><DownloadIcon className="w-3.5 h-3.5 mr-1" />Updates</>}
      trailing={version ? <span data-testid="updates-menu-status" className="ml-auto text-blue-300">{version} available</span> : undefined}
      menuLabel="Updates"
      variant="controls"
      panelClassName="w-80 max-w-[calc(100vw-1rem)]"
      initialFocus={flyout => flyout.querySelector<HTMLElement>('[role="switch"]')}
    >
      <UpdatesFlyout onOpen={onOpen} />
    </SubmenuItem>
  )
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

const BUTTON = 'text-xs font-semibold px-3.5 py-1.5 rounded-md'
const PRIMARY = `${BUTTON} bg-blue-600 text-white hover:bg-blue-500`
const SECONDARY = `${BUTTON} bg-gray-800 text-gray-200 border border-gray-600 hover:bg-gray-700`

function ProgressBar({ downloaded, total }: { downloaded: number; total: number | null }) {
  const known = total !== null && total > 0
  const percent = known ? Math.min(100, Math.round((downloaded / total) * 100)) : null
  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="progressbar"
        aria-label="Download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        className="h-2 rounded-full bg-gray-700 overflow-hidden"
      >
        <div className={`h-full bg-blue-500 ${percent === null ? 'w-1/3 animate-pulse' : ''}`} style={percent === null ? undefined : { width: `${percent}%` }} />
      </div>
      <span className="text-xs text-gray-400">{percent === null ? 'Downloading…' : percent >= 100 ? 'Installing…' : `Downloading… ${percent}%`}</span>
    </div>
  )
}

function Failure({ failure }: { failure: UpdateFailure }) {
  return (
    <>
      <p role="alert" data-testid="update-failure" className="text-sm text-red-300">{failure.message}</p>
      {failure.detail && <p className="text-xs text-gray-400 leading-snug break-words">{failure.detail}</p>}
    </>
  )
}

function Notes({ notes }: { notes: string | null }) {
  const lines = noteLines(notes)
  if (lines.length === 0) return null
  return (
    <div data-testid="update-notes" className="max-h-56 overflow-y-auto flex flex-col gap-1 px-3 py-2 bg-gray-950 border border-gray-700 rounded-lg text-xs text-gray-300 leading-snug">
      {lines.map((line, i) => line.kind === 'heading'
        ? <h3 key={i} className="text-[13px] font-semibold text-gray-100 pt-1">{line.text}</h3>
        : line.kind === 'item'
          ? <p key={i} className="pl-3 -indent-3">• {line.text}</p>
          : <p key={i}>{line.text}</p>)}
    </div>
  )
}

/** The answer to a check and the update's install, in one dialog. While the update installs it cannot be closed. */
export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const state = useUpdateState()
  const installing = state.phase === 'installing'
  // Nothing left to show (a check that was closed, answered): the dialog goes with it, and does not return on a later change.
  useEffect(() => {
    if (state.phase === 'idle') onClose()
  }, [state.phase, onClose])
  const close = () => {
    if (installing) return
    updates.dismiss()
    onClose()
  }

  let title: string
  let body: ReactNode
  let actions: ReactNode
  switch (state.phase) {
    case 'checking':
      title = 'Checking for updates'
      body = <p className="text-sm text-gray-300">Looking for a newer version…</p>
      actions = <button type="button" className={SECONDARY} onClick={close}>Close</button>
      break
    case 'upToDate':
      title = 'No update'
      body = <p className="text-sm text-gray-300">Factorio Planner is up to date.</p>
      actions = <button type="button" className={PRIMARY} onClick={close}>Done</button>
      break
    case 'available':
      title = `Version ${state.info.version} is ready`
      body = (
        <>
          <Notes notes={state.info.notes} />
          <p className="text-xs text-gray-400">Your plans are kept. The app restarts when the update is installed.</p>
        </>
      )
      actions = (
        <>
          <button type="button" className={SECONDARY} onClick={close}>Later</button>
          <button type="button" className={PRIMARY} onClick={() => void updates.install()}>Update and restart</button>
        </>
      )
      break
    case 'installing':
      title = `Updating to ${state.info.version}`
      body = (
        <>
          <ProgressBar downloaded={state.progress.downloaded} total={state.progress.total} />
          <p className="text-xs text-gray-400">Your plans are kept. The app restarts when it is done.</p>
        </>
      )
      actions = null
      break
    case 'installed':
      title = 'Update installed'
      body = <p className="text-sm text-gray-300">Restart Factorio Planner to use the new version.</p>
      actions = <button type="button" className={PRIMARY} onClick={close}>Done</button>
      break
    case 'failed':
      title = state.during === 'check' ? 'Could not check for updates' : 'Could not update'
      body = <Failure failure={state.failure} />
      actions = (
        <>
          <button type="button" className={SECONDARY} onClick={close}>Close</button>
          <button
            type="button"
            className={PRIMARY}
            onClick={() => void (state.info ? updates.install() : updates.check(true))}
          >
            Try again
          </button>
        </>
      )
      break
    default:
      return null
  }

  return (
    <Modal onClose={close} className="w-[28rem] max-w-[calc(100vw-2rem)] bg-gray-900">
      <div role="dialog" aria-modal="true" aria-label="App update" className="flex flex-col">
        <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
          <h2 className="text-base font-semibold text-gray-100">{title}</h2>
          {!installing && (
            <button
              type="button"
              aria-label="Close"
              onClick={close}
              className="w-8 h-8 shrink-0 flex items-center justify-center rounded-md text-gray-400 hover:bg-gray-800 hover:text-gray-100"
            >
              <XIcon className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="flex flex-col gap-3 px-5 pb-3">{body}</div>
        {actions && <div className="flex items-center justify-end gap-2 px-5 pt-1.5 pb-4">{actions}</div>}
      </div>
    </Modal>
  )
}
