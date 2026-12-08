import { useEffect, useRef, useState } from 'react'

/** Fixed width of the full settings navigation sidebar. */
const SETTINGS_SIDEBAR_WIDTH = 240
/** Space the settings content needs beside the full sidebar. */
const MIN_CONTENT_WIDTH = 340
/**
 * Below this container width the full sidebar cannot coexist with the content
 * minimum (240 + 340). Switch to the icon rail so the content keeps its width.
 */
const COMPACT_BREAKPOINT = SETTINGS_SIDEBAR_WIDTH + MIN_CONTENT_WIDTH
/**
 * Enter compact below the breakpoint, leave it only a little above. Without
 * this gap a window parked exactly on the threshold would flip between the
 * 56px rail and the full sidebar on every minor layout change.
 */
const COMPACT_EXIT_MARGIN = 24

/**
 * Responsive settings sidebar layout.
 *
 * The sidebar no longer has a user-controlled width: it is 240px, or the
 * 56px icon rail when the modal's layout row is too narrow for both the
 * sidebar and a usable content area. `containerRef` points at that row and a
 * ResizeObserver re-evaluates the breakpoint when the modal is resized.
 */
export function useSettingsSidebarLayout() {
  const [isCompact, setIsCompact] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const isCompactRef = useRef(false)

  useEffect(() => {
    const container = containerRef.current

    const applyContainerWidth = (width: number) => {
      if (width <= 0) return
      const shouldBeCompact = isCompactRef.current
        ? width < COMPACT_BREAKPOINT + COMPACT_EXIT_MARGIN
        : width < COMPACT_BREAKPOINT
      if (shouldBeCompact === isCompactRef.current) return
      isCompactRef.current = shouldBeCompact
      setIsCompact(shouldBeCompact)
    }

    applyContainerWidth(container?.clientWidth ?? 0)
    if (!container || typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(() => {
      applyContainerWidth(container.clientWidth)
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  return { containerRef, isCompact }
}
