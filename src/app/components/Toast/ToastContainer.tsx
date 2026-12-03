import { type Toast as ToastData, useToastList } from '@app/providers'
import { TOAST_DURATION } from '@shared/constants/appConstants'

import { Toast, ToastQueue } from '@heroui/react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import ToastItem, { toastVariant } from './ToastItem'
import { buildToastOverlayState, runToastOverlayDecision } from './toastOverlayBridge'

interface HeroToastPayload {
  toast: ToastData
}

/**
 * The native toast overlay is a second renderer, so the API is read directly
 * instead of through `getElectronApi()`. The helper logs a warning when it is
 * missing, and this component renders in every jsdom test; the overlay simply
 * falls back to the in-DOM stack there.
 */
function getToastOverlayApi() {
  if (typeof window === 'undefined') return null
  const api = window.electronAPI?.toastOverlay
  // The browser dev fallback exposes the same shape with inert methods; using
  // it would hide the DOM stack with nothing to replace it.
  if (!api || api.available === false) return null
  return api
}

const ToastContainer = memo(function ToastContainer() {
  const { t, i18n } = useTranslation()
  const { toasts, removeToast } = useToastList()
  const queueRef = useRef<ToastQueue<HeroToastPayload> | null>(null)
  if (!queueRef.current) {
    queueRef.current = new ToastQueue<HeroToastPayload>({
      maxVisibleToasts: 3,
      exitDuration: 200
    })
  }
  const queue = queueRef.current
  const queueKeysRef = useRef(new Map<string, string>())
  const toastsRef = useRef(toasts)
  toastsRef.current = toasts
  const overlayApiRef = useRef(getToastOverlayApi())
  const [overlayEnabled, setOverlayEnabled] = useState(() => overlayApiRef.current !== null)

  /**
   * The store remains the public service contract (`showError`, `addToast`,
   * dedupe, max three, action-toast eviction). HeroUI's queue owns everything
   * that happens after a toast is admitted: timers, hover/focus pause, stack
   * order, enter/exit animation and the live-region wiring.
   *
   * This effect is only the one-way bridge. It adds new store rows once,
   * mirrors store evictions into queue closes, and lets the queue's onClose
   * remove the row on timeout or explicit dismissal. No second timer exists.
   */
  useEffect(() => {
    const activeIds = new Set(toasts.map((toast) => toast.id))

    for (const [id, key] of queueKeysRef.current) {
      if (activeIds.has(id)) continue
      queue.close(key)
      queueKeysRef.current.delete(id)
    }

    for (const toast of toasts) {
      if (queueKeysRef.current.has(toast.id)) continue
      const key = queue.add({ toast } satisfies HeroToastPayload, {
        timeout: toast.duration ?? TOAST_DURATION.DEFAULT,
        onClose: () => {
          queueKeysRef.current.delete(toast.id)
          removeToast(toast.id)
        }
      })
      queueKeysRef.current.set(toast.id, key)
    }
  }, [queue, removeToast, toasts])

  /**
   * Mirrors the store into the native overlay while it is available.
   *
   * The overlay lives in its own `WebContentsView` above the managed AI/Drive
   * views; it cannot be reached by a DOM `z-index`. It only receives plain
   * presentation data, so the store and queue here still own lifetimes,
   * dedupe, preferences and the callbacks.
   */
  useEffect(() => {
    const api = overlayApiRef.current
    if (!api || !overlayEnabled) return
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
    api.sync(buildToastOverlayState(toasts, i18n.language, theme))
  }, [i18n.language, overlayEnabled, toasts])

  /**
   * Decisions come back from the overlay. `action` and `close` intentionally run
   * the same store callbacks as the in-DOM ToastItem, then close the owning queue
   * entry; the queue's onClose removes the store row exactly once.
   */
  const handleOverlayIntent = useCallback(
    (intent: { id: string; decision: 'close' | 'action' | 'link'; url?: string }) => {
      if (intent.decision === 'link') {
        // The overlay is a sandboxed sibling renderer; opening the URL happens
        // here, with the same validated `openExternal` channel the in-DOM card
        // uses. No toast is dismissed for a link click.
        if (intent.url) void window.electronAPI?.openExternal?.(intent.url)
        return
      }
      const toast = toastsRef.current.find((item) => item.id === intent.id)
      if (!toast) return
      runToastOverlayDecision(toast, intent.decision)
      const key = queueKeysRef.current.get(toast.id)
      if (key) queue.close(key)
      else removeToast(toast.id)
    },
    [queue, removeToast]
  )

  useEffect(() => {
    const api = overlayApiRef.current
    if (!api) return

    const offIntent = api.onIntent(handleOverlayIntent)
    // The overlay is not inside the main DOM, so HeroUI's own region hover
    // cannot see it. Relaying the interaction keeps the existing pause/resume
    // contract and the single queue timer.
    const offInteraction = api.onInteraction((paused) => {
      if (paused) queue.pauseAll()
      else queue.resumeAll()
    })
    const offUnavailable = api.onUnavailable(() => {
      // The native page never came up. The in-DOM stack is already rendered and
      // becomes visible again, so notifications are not lost.
      setOverlayEnabled(false)
    })

    return () => {
      offIntent()
      offInteraction()
      offUnavailable()
      queue.resumeAll()
    }
  }, [handleOverlayIntent, queue])

  // Release pending queue timers when the app shell unmounts. The store is
  // untouched: this is UI teardown, not a user "clear notifications" action.
  useEffect(() => () => queue.destroy(), [queue])

  return (
    <Toast.Provider
      aria-label={t('notifications')}
      placement="top"
      width={420}
      gap={8}
      maxVisibleToasts={3}
      // The old renderer had no global toast hotkey; do not add a new one.
      hotkey={[]}
      queue={queue}
      // While the native mirror is active this stack is still the accessible
      // owner of the queue, but it must not paint a second copy over the page
      // where no native view covers it (PDF focus mode, a PDF-only workspace).
      className={overlayEnabled ? 'toast-underlay' : undefined}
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
              onRemove={() => {
                queue.close(queuedToast.key)
              }}
            />
          </Toast>
        )
      }}
    </Toast.Provider>
  )
})

export default ToastContainer
