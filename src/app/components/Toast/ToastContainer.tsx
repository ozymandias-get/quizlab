import { type Toast as ToastData, useToastList } from '@app/providers'
import { TOAST_DURATION } from '@shared/constants/appConstants'
import { watchSystemTheme } from '@shared/lib/theme'
import { resolveThemeMode, useAppearance } from '@shared/stores/appearanceStore'

import { Toast } from '@heroui/react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { getToastExternalUrls } from './ToastItem'
import {
  buildToastOverlayState,
  getToastOverlayApi,
  runToastOverlayDecision,
  TOAST_PROVIDER_PROPS
} from './toastOverlayBridge'
import ToastQueueRow from './ToastQueueRow'
import { useToastQueue } from './useToastQueue'

interface HeroToastPayload {
  toast: ToastData
}

/** Bounded wait for the native document to finish its readiness handshake. */
const OVERLAY_READY_FALLBACK_MS = 2000

/**
 * Resolves the product theme through the existing appearance store and follows
 * OS changes only while `system` is selected. No second theme store.
 */
function useResolvedThemeMode(): 'dark' | 'light' {
  const themeMode = useAppearance((state) => state.themeMode)
  const [resolved, setResolved] = useState<'dark' | 'light'>(() => resolveThemeMode(themeMode))

  useEffect(() => {
    const apply = () => setResolved(resolveThemeMode(themeMode))
    apply()
    if (themeMode !== 'system') return
    return watchSystemTheme(apply)
  }, [themeMode])

  return resolved
}

