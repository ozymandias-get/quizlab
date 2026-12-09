import { Home } from 'lucide-react'

import type { IconButtonSize } from './icon-button'
import { ToolbarButton } from './ToolbarButton'

interface TabStripHomeButtonProps {
  isActive?: boolean
  tooltip: string
  onClick?: () => void
  className?: string
  /** `compact` keeps the crowded AI strip inside a narrow panel. */
  size?: IconButtonSize
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  tooltipAvoidCollisions?: boolean
}

export function TabStripHomeButton({
  isActive,
  tooltip,
  onClick,
  className,
  size = 'default',
  tooltipSide = 'top',
  tooltipAvoidCollisions: shouldTooltipAvoidCollisions = false
}: TabStripHomeButtonProps) {
  return (
    <div className="flex shrink-0">
      <ToolbarButton
        icon={Home}
        isActive={isActive}
        size={size}
        tooltip={tooltip}
        tooltipSide={tooltipSide}
        tooltipAvoidCollisions={shouldTooltipAvoidCollisions}
        onClick={onClick}
        className={className}
      />
    </div>
  )
}
