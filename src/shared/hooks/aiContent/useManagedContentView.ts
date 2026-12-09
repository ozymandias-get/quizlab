import type { AiContentController } from '@shared-core/types/aiContent'
import type { AiViewSource } from '@shared-core/types/aiView'

import { createAiContentController } from '@shared/hooks/aiContent/createAiContentController'
import { useAiContentLifecycle } from '@shared/hooks/aiContent/useAiContentLifecycle'
import { useAiViewHost } from '@shared/hooks/aiContent/useAiViewHost'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

/** Stable, collision-free identity for one mounted host placeholder. */
let hostTokenCounter = 0
const createHostToken = (): string => `host-${(hostTokenCounter++).toString(36)}`

interface UseManagedContentViewOptions {
  viewId: string
  source: AiViewSource
  /** Entry URL replayed on attach; validated in the main process. */
  restoredUrl?: string
  /** Whether a remote view should exist at all. `false` destroys it. */
  isEnabled: boolean
  /**
   * Whether this host is the single writer that may position the native view.
   * Only the active surface / active tab sets this, which keeps a stale host
   * from overwriting the live one.
   */
  isHostOwner: boolean
  /** Whether the native view should currently be on screen. */
  visible: boolean
  /**
   * Keep the view hidden until its first load completes, so a splash can be
   * shown underneath it. Once revealed the view is never hidden again for
   * in-page navigations.
   */
  revealAfterFirstLoad?: boolean
  /** Hide the view while a fatal load error is displayed over it. */
  hideWhenError?: boolean
  modelId: string
  /**
   * Reports a non-fatal view problem to the user.
   *
   * Passed in rather than read from `@app/providers` because this hook is
   * shared by two features and sits *below* the composition root: reaching up
   * for the toast hook made `src/shared` depend on `src/app`.
   */
  showWarning: (message: string) => void
  onUrlChange?: (url: string) => void
  onPageSettled?: (controller: AiContentController) => void
  /** Publishes the controller so messaging / selector consumers can address it. */
  registerContent?: (controller: AiContentController | null, expected?: AiContentController) => void
}

interface UseManagedContentViewResult {
  isLoading: boolean
  error: string | null
  hasLoadedOnce: boolean
  handleRetry: () => void
  setHostElement: (element: HTMLDivElement | null) => void
  reload: () => void
}

/**
 * Binds one React host placeholder to one main-process `WebContentsView`.
 *
 * Owns the whole handshake — create, position, reveal, release — so a caller
 * never has to reason about native view lifetime. Three rules make it safe to
 * call from several places at once:
 *
 * - the view is keyed by `viewId`, so a surface swap (focus mode) attaches the
 *   same view again instead of building a second one;
 * - unmounting releases the host claim but does not destroy the view, so an
 *   inactive tab keeps its conversation and a focus-mode swap is a pure
 *   reposition;
 * - `isEnabled: false` *is* a destroy (sleep, no site): the content
 *   identity is being replaced, not moved.
 *
 * Because unmount is a host event, closing a tab or evicting it from the
 * `maxAliveTabs` LRU cannot be expressed here — the component is already gone by
 * then. That teardown is owned one level up by `useManagedViewRetirement`.
 */
export function useManagedContentView({
  viewId,
  source,
  restoredUrl,
  isEnabled,
  isHostOwner,
  visible: isVisible,
  revealAfterFirstLoad: shouldRevealAfterFirstLoad = false,
  hideWhenError: shouldHideWhenError = false,
  modelId,
  showWarning,
  onUrlChange,
  onPageSettled,
  registerContent
}: UseManagedContentViewOptions): UseManagedContentViewResult {
  const { t } = useTranslation()

  const hostTokenRef = useRef<string | null>(null)
  if (hostTokenRef.current === null) hostTokenRef.current = createHostToken()
  const hostToken = hostTokenRef.current

  const controller = useMemo(
    () => createAiContentController({ viewId, source }),
    // `source` is a stable object literal per call site; the viewId is the
    // identity that matters, a changed model arrives as a new source object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewId, source.kind, 'modelId' in source ? source.modelId : source.appId]
  )

  useEffect(() => {
    return () => controller.dispose()
  }, [controller])

  const onUrlChangeRef = useRef(onUrlChange)
  const onPageSettledRef = useRef(onPageSettled)
  useEffect(() => {
    onUrlChangeRef.current = onUrlChange
    onPageSettledRef.current = onPageSettled
  })

  const handleCrashRecovery = useCallback(() => {
    // A replacement must resume where the user actually is, not at the entry URL
    // this host captured when it mounted. The controller mirrors every main-frame
    // navigation, and `recreate()` without an argument replays that URL; passing
    // `restoredUrl` here sent a crash back to the provider's home page and lost
    // the conversation the retry was meant to save.
    void controller.recreate()
  }, [controller])

  const { isLoading, error, hasLoadedOnce, handleRetry } = useAiContentLifecycle({
    currentAI: modelId,
    controller,
    // A sleeping tab owns a controller object but no remote view. Publishing it
    // would make `hasActiveContent` true and enable reload/picker actions that
    // have nothing to address.
    registerContent: isEnabled ? registerContent : undefined,
    t,
    showWarning,
    onUrlChange: (url) => onUrlChangeRef.current?.(url),
    onPageSettled: (content) => onPageSettledRef.current?.(content),
    onCrashRecoveryRequested: handleCrashRecovery
  })

  useEffect(() => {
    if (!isEnabled) {
      void controller.destroy()
      return
    }
    void controller.attach(restoredUrl)
  }, [controller, isEnabled, restoredUrl])

  useEffect(() => {
    if (!isEnabled) return
    return () => {
      void controller.releaseHost(hostToken)
    }
  }, [controller, hostToken, isEnabled])

  const isNativeVisible =
    isVisible &&
    (!shouldRevealAfterFirstLoad || hasLoadedOnce) &&
    (!shouldHideWhenError || error === null)

  const { setHostElement, republish } = useAiViewHost({
    viewId,
    hostToken,
    isHostOwner,
    visible: isNativeVisible
  })

  const republishRef = useRef(republish)
  republishRef.current = republish

  /**
   * Guarantees the geometry reaches a view the main process actually owns.
   *
   * `syncAiViewHost` drops a message naming a view it does not have yet, and the
   * host drops its own repeats of an unchanged rectangle, so the very first sync
   * is lost whenever it beats the attach — attach is a round trip that resolves
   * the target first, and a custom platform reads its registry off disk while it
   * does. Re-publishing the moment main confirms the view exists closes that
   * window for every path that creates one: attach, wake, crash recovery.
   */
  useEffect(() => {
    if (!isEnabled) return
    return controller.subscribeReady?.((isReady) => {
      if (isReady) republishRef.current()
    })
  }, [controller, isEnabled])

  const reload = useCallback(() => {
    void controller.reload?.()
  }, [controller])

  return {
    isLoading,
    error,
    hasLoadedOnce,
    handleRetry,
    setHostElement,
    reload
  }
}
