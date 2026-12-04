import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { crateVersion, majorMinor, npmVersion, tauriVersionProblems } from '../tauri-versions.js'

// Fresh objects each call: nothing is shared between tests.
const cargoLock = (tauri = '2.13.0') =>
  `[[package]]\nname = "tauri-build"\nversion = "9.9.9"\n\n[[package]]\nname = "tauri"\nversion = "${tauri}"\n`
const packageLock = (api = '2.13.0', cli = '2.13.0') => ({
  packages: {
    'node_modules/@tauri-apps/api': { version: api },
    'node_modules/@tauri-apps/cli': { version: cli },
  },
})

describe('tauri version alignment', () => {
  it('reads major.minor and ignores the patch', () => {
    expect(majorMinor('2.13.7')).toBe('2.13')
    expect(majorMinor('not a version')).toBeUndefined()
  })

  it('finds the tauri crate and not another crate that starts with its name', () => {
    expect(crateVersion(cargoLock('2.12.7'))).toBe('2.12.7')
    expect(crateVersion('[[package]]\nname = "tauri-build"\nversion = "2.7.6"\n')).toBeUndefined()
  })

  it('finds an npm package in the lockfile', () => {
    expect(npmVersion(packageLock('2.13.0'), '@tauri-apps/api')).toBe('2.13.0')
    expect(npmVersion({}, '@tauri-apps/api')).toBeUndefined()
  })

  it('accepts the same major.minor with different patches', () => {
    expect(tauriVersionProblems(cargoLock('2.13.3'), packageLock('2.13.0', '2.13.1'))).toEqual([])
  })

  it('names the npm package that is ahead of the crate (the failure that broke a release build)', () => {
    const problems = tauriVersionProblems(cargoLock('2.12.7'), packageLock('2.13.0', '2.13.0'))
    expect(problems).toHaveLength(2)
    expect(problems[0]).toContain('@tauri-apps/api 2.13.0')
    expect(problems[0]).toContain('crate 2.12.7')
    expect(problems[1]).toContain('@tauri-apps/cli')
  })

  it('reports a package missing from either lockfile', () => {
    expect(tauriVersionProblems('', packageLock())).toEqual(['src-tauri/Cargo.lock has no `tauri` package'])
    expect(tauriVersionProblems(cargoLock(), { packages: {} })).toHaveLength(2)
  })

  it('holds for the lockfiles in this repository', () => {
    const root = new URL('../../', import.meta.url)
    const cargo = readFileSync(new URL('src-tauri/Cargo.lock', root), 'utf8')
    const npm = JSON.parse(readFileSync(new URL('package-lock.json', root), 'utf8'))
    expect(tauriVersionProblems(cargo, npm)).toEqual([])
  })
})
