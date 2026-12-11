/**
 * Continuous-flow wheel navigation for the native viewer.
 *
 * In flow mode the wheel scrolls inside the current page; at the top/bottom edge
 * the next/previous page continues the flow. Without it the toggle looked like it
 * did nothing on a page that fits the viewport.
 *
 * The direction is only read when there is a vertical delta. A pure horizontal
 * gesture — a tilt wheel or a sideways trackpad swipe — carries no page
 * direction, and reading `deltaY === 0` as "up" turned the page back at the top
 * edge. `usePdfWheelNavigation` excludes it the same way for page mode.
 */
import { NATIVE_SCROLL_SELECTOR } from '@features/pdf/native/nativePdfDom'

import { type RefObject, useEffect, useRef } from 'react'

/** Minimum time between two edge-triggered page turns (ms). */
const FLOW_PAGE_TURN_THROTTLE_MS = 350

interface UseNativePdfFlowWheelOptions {
  enabled: boolean
  /** The document is loaded and a page is on screen. */
  isReady: boolean
  isPanMode: boolean
  /** Flow mode is the inverse of page-turn-on-wheel. */
  isWheelPageTurnEnabled: boolean
  /** The shared viewer container; the wheel listener attaches to it. */
  containerRef: RefObject<HTMLElement | null>
  /** 1-based. */
  currentPage: number
  totalPages: number
  goToNextPage: () => void
  goToPreviousPage: () => void
}

export function useNativePdfFlowWheel({
  enabled: isEnabled,
  isReady,
  isPanMode,
  isWheelPageTurnEnabled,
  containerRef,
  currentPage,
  totalPages,
  goToNextPage,
  goToPreviousPage
}: UseNativePdfFlowWheelOptions): void {
  const lastTurnRef = useRef(0)

  useEffect(() => {
    if (!isEnabled || !isReady || isPanMode || isWheelPageTurnEnabled) return
    const root = containerRef.current
    if (!root) return
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return
      const scroller = root.querySelector<HTMLElement>(NATIVE_SCROLL_SELECTOR) ?? root
      const isAtBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
      const isAtTop = scroller.scrollTop <= 0
      const isGoingDown = event.deltaY > 0
      if (isGoingDown ? !isAtBottom : !isAtTop) return
      if (isGoingDown ? currentPage >= totalPages : currentPage <= 1) return
      event.preventDefault()
      const now = performance.now()
      if (now - lastTurnRef.current < FLOW_PAGE_TURN_THROTTLE_MS) return
      lastTurnRef.current = now
      if (isGoingDown) goToNextPage()
      else goToPreviousPage()
      // The new page starts at the edge the reader is entering from.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (isGoingDown) scroller.scrollTop = 0
          else scroller.scrollTop = scroller.scrollHeight
        })
      })
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [
    containerRef,
    currentPage,
    isEnabled,
    goToNextPage,
    goToPreviousPage,
    isPanMode,
    isReady,
    isWheelPageTurnEnabled,
    totalPages
  ])
}
