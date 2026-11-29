import type { WebContents } from 'electron'
import { WebContentsView } from 'electron'

import type { AiViewAttachRequest, AiViewAttachResponse } from '../../../shared/types/aiView.js'
import { applyRemoteContentSecurity } from '../../app/window/remoteContentSecurity.js'
import { setupAiSession } from '../../app/window/sessions.js'
import { getMainWindow } from '../../app/windowManager.js'
import { Logger } from '../../core/logger.js'
import { CHROME_USER_AGENT } from '../ai/aiManager.js'
import { installAiViewContextMenu } from './aiViewContextMenu.js'
import { parseViewId } from './aiViewContract.js'
import { bridgeWebContentsEvents } from './aiViewEventBridge.js'
import { releaseHostClaims } from './aiViewHostSync.js'
import { installChatGptShortcutGuard, isChatGptViewPartition } from './aiViewKeyboardGuard.js'
import {
  commitLoadState,
  emit,
  enqueueLifecycle,
  getManagedAiView,
  isAlive,
  lifecycleTails,
  type ManagedAiView,
  nextGeneration,
  settlePendingNavigation,
  snapshotOf,
  sourceKeyOf,
  views
} from './aiViewState.js'
import { type AiViewTarget, resolveAiViewTarget, resolveEntryUrl } from './aiViewTargets.js'

/**
 * Attach and destroy for managed views.
 *
 * Both run inside a view's lifecycle slot, so a destroy that arrives while an
 * attach is still resolving its target cannot miss the view that attach is
 * about to create. The queue itself lives in the state module; this one only
 * describes what an attach and a teardown do once it is their turn.
 */

/**
 * Options only the main process can pass to an attach.
 *
 * The IPC contract builds its attach request from `viewId`, `source` and
 * `restoredUrl` only, so a renderer cannot mark its own view as a verification
 * view or opt out of background throttling through this path.
 */
export interface AiViewAttachOptions {
  /** Non-null makes the view a temporary, host-less verification surface. */
  verificationOwner?: string
}

/**
 * Geometry given to a verification view.
 *
 * A hidden `WebContentsView` still lays out its document, but only at a real
 * size. The zero-sized bounds used for a not-yet-attached view collapse every
 * `getBoundingClientRect()` to zero, which makes the selector verifier and the
 * composer discovery treat every element as invisible. The view itself stays
 * hidden (`setVisible(false)`), so this rectangle is never painted; it only
 * gives the page a normal desktop viewport to render into.
 */
const VERIFICATION_VIEW_BOUNDS = { x: 0, y: 0, width: 1280, height: 800 } as const

/**
 * Chrome's desktop user agent keeps provider sites on their desktop layout,
 * which is what the `<webview useragent>` attribute used to do. The manager
 * applies it per view so the renderer cannot override it.
 */
function applyUserAgent(webContents: WebContents): void {
  if (!CHROME_USER_AGENT) return
  try {
    webContents.setUserAgent(CHROME_USER_AGENT)
  } catch (error) {
    Logger.warn('[AiView] Failed to apply user agent:', error)
  }
}

/**
 * Best-effort teardown for a view whose setup threw before the caller had a
 * usable entry to destroy.
 *
 * If registration already happened, the normal `destroyEntry` path removes the
 * map slot, native child and listeners. Before registration, only the detached
 * `WebContents` and any listeners installed so far need to be closed.
 */
function cleanupPartialAttach(viewId: string, entry: ManagedAiView): void {
  if (views.get(viewId) === entry) {
    try {
      destroyEntry(viewId)
    } catch (error) {
      Logger.warn('[AiView] Failed to retire a partially attached view:', error)
    }
    return
  }
  try {
    entry.disposeBridge()
  } catch (error) {
    Logger.warn('[AiView] Failed to detach a partial bridge:', error)
  }
  try {
    entry.disposeKeyboardGuard()
  } catch (error) {
    Logger.warn('[AiView] Failed to remove a partial keyboard guard:', error)
  }
  try {
    entry.disposeContextMenu()
  } catch (error) {
    Logger.warn('[AiView] Failed to remove a partial context menu:', error)
  }
  try {
    entry.view.setVisible(false)
  } catch {
    // The view was never registered with the window.
  }
  try {
    if (!entry.webContents.isDestroyed()) entry.webContents.close()
  } catch (error) {
    Logger.warn('[AiView] Failed to close a partial WebContents:', error)
  }
}

/**
 * The body of an attach, run inside this view's lifecycle slot.
 *
 * Every early return here is a *re-attach* onto a view that is already alive,
 * which is the normal shape of a focus-mode handoff and of a tab coming back
 * from behind AI Home. The snapshot it returns is what tells the new host that
 * the guest has already painted, so the native view can be revealed immediately
 * instead of waiting for a `did-stop-loading` that will never fire again.
 */
