/**
 * local-update.js
 *
 * What the manual update run needs from a local update server (see scripts/try-update.mjs and the Self-update paragraph of
 * spec/tech-stack.md): the updater's platform key for this machine, a `latest.json` that points at a bundle on loopback, and
 * the server itself. Plain HTTP on 127.0.0.1 only works for a debug build of the app, which is the only kind that reads
 * FACTORIO_PLANNER_UPDATE_URL.
 */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

/** The key the updater looks this machine up under in `latest.json`. Only macOS is scripted. */
export function localPlatformKey(platform, arch) {
  if (platform === 'darwin' && arch === 'arm64') return 'darwin-aarch64'
  if (platform === 'darwin' && arch === 'x64') return 'darwin-x86_64'
  throw new Error(`the manual update run is scripted for macOS only (this is ${platform} ${arch})`)
}

/** A `latest.json` with one platform, whose bundle is served at `url`. */
export function localManifest({ version, notes, publishedAt, platformKey, url, signature }) {
  return {
    version,
    notes,
    pub_date: new Date(publishedAt).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    platforms: { [platformKey]: { signature: signature.trim(), url } },
  }
}

/** The bundle with one byte of its middle flipped: the signature no longer matches it. */
export function tampered(bytes) {
  const copy = Buffer.from(bytes)
  copy[Math.floor(copy.length / 2)] ^= 0xff
  return copy
}

/**
 * The server: `/latest.json` answers `manifest`, `/<bundleName>` answers the bundle's bytes (read when asked, so a rebuilt
 * bundle is served without a restart), anything else 404. `tamper` serves the bundle damaged. `log` gets one line per request.
 */
export function createUpdateServer({ manifest, bundleName, bundlePath, tamper = false, log = () => {} }) {
  return createServer((request, response) => {
    const send = (status, type, body) => {
      log(`${request.method} ${request.url} -> ${status}`)
      response.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) })
      response.end(request.method === 'HEAD' ? undefined : body)
    }
    const path = (request.url ?? '').split('?')[0]
    if (path === '/latest.json') return send(200, 'application/json', JSON.stringify(manifest, null, 2))
    if (path === `/${bundleName}`) {
      const bytes = readFileSync(bundlePath)
      return send(200, 'application/octet-stream', tamper ? tampered(bytes) : bytes)
    }
    return send(404, 'text/plain', 'not found')
  })
}
