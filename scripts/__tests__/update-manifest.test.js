import { describe, it, expect } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildUpdateManifest, updateAssetName, UPDATE_PLATFORMS } from '../update-manifest.js'

// A fresh object each call: the tests below change copies of it.
const release = () => ({
  tag: 'v0.22.0',
  repo: 'fmonniot/factorio-planner',
  notes: '  Faster solves.\n',
  publishedAt: '2026-12-01T10:00:00Z',
  signatures: {
    'factorio-planner_0.22.0_macos-arm64.app.tar.gz': 'mac-signature\n',
    'factorio-planner_0.22.0_linux-x86_64.AppImage': 'linux-signature\n',
    'factorio-planner_0.22.0_windows-x86_64.msi': 'windows-signature\n',
  },
})

describe('buildUpdateManifest', () => {
  it('lists each platform with its signature and the URL of its asset under the tag', () => {
    expect(buildUpdateManifest(release())).toEqual({
      version: '0.22.0',
      notes: 'Faster solves.',
      pub_date: '2026-12-01T10:00:00Z',
      platforms: {
        'darwin-aarch64': {
          signature: 'mac-signature',
          url: 'https://github.com/fmonniot/factorio-planner/releases/download/v0.22.0/factorio-planner_0.22.0_macos-arm64.app.tar.gz',
        },
        'linux-x86_64': {
          signature: 'linux-signature',
          url: 'https://github.com/fmonniot/factorio-planner/releases/download/v0.22.0/factorio-planner_0.22.0_linux-x86_64.AppImage',
        },
        'windows-x86_64': {
          signature: 'windows-signature',
          url: 'https://github.com/fmonniot/factorio-planner/releases/download/v0.22.0/factorio-planner_0.22.0_windows-x86_64.msi',
        },
      },
    })
  })

  it('drops the milliseconds of the publication date and converts it to UTC', () => {
    expect(buildUpdateManifest({ ...release(), publishedAt: '2026-12-01T12:00:00.250+02:00' }).pub_date).toBe('2026-12-01T10:00:00Z')
  })

  it('accepts a release without a body', () => {
    expect(buildUpdateManifest({ ...release(), notes: null }).notes).toBe('')
  })

  it('has no manifest while a platform lacks its signature, because the updater rejects a partial entry', () => {
    const partial = release()
    delete partial.signatures['factorio-planner_0.22.0_windows-x86_64.msi']
    expect(() => buildUpdateManifest(partial)).toThrow('no signature for factorio-planner_0.22.0_windows-x86_64.msi')
    partial.signatures['factorio-planner_0.22.0_windows-x86_64.msi'] = ' \n'
    expect(() => buildUpdateManifest(partial)).toThrow('no signature for')
  })

  it('refuses a tag that is not a plain version, since pre-releases get no installers', () => {
    expect(() => buildUpdateManifest({ ...release(), tag: 'v0.22.0-rc1' })).toThrow('not a release tag')
    expect(() => buildUpdateManifest({ ...release(), tag: '0.22.0' })).toThrow('not a release tag')
  })

  it('refuses an unreadable publication date', () => {
    expect(() => buildUpdateManifest({ ...release(), publishedAt: 'yesterday' })).toThrow('not a date')
  })

  it('names the assets the way the desktop job uploads them', () => {
    expect(UPDATE_PLATFORMS.map(p => updateAssetName('1.2.3', p))).toEqual([
      'factorio-planner_1.2.3_macos-arm64.app.tar.gz',
      'factorio-planner_1.2.3_linux-x86_64.AppImage',
      'factorio-planner_1.2.3_windows-x86_64.msi',
    ])
  })
})

describe('build-update-manifest.mjs', () => {
  const script = join(import.meta.dirname, '..', 'build-update-manifest.mjs')

  function inputs() {
    const dir = mkdtempSync(join(tmpdir(), 'update-manifest-'))
    const sigs = join(dir, 'sigs')
    mkdirSync(sigs)
    for (const [asset, signature] of Object.entries(release().signatures)) writeFileSync(join(sigs, `${asset}.sig`), signature)
    // The release's other .sig files are read too, and must not matter.
    writeFileSync(join(sigs, 'unrelated.sig'), 'ignored')
    const releaseFile = join(dir, 'release.json')
    writeFileSync(releaseFile, JSON.stringify({ body: 'Faster solves.', publishedAt: '2026-12-01T10:00:00Z' }))
    return { sigs, releaseFile }
  }

  it('prints the manifest from the files the workflow downloads', () => {
    const { sigs, releaseFile } = inputs()
    const out = execFileSync(process.execPath, [script, '--tag', 'v0.22.0', '--repo', 'fmonniot/factorio-planner', '--release', releaseFile, '--sigs', sigs], { encoding: 'utf8' })
    expect(JSON.parse(out)).toEqual(buildUpdateManifest({ ...release(), notes: 'Faster solves.' }))
  })

  it('fails with the reason, and prints nothing, when a signature is missing', () => {
    const { sigs, releaseFile } = inputs()
    const result = spawnSync(process.execPath, [script, '--tag', 'v0.23.0', '--repo', 'fmonniot/factorio-planner', '--release', releaseFile, '--sigs', sigs], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('no signature for factorio-planner_0.23.0_macos-arm64.app.tar.gz')
  })
})
