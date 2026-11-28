import { cn } from '@shared/lib/uiUtils'

import type { CSSProperties, ReactNode } from 'react'

interface BlurFadeProps {
  children: ReactNode
  className?: string
  delay?: number
  duration?: number
  offset?: number
  direction?: 'up' | 'down' | 'left' | 'right'
  inView?: boolean
  inViewMargin?: string
  blur?: string
  [key: string]: unknown
}

/**
 * Mount reveal for cards and list rows.
 *
 * This used to be a Motion component that animated `filter: blur()` plus a
 * transform. Filter animation re-rasterises the whole element on every frame,
 * and several of these mount at once on the AI home grid. The reveal is now a
 * single CSS animation of `opacity` + a 4px offset, staggered with a delay.
 *
 * `direction`, `offset`, `blur`, `inView` and the remaining Motion props are
 * accepted for call-site compatibility but intentionally ignored: the reveal no
 * longer changes layout or rasterisation cost per direction.
 */
export function BlurFade({
  children,
  className,
  delay = 0,
  duration = 0.3,
  ...rest
}: BlurFadeProps) {
  const { variant, inView, inViewMargin, direction, offset, blur, ...domProps } = rest as Record<
    string,
    unknown
  >
  void variant
  void inView
  void inViewMargin
  void direction
  void offset
  void blur

  void domProps

  return (
    <div
      className={cn('animate-surface-in', className)}
      style={
        {
          animationDelay: `${delay}s`,
          animationDuration: `${duration}s`
        } as CSSProperties
      }
    >
      {children}
    </div>
  )
}
