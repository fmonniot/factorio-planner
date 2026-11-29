import { TopBar } from './TopBar'
import { FactorySummary } from './FactorySummary'
import { ProductionTable } from './ProductionTable'
import { TooltipLayer } from '../TooltipLayer'
import { OpeningScreen } from './OpeningScreen'
import { useUndoShortcuts } from './useUndoShortcuts'
import { PlanLibrary } from './PlanLibrary'
import { useAppView } from './useAppView'

export function FactoryShell() {
  useUndoShortcuts()
  const view = useAppView()
  return (
    <div className="relative h-dvh flex flex-col bg-gray-950 text-gray-100 overflow-hidden">
      <TopBar />
      <main className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {view.type === 'opening' && <OpeningScreen opening={view.opening} />}
        {view.type === 'library' && <PlanLibrary />}
        {view.type === 'editor' && (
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
