import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MachineCell } from './MachineCell'
import { useBlockStore, makeEmptyBlock } from '../../store/blockStore'
import { useGameDataStore } from '../../store/gameDataStore'
import type { GameData, GameRecipeNode } from '../../data/types'

const machine = (id: string, name: string, craftingSpeed: number, craftingCategories = ['crafting']) => ({
  id, name, type: 'assembling-machine', craftingSpeed, energyUsageKw: 75, energyType: 'electric', drainKw: 0,
  moduleSlots: 2, allowedEffects: ['speed'], craftingCategories, iconPath: '', hidden: false,
})

const gameData = {
  factorioVersion: '2.0.0', modSet: {}, items: {}, modules: {}, beacons: {}, technologies: {}, startingRecipes: [],
  itemGroups: {}, itemSubgroups: {},
  recipes: {
    plate: {
      id: 'plate', name: 'Plate', hidden: false, category: 'crafting', craftingTime: 1, ingredients: [],
      products: [{ itemId: 'plate', type: 'item', amount: 1 }], madeIn: [], allowProductivity: false, subgroup: '', order: '',
    },
    circuit: {
      id: 'circuit', name: 'Circuit', hidden: false, category: 'crafting', additionalCategories: ['electronics'], craftingTime: 1,
      ingredients: [], products: [{ itemId: 'circuit', type: 'item', amount: 1 }], madeIn: [], allowProductivity: false, subgroup: '', order: '',
    },
  },
  machines: {
    am1: machine('am1', 'Assembler 1', 0.5, ['crafting', 'electronics']),
    am2: machine('am2', 'Assembler 2', 0.75),
    elec: machine('elec', 'Electronics machine', 2, ['electronics']),
  },
  defaultMachines: { crafting: 'am1' },
} as unknown as GameData

beforeEach(() => {
  useGameDataStore.setState({ status: { type: 'loaded', gameData, sourceId: 'test' } })
  const block = makeEmptyBlock('T')
  const node: GameRecipeNode = { kind: 'game-recipe', id: 'n1', recipeId: 'plate', modules: [], byproductPolicy: {} }
  useBlockStore.setState({ blocks: [{ ...block, rootPlan: { ...block.rootPlan, nodes: [node] } }], activeBlockId: block.id, history: {}, horizonTechnologyIds: [] })
})

describe('MachineCell', () => {
  function renderCell() {
    return render(
      <MachineCell nodeId="n1" recipeId="plate" recipeCategory="crafting" machineId={undefined} machineCountCeil={3} gameData={gameData} />,
    )
  }

  it('opens the machine picker under the chip, listing icon, name and speed', () => {
    renderCell()
    expect(screen.queryByTestId('picker')).toBeNull()
    fireEvent.click(screen.getByTestId('machine-chip'))
    expect(screen.getAllByTestId('machine-option').map(o => o.getAttribute('data-machine-id'))).toEqual(['am1', 'am2'])
    expect(screen.getByText('speed 0.75')).toBeInTheDocument()
  })

  it('names the chip as its tooltip and has no native title', () => {
    renderCell()
    const chip = screen.getByTestId('machine-chip')
    expect(chip).toHaveAttribute('aria-label', 'Assembler 1')
    expect(chip).toHaveAttribute('data-tip', '')
    expect(chip).not.toHaveAttribute('title')
  })

  it('changes the machine type of the row and closes', () => {
    renderCell()
    fireEvent.click(screen.getByTestId('machine-chip'))
    fireEvent.click(screen.getByText('Assembler 2'))
    const node = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
    expect(node.kind === 'game-recipe' && node.machineId).toBe('am2')
    expect(screen.queryByTestId('picker')).toBeNull()
  })

  it('closes on Esc and on a press away, leaving the machine alone', () => {
    renderCell()
    fireEvent.click(screen.getByTestId('machine-chip'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByTestId('picker')).toBeNull()
    fireEvent.click(screen.getByTestId('machine-chip'))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByTestId('picker')).toBeNull()
    const node = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
    expect(node.kind === 'game-recipe' && node.machineId).toBeUndefined()
  })

  describe('with an additional crafting category', () => {
    function renderCircuit() {
      const node: GameRecipeNode = { kind: 'game-recipe', id: 'n1', recipeId: 'circuit', modules: [], byproductPolicy: {} }
      const block = useBlockStore.getState().blocks[0]
      useBlockStore.setState({ blocks: [{ ...block, rootPlan: { ...block.rootPlan, nodes: [node] } }] })
      render(<MachineCell nodeId="n1" recipeId="circuit" recipeCategory="crafting" machineId={undefined} machineCountCeil={3} gameData={gameData} />)
      fireEvent.click(screen.getByTestId('machine-chip'))
    }

    it('lists the machines of the additional category and offers Make default only for the primary one', () => {
      renderCircuit()
      expect(screen.getAllByTestId('machine-option').map(o => o.getAttribute('data-machine-id'))).toEqual(['am1', 'am2', 'elec'])
      expect(screen.getByTestId('default-machine-badge')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Make Assembler 2/ })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Make Electronics machine/ })).toBeNull()
      const rowOf = (id: string) => screen.getAllByTestId('machine-option').find(o => o.getAttribute('data-machine-id') === id)!.parentElement!
      expect(within(rowOf('elec')).getByTestId('row-only-label')).toBeInTheDocument()
      expect(within(rowOf('am1')).queryByTestId('row-only-label')).toBeNull()
      expect(within(rowOf('am2')).queryByTestId('row-only-label')).toBeNull()
    })

    it('sets the machine of the row to one that only crafts the additional category', () => {
      renderCircuit()
      fireEvent.click(screen.getByText('Electronics machine'))
      const node = useBlockStore.getState().blocks[0].rootPlan.nodes[0]
      expect(node.kind === 'game-recipe' && node.machineId).toBe('elec')
    })
  })
})
