/**
 * Shared timing constants for focus transfers and modal-transition defers.
 * Replaces inline `setTimeout` magic numbers (STD-017). Animation durations
 * themselves live in `src/shared/lib/motion.ts`.
 */

/** Defer before moving focus into an overlay that is still animating in. */
export const OVERLAY_FOCUS_TRANSFER_MS = 80