function attachResolved(
  viewId: string,
  request: AiViewAttachRequest,
  target: AiViewTarget,
  options: AiViewAttachOptions
): AiViewAttachResponse {
  const sourceKey = sourceKeyOf(request.source)
  const verificationOwner = options.verificationOwner ?? null
  const current = views.get(viewId)
  const existing = isAlive(current) ? current : null
  if (existing && existing.sourceKey === sourceKey && existing.partition === target.partition) {
    const window = getMainWindow()
    if (window && !window.isDestroyed()) {
      const children = (window.contentView as unknown as { children?: unknown[] })?.children
      if (Array.isArray(children) && !children.includes(existing.view)) {
        window.contentView.addChildView(existing.view)
      }
    }
    releaseHostClaims(existing)
    return { ...snapshotOf(existing) }
  }
  // A destroyed-but-not-yet-removed entry still owns a child view. Replacing the
  // map slot without retiring it would leave that native child on the window and
  // the old bridge attached for the rest of the session.
  if (current) destroyEntry(viewId)

  const window = getMainWindow()
  if (!window || window.isDestroyed()) throw new Error('main_window_unavailable')

  try {
    setupAiSession(target.partition)
  } catch (error) {
    // Never attach a guest to a partition whose deny-by-default permission
    // policy could not be installed: falling back to Electron defaults would
    // silently grant capabilities the app meant to withhold.
    Logger.error('[AiView] Session security setup failed; refusing to attach the view:', {
      viewId,
      partition: target.partition,
      error
    })
    throw new Error(
      `session_setup_failed: ${error instanceof Error ? error.message : String(error)}`
    )
  }

  const view = new WebContentsView({
    webPreferences: {
      partition: target.partition,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      plugins: false,
      // A verification view is never painted, but it still has to hydrate and
      // render its SPA. Throttling a hidden view would delay the very composer
      // readiness the verification waits for; normal user views keep Electron's
      // default to preserve their battery behaviour.
      backgroundThrottling: verificationOwner === null
    }
  })

  const webContents = view.webContents
  const generation = nextGeneration()
  const entry: ManagedAiView = {
    view,
    webContents,
    viewId,
    sourceKey,
    target,
    partition: target.partition,
    currentUrl: resolveEntryUrl(target, request.restoredUrl ?? null),
    // The entry load is kicked off below and its `did-start-loading` arrives
    // asynchronously, so the entry starts out already loading. Reporting it as
    // idle would let a host conclude the guest settled with nothing to show.
    isLoading: true,
    hasLoadedOnce: false,
    loadError: null,
    generation,
    documentRevision: 1,
    visible: false,
    shown: false,
    bounds: null,
    appliedBorderRadius: null,
    radiusFailureLogged: null,
    hostToken: null,
    verificationOwner,
    pendingNavigationUrl: null,
    pendingNavigationStartedAt: 0,
    pendingNavigationEpoch: 0,
    disposeBridge: () => {},
    disposeKeyboardGuard: () => {},
    disposeContextMenu: () => {}
  }

  try {
    const disposeBridge = bridgeWebContentsEvents({
      viewId,
      generation,
      webContents,
      emit,
      onLoadStateChange: (change) => {
        // A destroyed view's bridge is detached, but a late event could still be
        // queued; it must not resurrect state in whatever replaced it.
        if (views.get(viewId)?.generation !== generation) return
        commitLoadState(entry, change)
      }
    })
    entry.disposeBridge = disposeBridge

    applyUserAgent(webContents)
    applyRemoteContentSecurity({ webContents, partition: target.partition })
    // ChatGPT's sidebar toggle is the one guest binding that collides with a
    // QuizLab shortcut. Only that provider gets a guard; every other site keeps
    // its own keyboard behaviour. The PDF screenshot accelerator is untouched:
    // it lives on the PDF context menu in the main renderer, not in a guest view.
    if (isChatGptViewPartition(target.partition)) {
      entry.disposeKeyboardGuard = installChatGptShortcutGuard(webContents)
    }
    // A guest page has no context menu of its own in Electron, so every managed
    // view gets the clipboard menu, not just the provider that reported it.
    entry.disposeContextMenu = installAiViewContextMenu(webContents)

    views.set(viewId, entry)
    window.contentView.addChildView(view)
    view.setVisible(false)
    view.setBounds(
      verificationOwner === null
        ? { x: 0, y: 0, width: 0, height: 0 }
        : { ...VERIFICATION_VIEW_BOUNDS }
    )
    // `shown` starts false and applyVisibility() only mutes on a state change,
    // so an initially hidden view must be muted explicitly. Otherwise a guest
    // can play audio from attach until its first show (or forever if never shown).
    if (!webContents.isDestroyed()) {
      try {
        webContents.setAudioMuted(true)
      } catch {
        // Older Electron builds may not expose muting; degrade gracefully.
      }
    }

    webContents.once('destroyed', () => {
      entry.disposeKeyboardGuard()
      if (views.get(viewId)?.generation !== generation) return
      // An unexpected `destroyed` (a guest that closed itself, a renderer teardown
      // Electron initiated) leaves the native child of the window behind unless it
      // is retired here. Queue it behind any lifecycle operation already running so
      // this cleanup cannot race a re-attach for the same id.
      void enqueueLifecycle(viewId, () => {
        if (views.get(viewId)?.generation !== generation) return false
        return destroyEntry(viewId)
      })
    })

    const entryUrl = entry.currentUrl
    entry.pendingNavigationUrl = entryUrl
    entry.pendingNavigationStartedAt = Date.now()
    const initialNavigationEpoch = ++entry.pendingNavigationEpoch
    void webContents.loadURL(entryUrl).then(
      () => settlePendingNavigation(entry, initialNavigationEpoch),
      (error: unknown) => {
        settlePendingNavigation(entry, initialNavigationEpoch)
        Logger.warn('[AiView] Initial load failed:', { viewId, error })
      }
    )

    return { ...snapshotOf(entry) }
  } catch (error) {
    cleanupPartialAttach(viewId, entry)
    throw error
  }
}

