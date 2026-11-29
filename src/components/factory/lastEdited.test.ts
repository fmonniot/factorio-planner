import { describe, it, expect } from 'vitest'
import { formatLastEdited } from './lastEdited'

const NOW = new Date('2026-03-10T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const MIN = 60_000
const H = 60 * MIN
const D = 24 * H

describe('formatLastEdited', () => {
  it('says just now under a minute, and for a time in the future', () => {
    expect(formatLastEdited(ago(0), NOW)).toBe('just now')
    expect(formatLastEdited(ago(MIN - 1), NOW)).toBe('just now')
    expect(formatLastEdited(ago(-5 * MIN), NOW)).toBe('just now')
  })

  it('counts minutes under an hour', () => {
    expect(formatLastEdited(ago(MIN), NOW)).toBe('1 min ago')
    expect(formatLastEdited(ago(59 * MIN + 59_000), NOW)).toBe('59 min ago')
  })

  it('counts hours under a day', () => {
    expect(formatLastEdited(ago(H), NOW)).toBe('1 h ago')
    expect(formatLastEdited(ago(24 * H - 1), NOW)).toBe('23 h ago')
  })

  it('counts days under a week', () => {
    expect(formatLastEdited(ago(D), NOW)).toBe('1 d ago')
    expect(formatLastEdited(ago(7 * D - 1), NOW)).toBe('6 d ago')
  })

  it('gives the date from a week on', () => {
    expect(formatLastEdited(ago(7 * D), NOW)).toBe('2026-03-03')
  })

  it('gives nothing for an unparsable date', () => {
    expect(formatLastEdited('not a date', NOW)).toBe('')
  })
})
