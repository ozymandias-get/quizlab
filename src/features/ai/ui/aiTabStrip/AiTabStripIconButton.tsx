import { ToolbarButton } from '@shared/ui/components/primitives'

import { type ElementType, memo } from 'react'

interface AiTabStripIconButtonProps {
  disabled?: boolean
  icon: ElementType
  title: string
  onClick: () => void
}

const AiTabStripIconButton = memo(function AiTabStripIconButton({
  disabled: isDisabled,
  icon,
  title,
  onClick
}: AiTabStripIconButtonProps) {
  return (
    <div className="flex shrink-0">
      <ToolbarButton
        icon={icon}
        disabled={isDisabled}
        size="compact"
        tooltip={title}
        tooltipSide="top"
        tooltipAvoidCollisions={false}
        onClick={onClick}
      />
    </div>
  )
})

export default AiTabStripIconButton
