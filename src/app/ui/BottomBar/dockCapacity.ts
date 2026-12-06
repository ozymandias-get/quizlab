/**
 * Dock model-list geometry.
 *
 * The rail is a fixed 32px icon with a 4px gap between rows and 4px vertical
 * padding on each side. Keeping the numbers here means the measured viewport
 * and the capacity report always describe the same list.
 */
const DOCK_MODEL_ICON_SIZE = 32
const DOCK_MODEL_ROW_GAP = 4
const DOCK_MODEL_LIST_PADDING = 8
const DOCK_MODEL_ROW_HEIGHT = DOCK_MODEL_ICON_SIZE + DOCK_MODEL_ROW_GAP

/** Pixel height that shows exactly `capacity` full rows plus the list padding. */
export function getDockModelListHeight(capacity: number): number {
  if (capacity <= 0) return 0
  return capacity * DOCK_MODEL_ROW_HEIGHT + DOCK_MODEL_LIST_PADDING - DOCK_MODEL_ROW_GAP
}

/**
 * Full rows that fit in the measured space. The last row does not need the gap
 * that would follow it, so the padding and one gap are subtracted first.
 */
export function getDockModelCapacity(availableHeight: number): number {
  if (!Number.isFinite(availableHeight) || availableHeight <= 0) return 0
  const rows = Math.floor(
    (availableHeight - DOCK_MODEL_LIST_PADDING + DOCK_MODEL_ROW_GAP) / DOCK_MODEL_ROW_HEIGHT
  )
  return Math.max(0, rows)
}

/**
 * Height to give the scroll viewport. Exact rows avoid clipping an icon in
 * half; when less than one row fits, the raw space is kept so the list can
 * still scroll instead of collapsing to nothing.
 */
export function getDockModelListViewportHeight(availableHeight: number): number {
  const capacity = getDockModelCapacity(availableHeight)
  return capacity > 0 ? getDockModelListHeight(capacity) : Math.max(0, availableHeight)
}
