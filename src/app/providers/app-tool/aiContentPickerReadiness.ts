import type { AiContentController, AiContentRef } from '@shared-core/types/aiContent'

export type PickerReadinessReason = 'dom-ready' | 'did-stop-loading' | 'catchup-ready-state'

function abortError(): Error {
  return new DOMException('Aborted', 'AbortError')
}

/**
 * Promise scaffolding both readiness waits share: an already-aborted signal
 * rejects before subscribing, an abort mid-wait runs the subscription cleanup
 * and rejects, and a readiness resolve runs the same cleanup first. Every
 * cleanup handed in here is idempotent (the readiness subscription guards on
 * its own disposed flag), so resolve-after-cleanup cannot double-dispose.
 */
function withAbortSignal<T>(
  signal: AbortSignal,
  register: (resolve: (value: T) => void) => () => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError())
      return
    }

    let cleanup: (() => void) | null = null

    const handleAbort = () => {
      cleanup?.()
      cleanup = null
      reject(abortError())
    }

    signal.addEventListener('abort', handleAbort, { once: true })

    const resolveWithCleanup = (value: T) => {
      cleanup?.()
      cleanup = null
      signal.removeEventListener('abort', handleAbort)
      resolve(value)
    }

    cleanup = register(resolveWithCleanup)
  })
}

/**
 * Resolves once the managed view exists in the main process.
 *
 * Replaces the old "the `<webview>` element is mounted" check: readiness is now
 * reported by `AiContentController.subscribeReady`, so nothing has to observe a
 * DOM node that no longer exists.
 */
export function waitForContentReady(
  controller: AiContentController,
  signal: AbortSignal
): Promise<void> {
  if (controller.isReady?.() === true) return Promise.resolve()

  const subscribe = controller.subscribeReady
  if (!subscribe) {
    return Promise.reject(new Error('AiContentController.subscribeReady is required'))
  }

  return withAbortSignal(signal, (resolve) =>
    subscribe((isReady) => {
      if (isReady) resolve(undefined)
    })
  )
}

/**
 * One-shot picker injection readiness (dom-ready, did-stop-loading, or a
 * document.readyState catch-up for events that fired before we subscribed).
 */
export function oncePickerReady(
  controller: AiContentController,
  signal: AbortSignal
): Promise<PickerReadinessReason> {
  return withAbortSignal(signal, (resolve) =>
    subscribePickerReadiness(controller, { signal, onReady: resolve })
  )
}

interface SubscribePickerReadinessOptions {
  /** When aborted, readiness callbacks must not fire. */
  signal?: AbortSignal
  onReady: (reason: PickerReadinessReason) => void
}

function subscribePickerReadiness(
  controller: AiContentRef,
  options: SubscribePickerReadinessOptions
): () => void {
  const { signal, onReady } = options

  if (!controller) return () => {}

  let isDisposed = false
  let isFulfilled = false

  const tryFulfill = (reason: PickerReadinessReason) => {
    if (isDisposed || isFulfilled || signal?.aborted) return

    isFulfilled = true
    isDisposed = true
    cleanupListeners()
    if (signal) signal.removeEventListener('abort', handleAbort)
    onReady(reason)
  }

  const handleDomReady = () => tryFulfill('dom-ready')
  const handleStopLoading = () => tryFulfill('did-stop-loading')

  const handleAbort = () => {
    if (isDisposed) return
    isDisposed = true
    cleanupListeners()
  }

  const cleanupListeners = () => {
    for (const unsubscribe of unsubscribes) unsubscribe()
    unsubscribes.length = 0
  }

  const unsubscribes: Array<() => void> = []

  if (typeof controller.subscribeEvent === 'function') {
    unsubscribes.push(controller.subscribeEvent('dom-ready', handleDomReady))
    unsubscribes.push(controller.subscribeEvent('did-stop-loading', handleStopLoading))
  }

  // ReadyState catch-up for events that already fired before we subscribed.
  const runCatchup = async () => {
    if (
      isDisposed ||
      isFulfilled ||
      signal?.aborted ||
      typeof controller.executeJavaScript !== 'function'
    ) {
      return
    }

    try {
      const readyState = await controller.executeJavaScript('document.readyState')
      if (
        !isDisposed &&
        !isFulfilled &&
        !signal?.aborted &&
        (readyState === 'interactive' || readyState === 'complete')
      ) {
        tryFulfill('catchup-ready-state')
      }
    } catch {
      // Ignore; lifecycle events remain subscribed.
    }
  }

  queueMicrotask(() => void runCatchup())

  if (signal) {
    if (signal.aborted) {
      handleAbort()
      return () => {}
    }
    signal.addEventListener('abort', handleAbort, { once: true })
  }

  return () => {
    if (isDisposed) return
    isDisposed = true
    cleanupListeners()
    if (signal) signal.removeEventListener('abort', handleAbort)
  }
}
