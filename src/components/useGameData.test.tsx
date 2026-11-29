import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useGameDataStore, useGameData } from '../store/gameDataStore'
import type { GameData } from '../data/types'

describe('useGameData', () => {
  beforeEach(() => {
    useGameDataStore.setState({ status: { type: 'empty' } })
  })
  afterEach(() => vi.restoreAllMocks())

  it('throws while no game data is loaded: the editor mounts only with a plan and its data set', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useGameData())).toThrow(/no game data loaded/)
  })

  it('returns the loaded game data', () => {
    const gameData = { items: {} } as unknown as GameData
    useGameDataStore.setState({ status: { type: 'loaded', gameData, sourceId: 'test' } })
    expect(renderHook(() => useGameData()).result.current).toBe(gameData)
  })
})
