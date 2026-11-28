import { DockIcon } from '@app/components/ui/dock'
import { cn } from '@shared/lib/uiUtils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@shared/ui/components/primitives'

import type { CSSProperties } from 'react'
import { memo, type ReactNode, useCallback } from 'react'

import { useDockTooltipAlign } from './DockTooltipPlacement'

const DOCK_ICON_BASE = 32
/** Just over the base size: enough to read as a dock, never a jump. */
const DOCK_ICON_HOVER = 35

const ICON_CONTAINER_STYLE: CSSProperties = {
  width: '1.25rem',
  height: '1.25rem'
}

interface FloatingDockIconProps {
  title: string
  children: ReactNode
  id?: string
  onClick: () => void
  /**
   * Toggle-style tools pass their state here (including `false`): a toggle is
   * announced as not pressed, not as an action. Action buttons omit it, so
   * they never gain toggle semantics by accident.
   */
  isActive?: boolean
  /** Action is currently unavailable; keeps the control out of the tab order. */
  disabled?: boolean
  /** Small session signal shown at the icon's trailing corner. */
  status?: 'active' | 'generating' | 'sleeping' | 'attention'
  /** Localized spoken description of `status`; appended to the accessible name. */
  statusLabel?: string
}

const STATUS_FALLBACK_LABELS: Record<NonNullable<FloatingDockIconProps['status']>, string> = {
  active: 'Active',
  generating: 'Generating',
  sleeping: 'Sleeping',
  attention: 'Needs attention'
}

export const FloatingDockIcon = memo(function FloatingDockIcon({
  title,
  children,
  id,
  onClick,
  isActive,
  disabled = false,
  status,
  statusLabel
}: FloatingDockIconProps) {
  const tooltipAlign = useDockTooltipAlign()

  const spokenStatus = statusLabel ?? (status ? STATUS_FALLBACK_LABELS[status] : null)
  const accessibleLabel =
    spokenStatus && !title.includes(spokenStatus) ? `${title}, ${spokenStatus}` : title

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (disabled) return
      if (e.key !== 'Enter' && e.key !== ' ') return
      // Holding the key must not fire the action over and over. The keydown is
      // still swallowed so Space cannot scroll the workspace behind the dock.
      e.preventDefault()
      if (e.repeat) return
      onClick()
    },
    [disabled, onClick]
  )

  return (
    // The tooltip stays enabled on a disabled control on purpose: the title is
    // the only place that explains *why* the action is unavailable (e.g. "Open
    // a PDF to use focus"). Hiding it left the user with a dimmed icon and no
    // reason.
    <Tooltip>
      <TooltipTrigger asChild>
        <DockIcon
          id={id}
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-label={accessibleLabel}
          aria-disabled={disabled || undefined}
          aria-busy={status === 'generating' || undefined}
          aria-current={status === 'active' ? 'true' : undefined}
          aria-pressed={isActive}
          onClick={disabled ? undefined : onClick}
          onKeyDown={handleKeyDown}
          size={DOCK_ICON_BASE}
          magnification={DOCK_ICON_HOVER}
          // Icons sit ~35px apart; a 90px radius made five neighbours breathe
          // together, which reads as the whole rail sliding. Keep the growth
          // local to the hovered icon and its immediate neighbours.
          distance={56}
          className={cn(
            'group focus-visible:ring-focus motion-normal relative shrink-0 rounded-lg ring-1 transition-colors focus-visible:ring-2 focus-visible:outline-none',
            disabled
              ? 'text-muted cursor-not-allowed opacity-50 ring-transparent'
              : isActive
                ? 'bg-default text-foreground ring-border hover:bg-default'
                : 'text-muted hover:bg-default hover:text-foreground hover:ring-border ring-transparent'
          )}
        >
          <div
            className={cn(
              'flex items-center justify-center rounded-md transition-colors',
              isActive ? 'bg-default text-foreground' : 'text-muted group-hover:text-foreground'
            )}
            style={ICON_CONTAINER_STYLE}
          >
            {children}
          </div>
          {status && (
            <span
              aria-hidden
              data-dock-status={status}
              className={cn(
                'ring-border absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-2',
                status === 'generating' && 'bg-warning motion-safe:animate-pulse',
                status === 'attention' && 'bg-warning motion-safe:animate-pulse',
                status === 'active' && 'bg-success',
                status === 'sleeping' && 'bg-border-tertiary'
              )}
            />
          )}
        </DockIcon>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={12}
        align={tooltipAlign}
        className="pointer-events-none"
      >
        {title}
      </TooltipContent>
    </Tooltip>
  )
})
