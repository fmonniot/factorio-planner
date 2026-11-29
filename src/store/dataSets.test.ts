import { describe, it, expect } from 'vitest'
import { dataSetBadge } from './dataSets'

const A1 = 'custom:mine.json#0000000a'
const A2 = 'custom:mine.json#0000000b'
const B = 'custom:other.json#0000000c'

describe('dataSetBadge', () => {
  it('is the label of a bundled data set', () => {
    expect(dataSetBadge('nullius', ['nullius'])).toBe('Nullius')
    expect(dataSetBadge('kompetenz-seablock/', [])).toBe('Seablock')
  })

  it('is the file name of an upload that no other listed upload shares', () => {
    expect(dataSetBadge(A1, [A1, B, 'nullius'])).toBe('mine.json')
  })

  it('adds the fingerprint when two listed uploads share a file name', () => {
    expect(dataSetBadge(A1, [A1, A2])).toBe('mine.json (0000000a)')
    expect(dataSetBadge(A2, [A1, A2])).toBe('mine.json (0000000b)')
  })

  it('does not count the same upload listed twice as a clash', () => {
    expect(dataSetBadge(A1, [A1, A1])).toBe('mine.json')
  })

  it('says Unknown game for a plan with no data set, and ignores null entries in the list', () => {
    expect(dataSetBadge(null, [A1])).toBe('Unknown game')
    expect(dataSetBadge(A1, [null, A1, null])).toBe('mine.json')
  })
})
