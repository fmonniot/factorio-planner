import { createPlanFor } from '../../store/persistence'
import { DataSetChoice } from '../DataSetChoice'

/**
 * What the production table shows on a first visit, when there is no plan and no game data: the games to start a plan
 * for. A pick creates "Plan 1" for it and opens it.
 */
export function DataSetPicker() {
  return (
    <div className="flex flex-1 min-h-0 min-w-0 bg-gray-900">
      <div className="flex flex-col flex-1 min-h-0 min-w-0 bg-gray-900 items-center justify-center gap-4 px-4 text-center">
        <div className="flex flex-col items-center gap-1">
          <h2 className="text-sm text-gray-300">Load game data to begin</h2>
          <p className="text-xs text-gray-400">Choose the game data set your factory is built on.</p>
        </div>
        <DataSetChoice onPick={id => void createPlanFor(id)} onUploaded={id => void createPlanFor(id, { reload: true })} />
      </div>
    </div>
  )
}
