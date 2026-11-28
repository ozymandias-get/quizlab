import { cn } from '@shared/lib/uiUtils'
import { IconButton, WithTooltip } from '@shared/ui/components/primitives'
import { XIcon } from '@ui/components/Icons'

interface FocusCloseButtonProps extends React.ComponentProps<typeof IconButton> {
  label: string
}

const FocusCloseButton = ({ label, className, ...rest }: FocusCloseButtonProps) => {
  return (
    <div className="flex shrink-0 items-center">
      {/* The visible tooltip names the only exit control in focus mode; the
          aria-label alone left sighted mouse users guessing. */}
      <WithTooltip label={label}>
        <IconButton
          type="button"
          size="default"
          variant="outline"
          aria-label={label}
          className={cn(
            'border-border bg-surface text-muted hover:text-foreground hover:bg-default border',
            className
          )}
          {...rest}
        >
          <XIcon />
        </IconButton>
      </WithTooltip>
    </div>
  )
}

export default FocusCloseButton