const ToastContainer = memo(function ToastContainer() {
  const { t, i18n } = useTranslation()
  const { toasts, removeToast } = useToastList()
  const resolvedTheme = useResolvedThemeMode()
  const queue = useToastQueue<HeroToastPayload>()
  const queueKeysRef = useRef(new Map<string, string>())
  /** Prevents a duplicated overlay intent from running action/dismiss twice. */
  const decidedToastIdsRef = useRef(new Set<string>())
  const toastsRef = useRef(toasts)
  toastsRef.current = toasts
  const overlayApiRef = useRef(getToastOverlayApi())
  const [isOverlaySupported, setIsOverlaySupported] = useState(() => overlayApiRef.current !== null)
  /** The native React tree mounted and confirmed it can paint the snapshot. */
  const [isOverlayReady, setIsOverlayReady] = useState(false)
  /** Hover/focus pause reported by the overlay's own region. */
  const [isOverlayInteractionPaused, setIsOverlayInteractionPaused] = useState(false)
  /**
   * The overlay crashed or never became ready. The DOM stack owns presentation
   * until a later toast is allowed to make one controlled recovery attempt.
   */
  const [isOverlayFailed, setIsOverlayFailed] = useState(false)
  const overlayRecoveryUsedRef = useRef(false)
  const failedToastIdsRef = useRef<Set<string>>(new Set())
  const isOverlayActive = isOverlaySupported && isOverlayReady
  const isReadinessPending =
    isOverlaySupported && !isOverlayFailed && !isOverlayReady && toasts.length > 0
  const shouldPauseForOverlay = isOverlayInteractionPaused || isReadinessPending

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

    for (const id of decidedToastIdsRef.current) {
      if (activeIds.has(id)) continue
      decidedToastIdsRef.current.delete(id)
    }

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
   * dedupe and the callbacks.
   */
  useEffect(() => {
    const api = overlayApiRef.current
    if (!api || !isOverlaySupported || isOverlayFailed) return
    // Sync even before readiness: the empty startup snapshot is what creates
    // and warms the native document, and later snapshots keep it current while
    // the DOM stack still owns presentation.
    api.sync(buildToastOverlayState(toasts, i18n.language, resolvedTheme))
  }, [i18n.language, isOverlayFailed, isOverlaySupported, resolvedTheme, toasts])

  const handleOverlayFailure = useCallback(() => {
    setIsOverlayReady(false)
    setIsOverlayInteractionPaused(false)
    if (overlayRecoveryUsedRef.current) {
      // One controlled recovery attempt already happened. Do not rebuild native
      // renderers forever; the DOM stack is the safe owner for this session.
      setIsOverlaySupported(false)
      setIsOverlayFailed(false)
      return
    }
    // Arm exactly one retry for the next toast that was not present at failure.
    failedToastIdsRef.current = new Set(toastsRef.current.map((toast) => toast.id))
    setIsOverlayFailed(true)
  }, [])

  /**
   * One combined pause for everything this component owns. HeroUI's own region
   * uses a different suspension source, so the main queue remains the only
   * timer and neither path can resume the other's pause.
   */
  useEffect(() => {
    if (shouldPauseForOverlay) queue.pauseAll()
    else queue.resumeAll()
  }, [queue, shouldPauseForOverlay])

  /**
   * A native document that never confirms readiness must not hold timers
   * forever or leave a stale view above the page. The deadline starts when a
   * readiness period begins and is deliberately independent of theme, language
   * or toast-count updates; only leaving/entering the pending state restarts it.
   */
  useEffect(() => {
    if (!isReadinessPending) return
    const timer = window.setTimeout(() => {
      handleOverlayFailure()
    }, OVERLAY_READY_FALLBACK_MS)
    return () => window.clearTimeout(timer)
  }, [handleOverlayFailure, isReadinessPending])

  /**
   * One controlled recovery: if the overlay crashed, a toast that appears
   * afterwards may rebuild it once. The failing toast ids are snapshotted so a
   * re-render of the same stack is not mistaken for a new attempt.
   */
  useEffect(() => {
    if (!isOverlayFailed || overlayRecoveryUsedRef.current) return
    const hasNewToast = toasts.some((toast) => !failedToastIdsRef.current.has(toast.id))
    if (!hasNewToast) return
    overlayRecoveryUsedRef.current = true
    setIsOverlayFailed(false)
  }, [isOverlayFailed, toasts])

  /**
   * Decisions come back from the overlay. `action` and `close` intentionally run
   * the same store callbacks as the in-DOM ToastItem, then close the owning queue
   * entry; the queue's onClose removes the store row exactly once.
   */
  const handleOverlayIntent = useCallback(
    (intent: { id: string; decision: 'close' | 'action' | 'link'; url?: string }) => {
      const toast = toastsRef.current.find((item) => item.id === intent.id)
      if (!toast) return
      if (intent.decision === 'link') {
        // The overlay is a sandboxed sibling renderer; opening the URL happens
        // here, with the same validated `openExternal` channel the in-DOM card
        // uses. The URL must be one this exact toast renders as a link, not any
        // valid URL the overlay happens to name. No toast is dismissed.
        if (!intent.url) return
        const message = String(i18n.t(toast.message, toast.params ?? {}))
        if (!getToastExternalUrls(message).has(intent.url)) return
        void window.electronAPI?.openExternal?.(intent.url)
        return
      }
      if (decidedToastIdsRef.current.has(toast.id)) return
      decidedToastIdsRef.current.add(toast.id)
      try {
        runToastOverlayDecision(toast, intent.decision)
      } finally {
        // An action callback that throws must still release the toast; otherwise
        // the card (and the overlay's local row) would stay stuck forever.
        const key = queueKeysRef.current.get(toast.id)
        if (key) queue.close(key)
        else removeToast(toast.id)
      }
    },
    [i18n, queue, removeToast]
  )

  useEffect(() => {
    const api = overlayApiRef.current
    if (!api) return

    const offIntent = api.onIntent(handleOverlayIntent)
    // The overlay is not inside the main DOM, so HeroUI's own region hover
    // cannot see it. The component combines this with readiness into one pause,
    // keeping the queue as the only timer.
    const offInteraction = api.onInteraction(setIsOverlayInteractionPaused)
    const offReady = api.onReady((isReady) => {
      setIsOverlayReady(isReady)
      // A ready overlay owns presentation again, including after a recovery.
      if (isReady) setIsOverlayFailed(false)
    })
    const offUnavailable = api.onUnavailable(handleOverlayFailure)

    return () => {
      offIntent()
      offInteraction()
      offReady()
      offUnavailable()
      queue.resumeAll()
    }
  }, [handleOverlayFailure, handleOverlayIntent, queue])

  return (
    <Toast.Provider
      {...TOAST_PROVIDER_PROPS}
      aria-label={t('notifications')}
      queue={queue}
      // While the native mirror is active this stack remains the queue/timer
      // owner, but it must not paint a second copy over the page. Hiding it also
      // keeps its duplicate live region out of the accessibility tree; the
      // visible native mirror is the announced one.
      className={isOverlayActive ? 'toast-underlay' : undefined}
    >
      {({ toast: queuedToast }) => {
        const payload = queuedToast.content
        return (
          <ToastQueueRow
            heroToast={queuedToast}
            toast={payload.toast}
            onRemove={() => queue.close(queuedToast.key)}
          />
        )
      }}
    </Toast.Provider>
  )
})

export default ToastContainer
