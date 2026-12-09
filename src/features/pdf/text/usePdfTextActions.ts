import type { PdfActionPoint } from '@shared-core/types'

import { type RefObject, useCallback, useEffect, useRef } from 'react'

import { extractPageTextFromDom, invalidatePageCache } from './extractPageTextFromDom'
import { extractSelectedText } from './extractSelectedText'
import type { SelectionPosition } from './types'

interface UsePdfTextActionsOptions {
  containerRef: RefObject<HTMLElement | null>
  currentPage: number
  /** Identity of the open document; a deferred read is dropped when it changes. */
  documentKey?: string
  onTextSelection?: (text: string, position: SelectionPosition | null) => void
  /**
   * Tam sayfa metni çıkarıldı. `point`, metni **başlatan** eylemin noktasıdır
   * (sağ tık): karar menüsü bu noktaya konumlanır. Çıkarma ertelendiği için
   * nokta çağrı anında dondurulur, iş bitince okunmaz.
   */
  onTextExtracted?: (text: string, point?: PdfActionPoint | null) => void
  onNoTextFound?: () => void
  textSelectionEnabled?: boolean
}

export function usePdfTextActions({
  containerRef,
  currentPage,
  documentKey = '',
  onTextSelection,
  onTextExtracted,
  onNoTextFound,
  textSelectionEnabled: isTextSelectionEnabled = true
}: UsePdfTextActionsOptions) {
  const onTextSelectionRef = useRef(onTextSelection)
  const onTextExtractedRef = useRef(onTextExtracted)
  const onNoTextFoundRef = useRef(onNoTextFound)
  const currentPageRef = useRef(currentPage)
  const documentKeyRef = useRef(documentKey)
  /**
   * Read inside event handlers instead of in the effect dependency list.
   *
   * `isTextSelectionEnabled` flips whenever the pointer enters the bottom bar or a
   * panel drag starts. Re-running the effect for that tore down and re-bound six
   * document/window listeners (plus a capture scroll listener) twice per hover,
   * while the handlers themselves are identical. The listeners now stay bound
   * and each handler gates on the current flag.
   */
  const textSelectionEnabledRef = useRef(isTextSelectionEnabled)
  textSelectionEnabledRef.current = isTextSelectionEnabled

  onTextSelectionRef.current = onTextSelection
  onTextExtractedRef.current = onTextExtracted
  onNoTextFoundRef.current = onNoTextFound
  currentPageRef.current = currentPage
  documentKeyRef.current = documentKey

  /**
   * Reads currentPage from a ref instead of depending on the state value so
   * the callback identity is stable across page changes.  This prevents
   * handleAddCurrentPageTextToAi (and any useMemo/useCallback that wraps it)
   * from being recreated on every page transition.
   *
   * The ref is updated during render (line above) so by the time the user
   * triggers this callback (click / menu), currentPageRef.current always
   * holds the latest value.
   */
  const idleHandleRef = useRef<number | null>(null)
  const timeoutHandleRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const extractCurrentPageText = useCallback((point?: PdfActionPoint) => {
    const page = currentPageRef.current
    const capturedDocumentKey = documentKeyRef.current
    // Nokta **çağrı anında** dondurulur: çıkarma ertelendiği için (rIC ya da
    // 500ms) iş bittiğinde `point` hâlâ o eylemin noktasını göstermelidir.
    const capturedPoint = point ?? null
    const extract = () => {
      // Guard against stale extraction after navigation/unmount. The native
      // viewer keeps one page box, so a deferred read after a page turn or a
      // document switch would return another page's text under the old source.
      if (!onTextExtractedRef.current && !onNoTextFoundRef.current) return null
      if (currentPageRef.current !== page) return null
      if (documentKeyRef.current !== capturedDocumentKey) return null
      const text = extractPageTextFromDom(page)

      if (!text) {
        onNoTextFoundRef.current?.()
        return null
      }

      onTextExtractedRef.current?.(text, capturedPoint)
      return text
    }

    // Cancel any previously scheduled extraction to avoid detached DOM reads
    if (idleHandleRef.current != null && typeof cancelIdleCallback !== 'undefined') {
      cancelIdleCallback(idleHandleRef.current)
      idleHandleRef.current = null
    }
    if (timeoutHandleRef.current != null) {
      clearTimeout(timeoutHandleRef.current)
      timeoutHandleRef.current = null
    }

    // Defer extraction past the page transition settle period.
    // Using requestIdleCallback (with a forced timeout) lets the browser
    // schedule the work when the main thread is idle while guaranteeing it
    // still runs — without a timeout the callback can be starved
    // indefinitely on busy machines and the selected text never reaches AI.
    // The setTimeout fallback waits 500ms to avoid competing with the page
    // render.
    if (typeof requestIdleCallback !== 'undefined') {
      idleHandleRef.current = requestIdleCallback(
        () => {
          idleHandleRef.current = null
          extract()
        },
        { timeout: 2000 }
      )
      return null
    }

    timeoutHandleRef.current = setTimeout(() => {
      timeoutHandleRef.current = null
      extract()
    }, 500)
    return null
  }, [])

  useEffect(() => {
    return () => {
      if (idleHandleRef.current != null && typeof cancelIdleCallback !== 'undefined') {
        cancelIdleCallback(idleHandleRef.current)
      }
      if (timeoutHandleRef.current != null) {
        clearTimeout(timeoutHandleRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const isSelectionEnabled = () => textSelectionEnabledRef.current && !!onTextSelectionRef.current

    let timeoutId: ReturnType<typeof setTimeout> | null = null
    let frameId: number | null = null
    let hasPointerStartedInsideContainer = false
    let scrollFreezeTimer: ReturnType<typeof setTimeout> | null = null
    let isScrolling = false

    const clearSelectionState = () => {
      container.classList.remove('pdf-selection-active')
      onTextSelectionRef.current?.('', null)
    }

    const scheduleSelectionUpdate = () => {
      if (!isSelectionEnabled()) return
      if (frameId) cancelAnimationFrame(frameId)

      frameId = requestAnimationFrame(() => {
        frameId = null

        const selection = window.getSelection()
        const onSelection = onTextSelectionRef.current

        if (!onSelection || !container) {
          clearSelectionState()
          return
        }

        const result = extractSelectedText(selection, container)

        if (result === null) {
          clearSelectionState()
          return
        }

        container.classList.toggle('pdf-selection-active', !!result.text && !!result.position)
        onSelection(result.text, result.position)
      })
    }

    /**
     * While scrolling or with selection disabled, a pointer press must never
     * latch: drop any stale latch and report "blocked" so the caller returns.
     */
    const shouldSkipPointerPress = (): boolean => {
      if (!isScrolling && isSelectionEnabled()) return false
      hasPointerStartedInsideContainer = false
      return true
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (shouldSkipPointerPress()) return
      hasPointerStartedInsideContainer =
        event.target instanceof Node && container.contains(event.target)
    }

    /**
     * A press that never gets its `pointerup`.
     *
     * `pointercancel` is what a touch or pen gesture sends when the browser or the
     * OS takes the pointer away — a pan, a system gesture, a focus change — and a
     * window `blur` is what a mouse leaving the Electron window looks like. Neither
     * is followed by a `pointerup`, so without this the latch set in `handlePointerDown`
     * would survive: every `selectionchange` would then bail out at
     * `handleSelectionChange` for as long as the stale flag stood, which means a
     * selection made anywhere else in the app — or on a page that is still mounted —
     * could not update or clear the PDF pill.
     *
     * The flag is the only piece of selection state a pointer lifecycle owns, so
     * releasing it here is the whole of the teardown: nothing is cancelled, no range
     * is touched, and the browser's selection is left exactly as it is.
     */
    const releasePointerLatch = () => {
      hasPointerStartedInsideContainer = false
    }

    const handlePointerUp = (event: PointerEvent) => {
      if (shouldSkipPointerPress()) return

      const shouldCheckSelection = hasPointerStartedInsideContainer
      hasPointerStartedInsideContainer = false
      if (shouldCheckSelection) {
        scheduleSelectionUpdate()
        return
      }

      // Fallback: only process if the pointerup target is inside the PDF panel
      const target = event.target
      if (!(target instanceof Node)) return
      if (!container.contains(target)) {
        const panel = container.parentElement
        if (!panel || !panel.contains(target)) return
      }

      const selection = window.getSelection()
      if (!selection) return
      const result = extractSelectedText(selection, container)
      if (result?.text) {
        scheduleSelectionUpdate()
      }
    }

    const handleSelectionChange = () => {
      if (!isSelectionEnabled()) return
      if (isScrolling) return
      if (hasPointerStartedInsideContainer) return

      const selection = window.getSelection()

      // Quick bail-out: ignore selection changes outside the PDF container.
      // This avoids queuing RAF/timeout work when the user selects text in
      // the AI panel, search bar, or any other part of the app.
      if (
        !selection ||
        selection.isCollapsed ||
        !selection.anchorNode ||
        !container.contains(selection.anchorNode)
      ) {
        clearSelectionState()
        return
      }

      // Detached anchor node (page transition) — skip processing.
      if (!selection.anchorNode.isConnected) {
        return
      }

      if (timeoutId) clearTimeout(timeoutId)

      timeoutId = setTimeout(() => {
        const text = selection.toString().trim()
        if (!text) {
          clearSelectionState()
        }
      }, 50)
    }

    // Scroll freeze within the PDF container only. During scroll, pages
    // move under the cursor and the browser may fire spurious pointer
    // and selection events. The lock releases 150ms after scrolling stops.
    const handleScroll = (event: Event) => {
      // Only freeze for scrolls inside the PDF container
      if (!container.contains(event.target as Node)) return
      isScrolling = true
      if (scrollFreezeTimer) clearTimeout(scrollFreezeTimer)
      scrollFreezeTimer = setTimeout(() => {
        scrollFreezeTimer = null
        isScrolling = false
      }, 150)
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('pointerup', handlePointerUp, true)
    document.addEventListener('pointercancel', releasePointerLatch, true)
    // The pointer can also leave the window without an event ever arriving, so the
    // release is bound to the window's focus loss rather than to a last coordinate.
    window.addEventListener('blur', releasePointerLatch)
    document.addEventListener('selectionchange', handleSelectionChange)
    // Capture scroll only inside the PDF container. The real scrollport is the
    // nested `[data-native-pdf-scroll]`; scroll events do not bubble, so a
    // non-capture listener on the outer box would never fire.
    container.addEventListener('scroll', handleScroll, { passive: true, capture: true })

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('pointerup', handlePointerUp, true)
      document.removeEventListener('pointercancel', releasePointerLatch, true)
      window.removeEventListener('blur', releasePointerLatch)
      document.removeEventListener('selectionchange', handleSelectionChange)
      container.removeEventListener('scroll', handleScroll, { capture: true })
      if (timeoutId) clearTimeout(timeoutId)
      if (frameId) cancelAnimationFrame(frameId)
      if (scrollFreezeTimer) clearTimeout(scrollFreezeTimer)
    }
  }, [containerRef])

  const previousPageRef = useRef(currentPage)
  useEffect(() => {
    const previous = previousPageRef.current
    previousPageRef.current = currentPage
    // The page that was left is the one whose cached box now shows a different
    // page. Invalidating the new page would throw away the entry it just gained.
    if (previous > 0 && previous !== currentPage) {
      invalidatePageCache(previous)
    }
  }, [currentPage])

  return { extractCurrentPageText }
}
