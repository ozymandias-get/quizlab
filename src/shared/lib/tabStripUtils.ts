/**
 * Geometry shared by the PDF and AI tab strips.
 *
 * Both strips show one active pill plus its neighbours and keep the window
 * shifted at either end, so the same capacity is always filled. The measured
 * width correction also caps a pill at its own max width; a truncated label
 * reports its full text width and must not make the pill hide itself.
 */
export function selectVisibleTabIds<T extends { id: string }>(
  tabs: readonly T[],
  activeTabId: string,
  maxVisibleTabs: number
): Set<string> {
  const max = Math.max(0, maxVisibleTabs)
  if (max === 0) return new Set()
  if (tabs.length <= max) return new Set(tabs.map((tab) => tab.id))

  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === activeTabId)
  )
  const half = Math.floor((max - 1) / 2)
  // Shift the window at either end so it always fills the measured capacity.
  const start = Math.min(Math.max(0, tabs.length - max), Math.max(0, activeIndex - half))
  return new Set(tabs.slice(start, start + max).map((tab) => tab.id))
}

/**
 * Splits tabs into the pills the strip renders and the ones the overflow menu
 * owns. Both strips keep the original order inside each half.
 */
export function partitionTabsByVisibility<T extends { id: string }>(
  tabs: readonly T[],
  visibleTabIds: ReadonlySet<string>
): { visibleTabs: T[]; overflowTabs: T[] } {
  const visibleTabs: T[] = []
  const overflowTabs: T[] = []
  for (const tab of tabs) {
    if (visibleTabIds.has(tab.id)) visibleTabs.push(tab)
    else overflowTabs.push(tab)
  }
  return { visibleTabs, overflowTabs }
}

export function desiredTabWidth(
  renderedWidth: number,
  clippedText: number,
  maxWidth: number
): number {
  return Math.min(maxWidth, Math.max(0, renderedWidth + clippedText))
}

interface VisibleTabCountInput {
  current: number
  tabWidths: readonly number[]
  availableWidth: number
  hasOverflow: boolean
  gap: number
  incrementReserveWidth: number
  minReserveWidth?: number
  maxReserveWidth?: number
}

/**
 * Decides whether the measured pills need one fewer slot, or whether there is
 * room to bring one back from the overflow menu. A failed attempt is expected
 * to be blocked by the caller until the next measurement, so this stays pure.
 */
export function resolveVisibleTabCount({
  current,
  tabWidths,
  availableWidth,
  hasOverflow,
  gap,
  incrementReserveWidth,
  minReserveWidth = 0,
  maxReserveWidth = Number.POSITIVE_INFINITY
}: VisibleTabCountInput): number {
  const required =
    tabWidths.reduce((sum, width) => sum + width, 0) + Math.max(0, tabWidths.length - 1) * gap
  if (required > availableWidth) return Math.max(0, current - 1)

  const reserve = Math.max(minReserveWidth, Math.min(maxReserveWidth, incrementReserveWidth))
  if (hasOverflow && availableWidth - required >= reserve + gap) return current + 1
  return current
}
