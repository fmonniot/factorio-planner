import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAppView } from './useAppView'
import { usePlansStore } from '../../store/plansStore'
import { useGameDataStore } from '../../store/gameDataStore'
import type { GameData } from '../../data/types'

const loaded = () => useGameDataStore.setState({ status: { type: 'loaded', gameData: { items: {} } as unknown as GameData, sourceId: 'nullius' } })

beforeEach(() => {
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
  useGameDataStore.setState({ status: { type: 'empty' } })
})
afterEach(() => usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null }))

describe('useAppView', () => {
  it('is the library with no plan open, even with game data loaded', () => {
    loaded()
    expect(renderHook(() => useAppView()).result.current).toEqual({ type: 'library' })
  })

  it('is the library while an open plan has no loaded game data', () => {
    usePlansStore.setState({ activePlanId: 'p', sourceId: 'nullius' })
    expect(renderHook(() => useAppView()).result.current).toEqual({ type: 'library' })
  })

  it('is the editor only with a plan and loaded game data', () => {
    usePlansStore.setState({ activePlanId: 'p', sourceId: 'nullius' })
    loaded()
    expect(renderHook(() => useAppView()).result.current).toEqual({ type: 'editor' })
  })

  it('shows the opening screen over everything while a plan opens', () => {
    loaded()
    const opening = { type: 'loading' as const, planId: 'p', dataSet: 'nullius' }
    usePlansStore.setState({ activePlanId: 'p', sourceId: 'nullius', opening })
    expect(renderHook(() => useAppView()).result.current).toEqual({ type: 'opening', opening })
  })

  it('follows the stores and keeps its object stable between renders', () => {
    const { result, rerender } = renderHook(() => useAppView())
    expect(result.current.type).toBe('library')
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    act(() => { usePlansStore.setState({ activePlanId: 'p', sourceId: 'nullius' }); loaded() })
    expect(result.current.type).toBe('editor')
  })
})
