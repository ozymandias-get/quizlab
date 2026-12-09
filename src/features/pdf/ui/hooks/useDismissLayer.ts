import { useEffect, useRef } from 'react'

interface UseDismissLayerOptions {
  /** Layer visibility; listeners bind only while this is `true`. */
  isOpen: boolean
  /** Resolves the layer element at event time (`null` before mount / after teardown). */
  getContainer: () => HTMLElement | null
  /** Called on an outside press (and on scroll/resize when those are enabled). */
  onDismiss: () => void
  /**
   * Document event that counts as an outside press. Defaults to `mousedown`;
   * the compact toolbar menu deliberately listens to `pointerdown` instead so
   * touch presses dismiss it too.
   */
  eventType?: 'mousedown' | 'pointerdown'
  /**
   * Listen in the capture phase instead of the bubble phase. Capture runs
   * before any handler on the pressed element itself, so dismissal cannot be
   * pre-empted by a target handler that stops propagation — the selection
   * menu relies on that ordering.
   */
  capture?: boolean
  /**
   * When set, Escape is captured on `window` (before any document-level
   * handlers), `preventDefault`ed, and handed to this callback — e.g. so the
   * overflow menu can restore focus to its trigger. Layers whose Escape is
   * owned by the menu's own keyboard handler omit this entirely.
   */
  onEscape?: () => void
  /** Also dismiss on window scroll (capture phase), as the context menu does. */
  dismissOnScroll?: boolean
  /** Also dismiss on window resize, as the context menu does. */
  dismissOnResize?: boolean
  /**
   * Dismiss even when `getContainer()` cannot resolve an element. Defaults to
   * `false` (an unresolvable container never dismisses); the compact toolbar
   * menu closes on `!container?.contains(target)`, i.e. also when missing.
   */
  dismissWhenContainerMissing?: boolean
}

/**
 * Outside-press / Escape dismissal shared by the PDF tab-strip and toolbar
 * menus. The listeners live only while `isOpen`; callbacks and the container
 * getter are read through refs, so their identities never rebind the effect —
 * wiring stays exactly as each menu had it, with the deliberate per-menu
 * differences carried as options above.
 */
export function useDismissLayer({
  isOpen,
  getContainer,
  onDismiss,
  eventType = 'mousedown',
  capture: shouldCapture = false,
  onEscape,
  dismissOnScroll: shouldDismissOnScroll = false,
  dismissOnResize: shouldDismissOnResize = false,
  dismissWhenContainerMissing: shouldDismissWhenContainerMissing = false
}: UseDismissLayerOptions): void {
  const getContainerRef = useRef(getContainer)
  getContainerRef.current = getContainer
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape

  const isEscapeEnabled = onEscape !== undefined

  useEffect(() => {
    if (!isOpen) return

    const handleOutsidePress = (event: MouseEvent) => {
      const container = getContainerRef.current()
      if (container && container.contains(event.target as Node)) return
      if (!container && !shouldDismissWhenContainerMissing) return
      onDismissRef.current()
    }
    document.addEventListener(eventType, handleOutsidePress, shouldCapture)

    const handleScroll = () => onDismissRef.current()
    if (shouldDismissOnScroll) window.addEventListener('scroll', handleScroll, true)

    const handleResize = () => onDismissRef.current()
    if (shouldDismissOnResize) window.addEventListener('resize', handleResize)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onEscapeRef.current?.()
    }
    if (isEscapeEnabled) window.addEventListener('keydown', handleKeyDown, true)

    return () => {
      document.removeEventListener(eventType, handleOutsidePress, shouldCapture)
      if (shouldDismissOnScroll) window.removeEventListener('scroll', handleScroll, true)
      if (shouldDismissOnResize) window.removeEventListener('resize', handleResize)
      if (isEscapeEnabled) window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [
    isOpen,
    eventType,
    shouldCapture,
    isEscapeEnabled,
    shouldDismissOnScroll,
    shouldDismissOnResize,
    shouldDismissWhenContainerMissing
  ])
}