export function attachAiView(
  request: AiViewAttachRequest,
  options: AiViewAttachOptions = {}
): Promise<AiViewAttachResponse> {
  const viewId = parseViewId(request?.viewId)
  if (!viewId) return Promise.reject(new Error('invalid_view_id'))

  return enqueueLifecycle(viewId, async () => {
    const target = await resolveAiViewTarget(request.source)
    if (!target) throw new Error('unknown_view_target')
    return attachResolved(viewId, request, target, options)
  })
}

/**
 * Tears a view down synchronously. Only ever called from inside that view's
 * lifecycle slot (or from `destroyAllAiViews`, which drains the queues first), so
 * it cannot race a pending attach for the same id.
 */
function destroyEntry(viewId: string): boolean {
  const entry = views.get(viewId)
  if (!entry) return false
  views.delete(viewId)

  try {
    entry.disposeBridge()
  } catch (error) {
    Logger.warn('[AiView] Failed to detach listeners:', error)
  }

  try {
    entry.disposeKeyboardGuard()
  } catch (error) {
    Logger.warn('[AiView] Failed to remove keyboard guard:', error)
  }

  try {
    entry.disposeContextMenu()
  } catch (error) {
    Logger.warn('[AiView] Failed to remove context menu:', error)
  }

  const window = getMainWindow()
  if (window && !window.isDestroyed()) {
    try {
      window.contentView.removeChildView(entry.view)
    } catch (error) {
      Logger.warn('[AiView] removeChildView failed:', error)
    }
  }

  try {
    entry.view.setVisible(false)
  } catch {
    // View may already be detached.
  }

  if (!entry.webContents.isDestroyed()) {
    // `close()` is Electron's teardown for a WebContents we own: it drops the
    // renderer process instead of leaving an orphaned one behind.
    //
    // Guarded like every other teardown step above. It runs last, once the map
    // entry is already deleted and the view is off the window, so a throw here
    // could not be recovered from anyway — letting it escape would only reject
    // destroyAiView() and make destroyAllAiViews()'s Promise.all bail out
    // before it awaited its siblings.
    try {
      entry.webContents.close()
    } catch (error) {
      Logger.warn('[AiView] webContents.close() failed:', error)
    }
  }

  return true
}

/**
 * Retires a view, queued behind whatever lifecycle operation is already running
 * for the same id. A destroy that arrives while an attach is still resolving its
 * target therefore runs *after* that attach and cannot miss the view it is meant
 * to close.
 */
export function destroyAiView(viewId: string): Promise<boolean> {
  const id = parseViewId(viewId)
  if (!id) return Promise.resolve(false)
  return enqueueLifecycle(id, () => destroyEntry(id))
}

/**
 * Ends a verification-only view.
 *
 * The owner check is what prevents a stale verification from closing a view it
 * no longer owns. A host claim (however unlikely for an id the renderer never
 * received) flips the view into user-owned territory: it is released from the
 * verification owner and kept, exactly like a user view is never destroyed by a
 * background check.
 */
export function releaseVerificationAiView(viewId: string, owner: string): Promise<boolean> {
  const id = parseViewId(viewId)
  if (!id) return Promise.resolve(false)
  // The ownership check and the destroy run in the same lifecycle slot. A host
  // claim or a replacement that lands while this is queued is therefore seen at
  // the moment of destruction, not at enqueue time.
  return enqueueLifecycle(id, () => {
    const entry = getManagedAiView(id)
    if (!entry || entry.verificationOwner !== owner) return false
    if (entry.hostToken !== null || entry.visible) {
      entry.verificationOwner = null
      Logger.warn('[AiView] A verification view was adopted by a host; keeping it:', { id })
      return false
    }
    return destroyEntry(id)
  })
}

export function destroyAllAiViews(): Promise<void> {
  // Ids with a queued-but-unfinished lifecycle operation are included: their view
  // does not exist yet, so listing `views` alone would let a pending attach
  // create a WebContents during shutdown.
  const ids = new Set([...views.keys(), ...lifecycleTails.keys()])
  return Promise.all([...ids].map((viewId) => destroyAiView(viewId))).then(() => undefined)
}
