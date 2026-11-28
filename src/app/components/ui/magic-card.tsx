import { cn } from '@shared/lib/uiUtils'

import React from 'react'

interface MagicCardProps {
  children?: React.ReactNode
  className?: string
}

/**
 * Card surface with a restrained hover highlight.
 *
 * The previous implementation tracked the pointer with Motion values and painted
 * a 200px radial gradient that followed the cursor (plus an optional orb glow).
 * It was a landing-page effect in a reading app: a full-card repaint on every
 * pointer move, and the strongest visual element in the workspace. The surface
 * is now the theme's card fill with a single hover border. The old gradient /
 * glow props were already ignored, so they and their hardcoded dark-zinc values
 * are gone instead of being carried as a compatibility surface.
 */
export function MagicCard({ children, className }: MagicCardProps) {
  return (
    <div
      className={cn(
        'group/magic border-border bg-surface relative rounded-xl border',
        'motion-normal transition-[border-color,background-color]',
        'hover:border-border-secondary hover:bg-surface-secondary',
        className
      )}
    >
      {children}
    </div>
  )
}
