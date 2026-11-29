import { BlockTabs, AddBlockButton } from '../BlockTabs'
import { HorizonButton } from '../HorizonPicker'
import { BlockGraphButton } from './BlockGraph'
import { TechTreeButton } from '../TechTree'
import { UndoRedoButtons } from './UndoRedoButtons'
import { WorkspaceMenu } from '../WorkspaceMenu'
import { useAppView } from './useAppView'

export function TopBar() {
  // The editor tools need a plan and its game data; the divider goes with them.
  const inEditor = useAppView().type === 'editor'
  return (
    <div data-testid="top-bar" className="shrink-0 bg-gray-900 border-b border-gray-700">
      {/* Single row: block tabs left (tabs sitting on the bottom border), tools and workspace menu right */}
      <div className="flex items-center justify-between gap-2 md:gap-4 px-2 h-11">
        <div className="flex items-center gap-2 min-w-0 self-stretch">
          {inEditor && <BlockTabs />}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {inEditor && (
            <>
              <AddBlockButton />
              <BlockGraphButton />
              <HorizonButton />
              <TechTreeButton />
              <UndoRedoButtons />
            </>
          )}
          {inEditor && <div aria-hidden className="w-px h-5 bg-gray-700 mx-1.5" />}
          <WorkspaceMenu />
        </div>
      </div>
    </div>
  )
}
