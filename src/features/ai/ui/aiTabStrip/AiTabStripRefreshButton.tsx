import { ToolbarButton } from '@shared/ui/components/primitives'

import { ArrowsClockwise } from '@phosphor-icons/react'
import { memo } from 'react'

interface AiTabStripRefreshButtonProps {
  disabled?: boolean
  title: string
  onRefresh: () => void
}

const AiTabStripRefreshButton = memo(function AiTabStripRefreshButton({
  disabled,
  title,
  onRefresh
}: AiTabStripRefreshButtonProps) {
  return (
    <div className="flex shrink-0">
      <ToolbarButton
        icon={ArrowsClockwise}
        disabled={disabled}
        tooltip={title}
        tooltipSide="top"
        tooltipAvoidCollisions={false}
        onClick={onRefresh}
      />
    </div>
  )
})

export default AiTabStripRefreshButton
