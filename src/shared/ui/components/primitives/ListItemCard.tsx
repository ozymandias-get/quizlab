import { cn } from '@shared/lib/uiUtils'

import { forwardRef, type HTMLAttributes, memo } from 'react'

interface SurfaceCardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'muted' | 'accent'
  interactive?: boolean
}

const SurfaceCard = forwardRef<HTMLDivElement, SurfaceCardProps>(
  (
    { className = '', children, variant = 'default', interactive: isInteractive = false, ...props },
    ref
  ) => {
    const variantClasses = {
      default: 'border-border bg-surface',
      muted: 'border-border bg-surface-secondary',
      accent: 'border-accent/35 bg-default-soft'
    }

    const interactiveClasses = isInteractive
      ? 'cursor-pointer motion-normal ease-standard transition-[color,background-color] hover:bg-surface-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'
      : ''

    return (
      <div
        ref={ref}
        className={cn('rounded-lg border', variantClasses[variant], interactiveClasses, className)}
        {...props}
      >
        {children}
      </div>
    )
  }
)

SurfaceCard.displayName = 'SurfaceCard'

interface ListItemCardProps extends HTMLAttributes<HTMLDivElement> {
  active?: boolean
  interactive?: boolean
}

const ListItemCardInner = forwardRef<HTMLDivElement, ListItemCardProps>(
  (
    {
      className = '',
      children,
      active: isActive = false,
      interactive: isInteractive = true,
      ...props
    },
    ref
  ) => {
    const activeClasses = isActive
      ? 'border-border bg-surface-secondary text-foreground font-medium'
      : 'text-muted'

    return (
      <SurfaceCard
        ref={ref}
        interactive={isInteractive}
        className={cn('flex flex-col gap-2 p-3', activeClasses, className)}
        {...props}
      >
        {children}
      </SurfaceCard>
    )
  }
)

ListItemCardInner.displayName = 'ListItemCardInner'

export const ListItemCard = memo(ListItemCardInner)
