import { cn } from '@shared/lib/uiUtils'
import { IconButton } from '@shared/ui/components/primitives'
import { XIcon } from '@ui/components/Icons'

interface FocusCloseButtonProps extends React.ComponentProps<typeof IconButton> {
  label: string
}

const FocusCloseButton = ({ label, className, ...rest }: FocusCloseButtonProps) => {
  return (
    <div className="flex shrink-0 items-center">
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
    </div>
  )
}

export default FocusCloseButton
