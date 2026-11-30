import type { AiPlatform } from '@shared-core/types'

import { getAiIcon } from '@ui/components/Icons'

import { DotsSixVertical } from '@phosphor-icons/react'
import { memo } from 'react'

import SettingsToggleSwitch from './shared/SettingsToggleSwitch'

const ROW_BASE =
  'motion-normal ease-standard flex flex-1 cursor-pointer items-center justify-between rounded-xl border p-3 transition-colors'
const ROW_ACTIVE = 'border-border-secondary bg-surface-secondary'
const ROW_IDLE =
  'border-border bg-transparent hover:bg-surface-secondary hover:border-border-secondary'

interface BottomBarModelRowProps {
  modelId: string
  site: AiPlatform
  displayName: string
  isVisible: boolean
  onToggle: (modelId: string) => void
}

/**
 * One model row inside the bottom-bar order list.
 *
 * The row is memoised and receives a stable `onToggle`, so flipping one switch
 * does not re-render every other switch in the list. The parent owns ordering:
 * pointer drag on the row and the arrow buttons both write the same persisted
 * model order, so the grip is an affordance, not a second reorder path.
 */
const BottomBarModelRow = memo(function BottomBarModelRow({
  modelId,
  site,
  displayName,
  isVisible,
  onToggle
}: BottomBarModelRowProps) {
  return (
    <div
      role="group"
      aria-label={displayName}
      className={`${ROW_BASE} ${isVisible ? ROW_ACTIVE : ROW_IDLE}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <DotsSixVertical
          aria-hidden
          className="text-muted group-hover:text-foreground/70 h-4 w-4 shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:opacity-100"
        />
        <div className="flex size-5 shrink-0 items-center justify-center">
          {getAiIcon(site.icon || modelId) || (
            <span className="text-muted text-ql-12 font-semibold">{displayName.charAt(0)}</span>
          )}
        </div>
        <span className="text-foreground text-ql-12 min-w-0 cursor-pointer truncate font-medium">
          {displayName}
        </span>
      </div>
      <span role="presentation" onClick={(event) => event.stopPropagation()}>
        <SettingsToggleSwitch
          aria-label={displayName}
          checked={isVisible}
          onChange={() => onToggle(modelId)}
          size="sm"
        />
      </span>
    </div>
  )
})

export default BottomBarModelRow
