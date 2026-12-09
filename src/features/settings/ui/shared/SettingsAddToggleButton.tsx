import { Button } from '@shared/ui/components/primitives'

import { Plus, X } from 'lucide-react'
import { memo } from 'react'

interface SettingsAddToggleButtonProps {
  expanded: boolean
  addLabel: string
  cancelLabel: string
  onToggle: () => void
}

function SettingsAddToggleButton({
  expanded: isExpanded,
  addLabel,
  cancelLabel,
  onToggle
}: SettingsAddToggleButtonProps) {
  return (
    <Button type="button" onClick={onToggle} variant="outline" size="sm" className="gap-1.5">
      {isExpanded ? (
        <>
          <X className="h-3.5 w-3.5" />
          <span>{cancelLabel}</span>
        </>
      ) : (
        <>
          <Plus className="h-3.5 w-3.5" />
          <span>{addLabel}</span>
        </>
      )}
    </Button>
  )
}

export default memo(SettingsAddToggleButton)
