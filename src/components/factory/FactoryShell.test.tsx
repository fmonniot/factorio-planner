import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FactoryShell } from './FactoryShell'
import { usePlansStore } from '../../store/plansStore'
import { useGameDataStore } from '../../store/gameDataStore'
import { makeEmptyBlock, useBlockStore } from '../../store/blockStore'
import type { GameData } from '../../data/types'

vi.mock('./FactorySummary', () => ({ FactorySummary: () => <div data-testid="summary-mock" /> }))
vi.mock('./ProductionTable', () => ({ ProductionTable: () => <div data-testid="table-mock" /> }))

const T0 = '2026-01-01T00:00:00.000Z'
const gameData = { items: {}, recipes: {}, technologies: {} } as unknown as GameData

beforeEach(() => {
  const block = makeEmptyBlock('Factory')
  useBlockStore.setState({ blocks: [block], activeBlockId: block.id, history: {} })
  usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null })
  useGameDataStore.setState({ status: { type: 'empty' } })
})
afterEach(() => usePlansStore.setState({ sourceId: null, plans: [], activePlanId: null, opening: null }))

describe('FactoryShell', () => {
  it('shows the plan library, and no editor tools in the top bar, while no plan is open', () => {
    render(<FactoryShell />)
    expect(screen.getByTestId('plan-library')).toBeInTheDocument()
    expect(screen.queryByTestId('summary-mock')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add block' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All plans' })).toBeInTheDocument()
  })

  it('shows the opening screen while a plan opens', () => {
    usePlansStore.setState({
      plans: [{ id: 'p', name: 'Iron', dataSet: 'nullius', updatedAt: T0 }],
      opening: { type: 'loading', planId: 'p', dataSet: 'nullius' },
    })
    render(<FactoryShell />)
    expect(screen.getByTestId('plan-opening')).toBeInTheDocument()
    expect(screen.queryByTestId('plan-library')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add block' })).not.toBeInTheDocument()
  })

  it('shows the summary, the table and the editor tools with a plan and its game data', () => {
    usePlansStore.setState({
      sourceId: 'nullius',
      activePlanId: 'p',
      plans: [{ id: 'p', name: 'Iron', dataSet: 'nullius', updatedAt: T0 }],
    })
    useGameDataStore.setState({ status: { type: 'loaded', gameData, sourceId: 'nullius' } })
    render(<FactoryShell />)
    expect(screen.getByTestId('summary-mock')).toBeInTheDocument()
    expect(screen.getByTestId('table-mock')).toBeInTheDocument()
    expect(screen.queryByTestId('plan-library')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add block' })).toBeInTheDocument()
  })
})
