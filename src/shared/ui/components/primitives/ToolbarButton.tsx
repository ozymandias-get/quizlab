import { cn } from '@shared/lib/uiUtils'

import { ToggleButton } from '@heroui/react'
import { type ElementType, forwardRef } from 'react'

import { IconButton, type IconButtonSize } from './icon-button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

interface ToolbarButtonProps {
  onClick?: () => void
  icon: ElementType
  tooltip?: string
  /**
   * Real pressed state. Omit it for one-shot actions (reload, pin, overflow):
   * those stay plain buttons instead of pretending to be toggles.
   */
  isActive?: boolean
  className?: string
  disabled?: boolean
  /** Control size contract: `compact` = 28px (dense toolbars), `default` = 32px. */
  size?: IconButtonSize
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  tooltipAvoidCollisions?: boolean
}

export const ToolbarButton = forwardRef<HTMLButtonElement, ToolbarButtonProps>(
  (
    {
      onClick,
      icon: Icon,
      tooltip,
      isActive,
      className,
      disabled: isDisabled = false,
      size = 'default',
      tooltipSide,
      tooltipAvoidCollisions: shouldTooltipAvoidCollisions
    },
    ref
  ) => {
    const isToggle = isActive !== undefined
    const controlSize = size === 'compact' ? 'size-7 md:size-7' : 'size-8 md:size-8'

    const content = isToggle ? (
      <ToggleButton
        ref={ref}
        isIconOnly
        isSelected={isActive}
        isDisabled={isDisabled}
        variant={isActive ? 'default' : 'ghost'}
        onChange={() => onClick?.()}
        aria-label={tooltip}
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-md p-0 [&>svg]:m-0',
          controlSize,
          !isActive && 'text-muted hover:text-foreground',
          className
        )}
      >
        <Icon className="size-4" />
      </ToggleButton>
    ) : (
      <IconButton
        ref={ref}
        type="button"
        size={size}
        variant="ghost"
        onClick={onClick}
        disabled={isDisabled}
        aria-label={tooltip}
        className={cn('text-muted hover:text-foreground', className)}
      >
        <Icon className="size-4" />
      </IconButton>
    )

    if (!tooltip) return content

    return (
      <Tooltip disabled={isDisabled}>
        <TooltipTrigger asChild>{content}</TooltipTrigger>
        <TooltipContent side={tooltipSide} shouldFlip={shouldTooltipAvoidCollisions}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
    )
  }
)

ToolbarButton.displayName = 'ToolbarButton'
