import { cn } from '@shared/lib/uiUtils'

import { type ElementType, forwardRef } from 'react'

import { IconButton, type IconButtonSize } from './icon-button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

interface ToolbarButtonProps {
  onClick?: () => void
  icon: ElementType
  tooltip?: string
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
      isActive = false,
      className,
      disabled = false,
      size = 'default',
      tooltipSide,
      tooltipAvoidCollisions
    },
    ref
  ) => {
    const content = (
      <IconButton
        ref={ref}
        type="button"
        size={size}
        variant={isActive ? 'secondary' : 'ghost'}
        onClick={onClick}
        disabled={disabled}
        aria-label={tooltip}
        aria-pressed={isActive || undefined}
        className={cn(
          isActive && 'bg-default text-foreground',
          'text-muted hover:text-foreground',
          className
        )}
      >
        <Icon className="size-4" />
      </IconButton>
    )

    if (!tooltip) return content

    return (
      <Tooltip disabled={disabled}>
        <TooltipTrigger asChild>{content}</TooltipTrigger>
        <TooltipContent side={tooltipSide} avoidCollisions={tooltipAvoidCollisions}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
    )
  }
)

ToolbarButton.displayName = 'ToolbarButton'
