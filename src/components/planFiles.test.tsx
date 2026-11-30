import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { savePlanFile } from './planFiles'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

describe('savePlanFile', () => {
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  let click: ReturnType<typeof vi.spyOn>
  let downloads: string[]

  beforeEach(() => {
    invoke.mockReset()
    downloads = []
    URL.createObjectURL = vi.fn(() => 'blob:test')
    URL.revokeObjectURL = vi.fn()
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
  })

  afterEach(() => {
    URL.createObjectURL = original.create
    URL.revokeObjectURL = original.revoke
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('downloads in a browser', async () => {
    expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'ok' })
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(downloads).toEqual(['plan.json'])
    expect(invoke).not.toHaveBeenCalled()
  })

  it('returns an error result when the browser download throws', async () => {
    URL.createObjectURL = vi.fn(() => { throw new Error('no blob') })
    expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'error', message: 'no blob' })
  })

  it('takes the browser path when the global is not what the app writes', async () => {
    vi.stubGlobal('__FACTORIO_PLANNER_DESKTOP__', {})
    expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'ok' })
    expect(downloads).toEqual(['plan.json'])
    expect(invoke).not.toHaveBeenCalled()
  })

  describe('in the desktop app', () => {
    beforeEach(() => { vi.stubGlobal('__FACTORIO_PLANNER_DESKTOP__', { bridge: 'running' }) })

    it('asks the app to save and starts no download', async () => {
      invoke.mockResolvedValue('/home/me/plan.json')
      expect(await savePlanFile('{"a":1}', 'plan.json')).toEqual({ type: 'ok' })
      expect(invoke).toHaveBeenCalledTimes(1)
      expect(invoke).toHaveBeenCalledWith('save_plan_file', { fileName: 'plan.json', contents: '{"a":1}' })
      expect(URL.createObjectURL).not.toHaveBeenCalled()
      expect(click).not.toHaveBeenCalled()
    })

    it('treats a cancelled dialog as success', async () => {
      invoke.mockResolvedValue(null)
      expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'ok' })
    })

    it('passes the app\'s error text through', async () => {
      invoke.mockRejectedValue('Could not write /x: Permission denied')
      expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'error', message: 'Could not write /x: Permission denied' })
    })

    it('uses the message of an Error, and a fallback for anything else', async () => {
      invoke.mockRejectedValueOnce(new Error('boom'))
      expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'error', message: 'boom' })
      invoke.mockRejectedValueOnce(undefined)
      expect(await savePlanFile('{}', 'plan.json')).toEqual({ type: 'error', message: 'The file could not be saved.' })
    })
  })
})
