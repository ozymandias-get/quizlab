import { cn } from '@shared/lib/uiUtils'

import type { CSSProperties, ReactNode } from 'react'

interface BlurFadeProps {
  children: ReactNode
  className?: string
  /** Stagger offset in seconds. Zeroed by the global reduced-motion rule. */
  delay?: number
  /** Override for the mount reveal in seconds. Defaults to `--duration-normal`. */
  duration?: number
}

/**
 * Mount reveal for cards and list rows.
 *
 * The component kept its historical name, but there is no blur and no Motion
 * left in it: the reveal is one CSS animation of `opacity` plus a 4px offset
 * (`animate-surface-in`), staggered with a delay. Filter animation used to
 * re-rasterise every frame on large surfaces, and this component mounted many
 * of them at once on the AI home grid.
 *
 * Only the two presentation knobs call sites actually use are part of the
 * contract. The old Motion props (`offset`, `blur`, `direction`, `inView`,
 * `inViewMargin`, `variant`) were accepted and ignored, so callers could
 * describe an animation that never ran; they are gone instead of documented as
 * compatibility surface.
 */
export function BlurFade({ children, className, delay = 0, duration }: BlurFadeProps) {
  return (
    <div
      className={cn('animate-surface-in', className)}
      style={
        {
          animationDelay: `${delay}s`,
          ...(duration !== undefined && { animationDuration: `${duration}s` })
        } as CSSProperties
      }
    >
      {children}
    </div>
  )
}
