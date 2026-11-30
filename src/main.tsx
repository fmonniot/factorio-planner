import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { FactoryShell } from './components/factory/FactoryShell.tsx'
import { initAppStatePersistence, openStartPlan } from './store/persistence'
import { loadPersistedUiState, initUiStatePersistence } from './store/uiStore'
import { wireSolver } from './store/solverStore'
import { wireViewer } from './viewer/viewer'
import { wireUpdates } from './desktop/updates'

// Restore previous session. Opening a plan loads its game data set first (see
// persistence.ts), so the first paint shows the plan's loading screen.
loadPersistedUiState()
const cleanupPersistence = initAppStatePersistence()
void openStartPlan()
const cleanupUi = initUiStatePersistence()
const cleanupSolver = wireSolver()
const cleanupViewer = wireViewer()
const cleanupUpdates = wireUpdates()

// Dispose wiring on Vite HMR module replacement (dev-only).
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanupPersistence()
    cleanupUi()
    cleanupSolver()
    cleanupViewer()
    cleanupUpdates()
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FactoryShell />
  </StrictMode>,
)
