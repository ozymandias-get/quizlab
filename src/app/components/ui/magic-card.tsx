import { cn } from '@shared/lib/uiUtils'

import React from 'react'

interface MagicCardProps {
  children?: React.ReactNode
  className?: string
}

/**
 * Card surface with a restrained hover highlight.
 *
 * This is the single hover owner for a large card: `surface` at rest, one
 * controlled step to `surface-secondary` plus a stronger hairline on hover.
 * Inner wrappers must stay transparent, otherwise a nested `default` fill is
 * brighter than the outer step in the dark theme and the whole card looks
 * washed out. The transition uses the central duration/easing tokens.
 */
export function MagicCard({ children, className }: MagicCardProps) {
  return (
    <div
      className={cn(
        'group/magic border-border bg-surface relative rounded-xl border',
        'motion-normal ease-standard transition-[background-color,border-color]',
        'hover:border-border-secondary hover:bg-surface-secondary',
        className
      )}
    >
      {children}
    </div>
  )
}
