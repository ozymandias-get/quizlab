import { ToolbarButton } from '@shared/ui/components/primitives'

import { PushPin } from '@phosphor-icons/react'
import { memo } from 'react'

interface AiTabStripPinButtonProps {
  disabled?: boolean
  title: string
  onPin: () => void
}

const AiTabStripPinButton = memo(function AiTabStripPinButton({
  disabled,
  title,
  onPin
}: AiTabStripPinButtonProps) {
  return (
    <div className="flex shrink-0">
      <ToolbarButton
        icon={PushPin}
        disabled={disabled}
        tooltip={title}
        tooltipSide="top"
        tooltipAvoidCollisions={false}
        onClick={onPin}
      />
    </div>
  )
})

export default AiTabStripPinButton
