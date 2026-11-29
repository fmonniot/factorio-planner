import { usePlansStore, type Opening } from '../../store/plansStore'
import { useGameDataStore } from '../../store/gameDataStore'

export type AppView =
  | { type: 'opening'; opening: Opening }
  | { type: 'library' }
  | { type: 'editor' }

const EDITOR: AppView = { type: 'editor' }
const LIBRARY: AppView = { type: 'library' }

/**
 * Which screen the app shows: the opening screen while a plan opens or cannot,
 * the editor with an open plan whose game data is loaded, else the plan library.
 * Everything that needs game data mounts under the editor view only.
 */
export function useAppView(): AppView {
  const opening = usePlansStore(s => s.opening)
  const hasPlan = usePlansStore(s => s.activePlanId !== null)
  const loaded = useGameDataStore(s => s.status.type === 'loaded')
  if (opening) return { type: 'opening', opening }
  return hasPlan && loaded ? EDITOR : LIBRARY
}
