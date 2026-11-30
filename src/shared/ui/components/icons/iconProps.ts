import type { CSSProperties } from 'react'

/**
 * Props shared by the hand-drawn AI provider and brand SVGs.
 *
 * General application icons use Phosphor directly; these marks stay custom so
 * provider logos keep their exact brand geometry and colour.
 */
export interface IconProps {
  className?: string
  /** Brand art that is drawn with strokes can tune its own line weight. */
  strokeWidth?: number | string
  style?: CSSProperties
}
