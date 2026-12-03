import type { ToastOverlayItem, ToastOverlayState } from '@shared-core/types/toastOverlay'

import ToastItem, { toastVariant } from '@app/components/Toast/ToastItem'
import { applyThemeMode } from '@shared/lib/theme'
import type { Toast as ToastData } from '@shared/stores/toastStore'

import { Toast, ToastQueue } from '@heroui/react'
import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { useToastOverlayPause } from './useToastOverlayPause'

/**
 * Presentational half of the native toast overlay.
 *
 * It deliberately owns no notification state of its own: the main renderer's
 * store and `ToastQueue` are the only source of truth. This component receives a
 * snapshot, renders it with the same HeroUI toast markup and reports the two
 * user decisions back. Its local queue exists only to reuse HeroUI's stack and
 * enter/exit animation; every row is added with `timeout: 0`, so it never runs a
 * notification timer.
 */

/**
 * The native view starts at y=12 and this region at 4, so the card keeps the
 * original 16px top placement while only 4px of transparent area sits above its
 * close button.
 */
const OVERLAY_TOP = 4
const OVERLAY_LEFT = 4
const OVERLAY_CONTENT_WIDTH = 420
const MIRROR_EXIT_DURATION = 200

function getOverlayApi() {
  if (typeof window === 'undefined') return null
  const api = window.electronAPI?.toastOverlay
  return api && api.available !== false ? api : null
}

/** Store-shaped data for `ToastItem`; callbacks stay in the main renderer. */
function toMirrorToast(item: ToastOverlayItem): ToastData {
  return {
    id: item.id,
    type: item.type,
    message: item.message,
    ...(item.title ? { title: item.title } : {}),
    ...(item.params ? { params: item.params } : {}),
    ...(item.actionLabel ? { actionLabel: item.actionLabel } : {}),
    createdAt: 0
  }
}

