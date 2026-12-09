import type { AiViewBounds } from '@shared-core/types/aiView'

/**
 * Pure measurement helpers for the AI view host: turn the placeholder's DOM
 * rectangle (plus the clipping panel's corner radius) into the integer bounds
 * shipped to the main process, and decide when two snapshots are the same
 * message. No React state lives here; `useAiViewHost` owns publishing.
 */

export interface HostSnapshot {
  bounds: AiViewBounds
  visible: boolean
}

/**
 * Pixels the native view can be placed at.
 *
 * Both edges of each axis are rounded, and the size is derived from them, rather
 * than rounding origin and size independently: at fractional layout positions
 * (125% scaling, a window resized to an odd width) `round(left) + round(width)`
 * lands up to a pixel away from `round(right)`, so the right and bottom edges
 * drift from the DOM box by a pixel that the top and left edges do not have.
 * Deriving the size from the rounded boundaries keeps the rectangle exactly
 * between them, so neither edge can accumulate the error.
 *
 * Everything here is an integer because `View.setBounds` takes integer
 * device-independent pixels; the corner radius is separately measured and
 * already integer (see `resolveClipRadius`).
 */
export function toBounds(rect: DOMRect, borderRadius: number): AiViewBounds {
  const x = Math.max(0, Math.round(rect.left))
  const y = Math.max(0, Math.round(rect.top))
  return {
    x,
    y,
    width: Math.max(0, Math.round(rect.right) - x),
    height: Math.max(0, Math.round(rect.bottom) - y),
    borderRadius
  }
}

/**
 * Finds the corner radius the panel clips its content to.
 *
 * The host placeholder is a plain flex child, so it has no radius of its own —
 * the rounding belongs to the panel that wraps it (`overflow: hidden` plus a
 * `border-radius`). A native view is composited above the DOM and cannot inherit
 * that, so the value has to be measured and shipped across.
 *
 * Two details decide whether the corner actually lines up:
 *
 * 1. Per-corner inner radius. The panel's border width is subtracted because the
 *    host sits inside the border box: a 16px radius around a 1px border leaves
 *    the content corner at 15px. Every corner is measured, not just the top-left
 *    one, because `setBorderRadius` is uniform — the *smallest* inner corner is
 *    the only value that cannot paint over any of them. A panel that only rounds
 *    its top edge therefore yields 0, which is square and safe, instead of
 *    over-clipping the bottom.
 * 2. An integer. Electron's `View.setBorderRadius` is declared as `Integer`; a
 *    fractional radius — `1.25rem` at a 15px root minus a 1px border is 17.75px —
 *    is rejected by the argument converter and the call throws, leaving the view
 *    square with only a warning in the log. Rounding here is what makes the
 *    native corner line up with the CSS corner instead of silently not existing.
 *
 * Reading all of it from the DOM also means a theme, density or radius change is
 * picked up for free instead of being hard-coded here.
 */
const CORNER_PROPERTIES = [
  ['borderTopLeftRadius', 'borderTopWidth', 'borderLeftWidth'],
  ['borderTopRightRadius', 'borderTopWidth', 'borderRightWidth'],
  ['borderBottomRightRadius', 'borderBottomWidth', 'borderRightWidth'],
  ['borderBottomLeftRadius', 'borderBottomWidth', 'borderLeftWidth']
] as const

/** Reads a computed length in CSS pixels; anything else counts as absent. */
function computedPixels(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * The tightest inner corner of one element, or 0 when it cannot be rounded.
 *
 * A single square corner means a uniform radius would either over-clip the
 * rounded ones or paint over the square one, so the element is reported as not
 * roundable. Each corner loses its own border width — the wider of the two edges
 * meeting there, which is the safe side for a non-uniform border — because the
 * host sits inside the border box.
 */
function innerCornerRadius(style: CSSStyleDeclaration): number {
  let smallest = Number.POSITIVE_INFINITY
  for (const [radiusProperty, firstBorder, secondBorder] of CORNER_PROPERTIES) {
    const radius = computedPixels(style[radiusProperty])
    if (radius <= 0) return 0
    const border = Math.max(computedPixels(style[firstBorder]), computedPixels(style[secondBorder]))
    smallest = Math.min(smallest, radius - border)
  }
  return Number.isFinite(smallest) ? Math.max(0, smallest) : 0
}

export function resolveClipRadius(element: HTMLElement): number {
  if (typeof window.getComputedStyle !== 'function') return 0
  let node: HTMLElement | null = element
  while (node instanceof HTMLElement && node !== document.body) {
    const style = window.getComputedStyle(node)
    const isClipped = style.overflowX === 'hidden' || style.overflowY === 'hidden'
    if (isClipped) {
      const radius = innerCornerRadius(style)
      if (radius > 0) return Math.round(radius)
    }
    node = node.parentElement
  }
  return 0
}

/**
 * Two snapshots are the same message only if the main process would derive the
 * same result from them.
 *
 * `borderRadius` is part of that: it travels with the rectangle and is applied in
 * the same step as `setBounds`, so leaving it out made a radius-only change — a
 * theme or density switch, a different panel wrapping the same host — compare
 * equal and be dropped. The native view then kept the previous corner radius
 * while painting the new bounds.
 */
export function isSnapshotEqual(a: HostSnapshot | null, b: HostSnapshot): boolean {
  return (
    a !== null &&
    a.visible === b.visible &&
    a.bounds.x === b.bounds.x &&
    a.bounds.y === b.bounds.y &&
    a.bounds.width === b.bounds.width &&
    a.bounds.height === b.bounds.height &&
    (a.bounds.borderRadius ?? 0) === (b.bounds.borderRadius ?? 0)
  )
}
