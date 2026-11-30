import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUpdateServer, localManifest, localPlatformKey, tampered } from '../local-update.js'

describe('localPlatformKey', () => {
  it('names the updater platform of a Mac', () => {
    expect(localPlatformKey('darwin', 'arm64')).toBe('darwin-aarch64')
    expect(localPlatformKey('darwin', 'x64')).toBe('darwin-x86_64')
  })
  it('refuses a system the run is not scripted for, and says which', () => {
    expect(() => localPlatformKey('linux', 'x64')).toThrow('macOS only (this is linux x64)')
  })
})

describe('localManifest', () => {
  it('points the one platform at the bundle and trims the signature', () => {
    expect(localManifest({
      version: '0.0.2', notes: 'Hello', publishedAt: '2026-12-01T10:00:00.123Z', platformKey: 'darwin-aarch64',
      url: 'http://127.0.0.1:8765/bundle.tar.gz', signature: 'abc\n',
    })).toEqual({
      version: '0.0.2', notes: 'Hello', pub_date: '2026-12-01T10:00:00Z',
      platforms: { 'darwin-aarch64': { signature: 'abc', url: 'http://127.0.0.1:8765/bundle.tar.gz' } },
    })
  })
})

describe('tampered', () => {
  it('differs from the original by exactly one byte and leaves the original alone', () => {
    const original = Buffer.from('0123456789')
    const damaged = tampered(original)
    expect(original.toString()).toBe('0123456789')
    expect(damaged.length).toBe(original.length)
    expect([...damaged].filter((byte, i) => byte !== original[i])).toHaveLength(1)
  })
})

describe('createUpdateServer', () => {
  const servers = []
  afterEach(() => { servers.splice(0).forEach(server => server.close()) })

  async function start(options) {
    const dir = mkdtempSync(join(tmpdir(), 'local-update-'))
    const bundlePath = join(dir, 'bundle.bin')
    writeFileSync(bundlePath, 'the bundle')
    const lines = []
    const server = createUpdateServer({ manifest: { version: '0.0.2' }, bundleName: 'update.tar.gz', bundlePath, log: line => lines.push(line), ...options })
    servers.push(server)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${server.address().port}`, lines, bundlePath }
  }

  it('answers the manifest and the bundle, and 404 for the rest', async () => {
    const { base, lines } = await start({})
    const manifest = await fetch(`${base}/latest.json`)
    expect(manifest.status).toBe(200)
    expect(await manifest.json()).toEqual({ version: '0.0.2' })
    const bundle = await fetch(`${base}/update.tar.gz`)
    expect(await bundle.text()).toBe('the bundle')
    expect((await fetch(`${base}/other`)).status).toBe(404)
    expect((await fetch(`${base}/../etc/passwd`)).status).toBe(404)
    expect(lines).toEqual(['GET /latest.json -> 200', 'GET /update.tar.gz -> 200', 'GET /other -> 404', 'GET /etc/passwd -> 404'])
  })

  it('serves the bundle damaged when asked to', async () => {
    const { base } = await start({ tamper: true })
    const bytes = Buffer.from(await (await fetch(`${base}/update.tar.gz`)).arrayBuffer())
    expect(bytes.equals(Buffer.from('the bundle'))).toBe(false)
    expect(bytes.length).toBe('the bundle'.length)
  })

  it('reads the bundle when asked, so a rebuilt one is served at once', async () => {
    const { base, bundlePath } = await start({})
    writeFileSync(bundlePath, 'rebuilt')
    expect(await (await fetch(`${base}/update.tar.gz`)).text()).toBe('rebuilt')
  })
})
