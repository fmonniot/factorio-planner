import { readDesktopHost } from '../viewer/desktop'

export type SaveResult = { type: 'ok' } | { type: 'error'; message: string }

/** Hand `json` to the browser as a file download named `fileName`. */
function downloadInBrowser(json: string, fileName: string): void {
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  // Not revoked at once: WebKit decides on the download asynchronously and reads the blob after `click()` returns, so an
  // immediate revoke can save nothing. A minute is far longer than that takes.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Save `json` as a file named `fileName`: a browser download, or in the desktop app the native "Save as" dialog (the app's
 * `save_plan_file` command, which also writes the file). Cancelling the dialog is a success that saves nothing.
 */
export async function savePlanFile(json: string, fileName: string): Promise<SaveResult> {
  try {
    if (readDesktopHost() === undefined) {
      downloadInBrowser(json, fileName)
      return { type: 'ok' }
    }
    // Imported on demand so that a browser never loads it.
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke<string | null>('save_plan_file', { fileName, contents: json })
    return { type: 'ok' }
  } catch (e) {
    return { type: 'error', message: typeof e === 'string' ? e : e instanceof Error ? e.message : 'The file could not be saved.' }
  }
}