function ToastOverlayApp() {
  const { t, i18n } = useTranslation()
  const apiRef = useRef(getOverlayApi())
  const [state, setState] = useState<ToastOverlayState>(() => ({
    toasts: [],
    language: i18n.language || 'en',
    theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  }))
  const [regionElement, setRegionElement] = useState<HTMLElement | null>(null)
  const [stateReceived, setStateReceived] = useState(false)
  const readySentRef = useRef(false)
  const lastSentHeightRef = useRef(0)

  const queueRef = useRef<ToastQueue<{ toast: ToastData }> | null>(null)
  if (!queueRef.current) {
    queueRef.current = new ToastQueue<{ toast: ToastData }>({
      maxVisibleToasts: 3,
      exitDuration: MIRROR_EXIT_DURATION
    })
  }
  const queue = queueRef.current
  const keysRef = useRef(new Map<string, string>())
  // Re-render/measure after the mirror queue commits a new row. The snapshot
  // effect above only sees the incoming state; HeroUI mounts the card a render
  // later, so measuring on `state.toasts` alone measured an empty stack.
  const subscribeToQueue = useCallback(
    (onStoreChange: () => void) => queue.subscribe(onStoreChange),
    [queue]
  )
  const visibleCount = useSyncExternalStore(
    subscribeToQueue,
    () => queue.visibleToasts.length,
    () => 0
  )

  useEffect(() => {
    const api = apiRef.current
    if (!api) return
    const offState = api.onState((next) => {
      setState(next)
      setStateReceived(true)
    })
    // `did-finish-load` can fire before React has mounted this listener; the
    // request closes that race without polling.
    api.requestState()
    return offState
  }, [])

  /**
   * Report readiness only once the mirrored snapshot is actually rendered.
   *
   * `did-finish-load` fires before React mounts, and a state message can arrive
   * before HeroUI has mounted the card. The main process keeps the view hidden
   * until this handshake, so the DOM fallback never disappears for an empty
   * native frame. A non-empty snapshot waits for the mirror queue to commit at
   * least one card; an empty snapshot is ready immediately (the view is hidden
   * anyway).
   */
  useEffect(() => {
    const api = apiRef.current
    if (!api || !stateReceived || readySentRef.current) return
    if (state.toasts.length > 0 && visibleCount === 0) return
    // No requestAnimationFrame gate here: the native view is hidden until this
    // signal, and Chromium throttles rAF in a hidden WebContentsView. The effect
    // itself runs after commit, so the snapshot (and any mirror card) is already
    // in the DOM at this point.
    readySentRef.current = true
    api.notifyReady()
  }, [state.toasts.length, stateReceived, visibleCount])

  useEffect(() => {
    applyThemeMode(state.theme)
  }, [state.theme])

  useEffect(() => {
    if (!state.language || i18n.language === state.language) return
    void i18n.changeLanguage(state.language)
  }, [i18n, state.language])

  // One-way mirror. New ids are added once; disappearing ids close their local
  // entry so the same exit animation the in-DOM stack uses still plays. The
  // local `timeout` is always zero: expiry belongs to the main queue.
  useEffect(() => {
    const active = new Set(state.toasts.map((toast) => toast.id))

    for (const [id, key] of keysRef.current) {
      if (active.has(id)) continue
      queue.close(key)
      keysRef.current.delete(id)
    }

    for (const item of state.toasts) {
      if (keysRef.current.has(item.id)) continue
      const key = queue.add({ toast: toMirrorToast(item) }, { timeout: 0 })
      keysRef.current.set(item.id, key)
    }
  }, [queue, state.toasts])

  useEffect(() => () => queue.destroy(), [queue])

  const handleDecision = useCallback(
    (id: string, decision: 'close' | 'action') => {
      apiRef.current?.intent({ id, decision })
      const key = keysRef.current.get(id)
      // The main renderer owns the real close; closing locally only starts the
      // visual exit. If the store no longer has the row (a race), the next
      // snapshot removes it for good.
      if (key) queue.close(key)
    },
    [queue]
  )

  // Hover/focus pause has to travel back to the store queue because this page's
  // region is not the main renderer's region; the hook combines the two inputs.
  useToastOverlayPause(regionElement, apiRef.current)

  // The main process sizes the native view to the measured stack, so empty
  // space around the cards never covers the AI page. Measurement follows the
  // same transitions HeroUI animates (height, enter/exit, expansion).
  useEffect(() => {
    const api = apiRef.current
    if (!api || typeof window === 'undefined') return
    let frame: number | null = null

    const observeToasts = () => {
      for (const element of document.querySelectorAll('[data-slot="toast"]')) {
        if (observed.has(element)) continue
        observed.add(element)
        observer?.observe(element)
      }
    }

    const measure = () => {
      frame = null
      observeToasts()
      let bottom = 0
      for (const element of document.querySelectorAll<HTMLElement>('[data-slot="toast"]')) {
        if (element.getAttribute('data-hidden') === 'true') continue
        const rect = element.getBoundingClientRect()
        if (rect.height > 0) bottom = Math.max(bottom, rect.bottom)
      }
      // During the enter transform the card can briefly sit above the region;
      // that is not a real stack height, and reporting it would shrink the
      // native view to a sliver that clips the settled card.
      if (bottom <= OVERLAY_TOP) return
      const next = Math.ceil(bottom)
      // The main process resizes this view, which can reflow the page and wake
      // the observers again. Only a real change may cross IPC.
      if (next === lastSentHeightRef.current) return
      lastSentHeightRef.current = next
      api.resize(next)
    }

    const schedule = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(measure)
    }

    const observed = new Set<Element>()
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => {
        observeToasts()
        schedule()
      })
      observer.observe(document.body)
    }

    // A card is mounted by HeroUI after the state render. The count subscription
    // re-runs this effect, and the mutation observer covers in-place updates
    // (promise toast settling) without polling.
    const mutationObserver =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            observeToasts()
            schedule()
          })
        : null
    mutationObserver?.observe(document.body, { childList: true, subtree: true })

    observeToasts()
    document.addEventListener('transitionend', schedule, true)
    document.addEventListener('animationend', schedule, true)
    window.addEventListener('resize', schedule)
    schedule()

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      observer?.disconnect()
      mutationObserver?.disconnect()
      document.removeEventListener('transitionend', schedule, true)
      document.removeEventListener('animationend', schedule, true)
      window.removeEventListener('resize', schedule)
    }
  }, [state.toasts, visibleCount])

  return (
    <Toast.Provider
      ref={setRegionElement}
      aria-label={t('notifications')}
      placement="top"
      width={OVERLAY_CONTENT_WIDTH}
      gap={8}
      maxVisibleToasts={3}
      hotkey={[]}
      queue={queue}
      style={{
        top: OVERLAY_TOP,
        left: OVERLAY_LEFT,
        // Tailwind's `-translate-x-1/2` compiles to the individual `translate`
        // property in v4, which `transform: none` does not override. Both are
        // cleared so the region starts at the overlay view's left padding.
        transform: 'none',
        translate: 'none',
        width: OVERLAY_CONTENT_WIDTH
      }}
    >
      {({ toast: queuedToast }) => {
        const payload = queuedToast.content
        return (
          <Toast
            toast={queuedToast}
            variant={toastVariant(payload.toast.type)}
            data-testid="toast-item"
            className="border-border bg-surface text-foreground border shadow-[var(--overlay-shadow)]"
          >
            <ToastItem
              toast={payload.toast}
              onRemove={() => {}}
              onDecision={(decision) => handleDecision(payload.toast.id, decision)}
              onOpenExternal={(url) =>
                apiRef.current?.intent({ id: payload.toast.id, decision: 'link', url })
              }
            />
          </Toast>
        )
      }}
    </Toast.Provider>
  )
}

export default memo(ToastOverlayApp)
