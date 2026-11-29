/** Hand `json` to the browser as a file download named `fileName`. */
export function downloadPlanFile(json: string, fileName: string): void {
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  // Not revoked at once: WebKit (the desktop app on macOS and Linux) decides on the download asynchronously and reads
  // the blob after `click()` returns, so an immediate revoke can save nothing. A minute is far longer than that takes.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
