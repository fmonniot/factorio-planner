import { useState } from 'react'
import { useGameData } from '../../store/gameDataStore'
import { IconButton } from '../IconButton'
import { GraphIcon } from '../icons'
import { BlockGraphModal } from '../lazyModals'

// ---------------------------------------------------------------------------
// BlockGraphButton — top-bar entry point
// ---------------------------------------------------------------------------

export function BlockGraphButton() {
  const gameData = useGameData()
  const [open, setOpen] = useState(false)

  return (
    <>
      <IconButton label="Factory overview" onClick={() => setOpen(true)}>
        <GraphIcon className="w-[17px] h-[17px]" />
      </IconButton>
      {open && <BlockGraphModal gameData={gameData} onClose={() => setOpen(false)} />}
    </>
  )
}
