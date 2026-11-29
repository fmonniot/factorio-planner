import { TopBar } from './TopBar'
import { FactorySummary } from './FactorySummary'
import { ProductionTable } from './ProductionTable'
import { TooltipLayer } from '../TooltipLayer'
import { OpeningScreen } from './OpeningScreen'
import { useUndoShortcuts } from './useUndoShortcuts'
import { usePlansStore } from '../../store/plansStore'

export function FactoryShell() {
  useUndoShortcuts()
  const opening = usePlansStore(s => s.opening)
  return (
    <div className="relative h-dvh flex flex-col bg-gray-950 text-gray-100 overflow-hidden">
      <TopBar />
      <main className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {opening ? <OpeningScreen opening={opening} /> : (
          <>
            <FactorySummary />
            <ProductionTable />
          </>
        )}
      </main>
      <TooltipLayer />
    </div>
  )
}
