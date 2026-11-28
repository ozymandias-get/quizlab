import { cn } from '@shared/lib/uiUtils'

import React from 'react'

interface MagicCardBaseProps {
  children?: React.ReactNode
  className?: string
  gradientSize?: number
  gradientFrom?: string
  gradientTo?: string
}

interface MagicCardGradientProps extends MagicCardBaseProps {
  mode?: 'gradient'
  gradientColor?: string
  gradientOpacity?: number
  glowFrom?: never
  glowTo?: never
  glowAngle?: never
  glowSize?: never
  glowBlur?: never
  glowOpacity?: never
}

interface MagicCardOrbProps extends MagicCardBaseProps {
  mode: 'orb'
  glowFrom?: string
  glowTo?: string
  glowAngle?: number
  glowSize?: number
  glowBlur?: number
  glowOpacity?: number
  gradientColor?: never
  gradientOpacity?: never
}

type MagicCardProps = MagicCardGradientProps | MagicCardOrbProps

/**
 * Card surface with a restrained hover highlight.
 *
 * The previous implementation tracked the pointer with Motion values and painted
 * a 200px radial gradient that followed the cursor (plus an optional orb glow).
 * It was a landing-page effect in a reading app: a full-card repaint on every
 * pointer move, and the strongest visual element in the workspace. The surface
 * is now the theme's card fill with a single hover border, and the gradient
 * props are accepted but ignored for call-site compatibility.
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
