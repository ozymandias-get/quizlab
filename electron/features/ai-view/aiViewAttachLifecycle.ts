import type { WebContents } from 'electron'
import { WebContentsView } from 'electron'

import type { AiViewAttachRequest, AiViewAttachResponse } from '../../../shared/types/aiView.js'
import { applyRemoteContentSecurity } from '../../app/window/remoteContentSecurity.js'
import { setupAiSession } from '../../app/window/sessions.js'
import { getMainWindow } from '../../app/windowManager.js'
import { beginPartitionAttach } from '../../core/livePartitionRegistry.js'
import { Logger } from '../../core/logger.js'
import { CHROME_USER_AGENT } from '../ai/aiManager.js'
import { noteFocusedSurface, raiseToastOverlay } from '../toast-overlay/toastOverlayView.js'
import { installAiViewContextMenu } from './aiViewContextMenu.js'
import { parseViewId } from './aiViewContract.js'
import { bridgeWebContentsEvents } from './aiViewEventBridge.js'
import { releaseHostClaims } from './aiViewHostSync.js'
import { installChatGptShortcutGuard, isChatGptViewPartition } from './aiViewKeyboardGuard.js'
import {
  commitLoadState,
  emit,
  enqueueLifecycle,
  isAlive,
  isPlatformDeletionInProgress,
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

interface LivePartitionClaim {
  release: () => void
  /** Set once the claim belongs to the guest (or was already released). */
  transferred: boolean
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
    if (!entry.webContents.isDestroyed()) {
      // An unregistered partial guest must enter the same pending-close ledger
      // as a normal teardown: a failed close keeps it visible to platform
      // deletion, and the partition stays protected until `destroyed` arrives.
      requestGuestClose(entry)
    }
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
  claim: LivePartitionClaim
): AiViewAttachResponse {
  const sourceKey = sourceKeyOf(request.source)
  const current = views.get(viewId)
  const existing = isAlive(current) ? current : null
  if (existing && existing.sourceKey === sourceKey && existing.partition === target.partition) {
    // The existing guest already owns the partition; this attach only borrowed
    // one more live reference while it waited for a sweep to finish.
    claim.transferred = true
    claim.release()
    const window = getMainWindow()
    if (window && !window.isDestroyed()) {
      const children = (window.contentView as unknown as { children?: unknown[] })?.children
      if (Array.isArray(children) && !children.includes(existing.view)) {
        window.contentView.addChildView(existing.view)
      }
      // A re-attach may have re-added the managed view above the toast overlay.
      raiseToastOverlay()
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

  let view: WebContentsView
  try {
    view = new WebContentsView({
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
        plugins: false
      }
    })
  } catch (error) {
    // The guest never existed, so the attach's live reference must be returned
    // instead of waiting for a `destroyed` event that will never fire.
    claim.transferred = true
    claim.release()
    throw error
  }

  const webContents = view.webContents
  // Hold the partition until Chromium really destroys this guest. A destroy
  // entry leaves `views` before `close()` settles, so releasing there would
  // re-expose a partition that is still winding down to a disk sweep.
  webContents.once('destroyed', claim.release)
  // From this point the guest owns the live reference. A later setup failure
  // must not release it early: close() is asynchronous and the partition stays
  // protected until `destroyed` fires.
  claim.transferred = true
  if (webContents.isDestroyed()) claim.release()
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
    // The overlay is a sibling native view. Adding this one puts it on top, so
    // the toast layer has to be raised again or the next tab would cover it.
    raiseToastOverlay()
    webContents.on('focus', () => noteFocusedSurface('ai', viewId))
    view.setVisible(false)
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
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
    // The claim was already transferred to the guest above. `cleanupPartialAttach`
    // closes it (through the pending-close ledger); only `destroyed` releases
    // the partition, so an asynchronous close cannot be outrun by a sweep.
    cleanupPartialAttach(viewId, entry)
    throw error
  }
}

function isDeletionBlocked(source: AiViewAttachRequest['source']): boolean {
  return source.kind === 'ai-platform' && isPlatformDeletionInProgress(source.modelId)
}

export function attachAiView(request: AiViewAttachRequest): Promise<AiViewAttachResponse> {
  const viewId = parseViewId(request?.viewId)
  if (!viewId) return Promise.reject(new Error('invalid_view_id'))
  if (isDeletionBlocked(request.source)) {
    return Promise.reject(new Error('platform_deletion_in_progress'))
  }

  return enqueueLifecycle(viewId, async () => {
    // The attach may have been queued before the deletion began. Re-check
    // before the target read and once more after it: the store read is the
    // only await between "this platform is still allowed" and creating a
    // WebContentsView.
    if (isDeletionBlocked(request.source)) throw new Error('platform_deletion_in_progress')

    const target = await resolveAiViewTarget(request.source)
    if (!target) throw new Error('unknown_view_target')
    if (isDeletionBlocked(request.source)) throw new Error('platform_deletion_in_progress')

    // Register ownership before the native guest exists, after waiting for a
    // destructive sweep of the same partition. This is the only partition-wide
    // wait in the attach path; other partitions are unaffected.
    const claim: LivePartitionClaim = {
      release: await beginPartitionAttach(target.partition),
      transferred: false
    }
    try {
      // The wait above can outlive the platform record. Re-check the deletion
      // guard first, then re-resolve the target: a deletion that finished while
      // we waited has already removed its guard, so the stale target would
      // otherwise recreate a removed platform's partition.
      if (isDeletionBlocked(request.source)) {
        throw new Error('platform_deletion_in_progress')
      }
      const currentTarget = await resolveAiViewTarget(request.source)
      if (
        !currentTarget ||
        currentTarget.partition !== target.partition ||
        currentTarget.url !== target.url
      ) {
        throw new Error('unknown_view_target')
      }
      // The target read is async too. A deletion that began or finished during
      // it is caught by this final synchronous check, immediately before the
      // view is created.
      if (isDeletionBlocked(request.source)) {
        throw new Error('platform_deletion_in_progress')
      }
      return attachResolved(viewId, request, currentTarget, claim)
    } catch (error) {
      if (!claim.transferred) claim.release()
      throw error
    }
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
    // The close is asynchronous even though this call is not: the record keeps
    // the guest visible to a platform deletion until the real `destroyed`
    // event, without making the normal tab close wait for it.
    requestGuestClose(entry)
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
 * A close that was requested but has not produced `destroyed` yet.
 *
 * Electron's `close()` with the default options does not wait for
 * `beforeunload`, but the WebContents is not necessarily destroyed in the same
 * tick. A real Electron probe showed `isDestroyed()` still false immediately
 * and after a 0 ms timer; the `destroyed` event arrives later. Wiping the
 * partition before that event would let the still-live page write its session
 * back. The timeout only covers a close that never settles; it is not a retry
 * loop.
 */
const PLATFORM_VIEW_CLOSE_TIMEOUT_MS = 1000

type PlatformViewDeletionResult = 'closed' | 'not_owned' | 'close_failed'

/**
 * A guest whose close was requested by the normal teardown path but has not
 * produced `destroyed` yet.
 *
 * `destroyEntry()` removes the view from `views` before it calls `close()`, so
 * a platform deletion that starts in that window cannot find it by scanning
 * the map. The record keeps the source identity and WebContents until the
 * real `destroyed` event arrives, which is what the deletion path has to await
 * before it wipes the partition.
 *
 * One record per WebContents, not per view id: the same id can be re-attached
 * to another platform while the old guest is still closing.
 */
interface PendingGuestClose {
  sourceKey: string
  webContents: WebContents
  destroyed: boolean
  closeFailed: boolean
  waiters: Set<(destroyed: boolean) => void>
}

const pendingGuestCloses = new Map<WebContents, PendingGuestClose>()

function settlePendingGuestClose(record: PendingGuestClose): void {
  if (record.destroyed) return
  record.destroyed = true
  pendingGuestCloses.delete(record.webContents)
  // A waiter removes itself from the set; deleting the current entry during
  // Set iteration is safe.
  for (const waiter of record.waiters) waiter(true)
  record.waiters.clear()
}

function trackPendingGuestClose(entry: ManagedAiView): PendingGuestClose {
  const existing = pendingGuestCloses.get(entry.webContents)
  if (existing) return existing

  const record: PendingGuestClose = {
    sourceKey: entry.sourceKey,
    webContents: entry.webContents,
    destroyed: entry.webContents.isDestroyed(),
    closeFailed: false,
    waiters: new Set()
  }

  if (!record.destroyed) {
    entry.webContents.once('destroyed', () => settlePendingGuestClose(record))
  }
  pendingGuestCloses.set(entry.webContents, record)
  return record
}

function requestGuestClose(entry: ManagedAiView): PendingGuestClose {
  const record = trackPendingGuestClose(entry)
  if (record.destroyed) return record

  try {
    entry.webContents.close()
    record.closeFailed = false
  } catch (error) {
    record.closeFailed = true
    Logger.warn('[AiView] webContents.close() failed:', error)
  }

  return record
}

function waitForPendingGuestClose(record: PendingGuestClose): Promise<boolean> {
  if (record.destroyed) return Promise.resolve(true)
  if (record.closeFailed) return Promise.resolve(false)

  return new Promise((resolve) => {
    let settled = false
    let timeout: NodeJS.Timeout | null = null

    const finish = (destroyed: boolean) => {
      if (settled) return
      settled = true
      record.waiters.delete(finish)
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      resolve(destroyed)
    }

    record.waiters.add(finish)
    timeout = setTimeout(() => finish(false), PLATFORM_VIEW_CLOSE_TIMEOUT_MS)
  })
}

/**
 * Waits for every closing guest of one platform.
 *
 * The records are collected after the queued strict destroys have run, because
 * a normal destroy that was already ahead in the per-view queue creates its
 * pending-close record there. A failed close, or a close that does not settle
 * within the existing 1000 ms bound, keeps the record for a later retry and
 * makes the deletion fail instead of wiping a live session.
 */
async function waitForPendingPlatformCloses(sourceKey: string): Promise<boolean> {
  const records: PendingGuestClose[] = []
  for (const record of pendingGuestCloses.values()) {
    if (record.sourceKey !== sourceKey) continue
    // A WebContents already destroyed is closed even when its event was
    // missed; settle removes the record and any waiter.
    if (record.webContents.isDestroyed()) {
      settlePendingGuestClose(record)
      continue
    }
    if (!record.destroyed) records.push(record)
  }
  if (records.length === 0) return true

  for (const record of records) {
    if (!record.closeFailed || record.destroyed) continue
    // The normal path already reported the close failure. Try once more here;
    // if it fails again the platform stays and the user can retry.
    try {
      record.webContents.close()
      record.closeFailed = false
    } catch (error) {
      record.closeFailed = true
      Logger.warn('[AiView] Retrying a pending platform close failed:', error)
    }
  }

  if (records.some((record) => record.closeFailed && !record.destroyed)) return false

  const results = await Promise.all(records.map((record) => waitForPendingGuestClose(record)))
  return results.every(Boolean)
}

function closeWebContentsForPlatformDeletion(entry: ManagedAiView): Promise<boolean> {
  const webContents = entry.webContents
  if (webContents.isDestroyed()) return Promise.resolve(true)

  return new Promise((resolve) => {
    let settled = false
    let timeout: NodeJS.Timeout | null = null

    const finish = (destroyed: boolean) => {
      if (settled) return
      settled = true
      try {
        webContents.removeListener('destroyed', onDestroyed)
      } catch {
        // A WebContents that has already emitted `destroyed` may reject
        // listener operations; the event has done its job.
      }
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      resolve(destroyed)
    }

    const onDestroyed = () => finish(true)

    webContents.once('destroyed', onDestroyed)
    timeout = setTimeout(() => finish(false), PLATFORM_VIEW_CLOSE_TIMEOUT_MS)

    try {
      webContents.close()
    } catch (error) {
      Logger.warn('[AiView] webContents.close() failed for a deleting platform:', error)
      finish(false)
    }
  })
}

/**
 * Strict teardown used only by platform deletion.
 *
 * The sourceKey is checked again when the queued operation actually runs: the
 * same view id may have been re-attached to another platform while this
 * destroy waited behind an attach in the per-view queue. Only the expected
 * platform is closed; a missing or re-owned view is already safe for this
 * deletion.
 */
function destroyAiViewForPlatformDeletion(
  viewId: string,
  expectedSourceKey: string
): Promise<PlatformViewDeletionResult> {
  const id = parseViewId(viewId)
  if (!id) return Promise.resolve('not_owned')

  return enqueueLifecycle(id, async () => {
    const entry = views.get(id)
    if (!entry || entry.sourceKey !== expectedSourceKey) return 'not_owned'

    if (!(await closeWebContentsForPlatformDeletion(entry))) return 'close_failed'
    return destroyEntry(id) ? 'closed' : 'not_owned'
  })
}

export function destroyAllAiViews(): Promise<void> {
  // Ids with a queued-but-unfinished lifecycle operation are included: their view
  // does not exist yet, so listing `views` alone would let a pending attach
  // create a WebContents during shutdown.
  const ids = new Set([...views.keys(), ...lifecycleTails.keys()])
  return Promise.all([...ids].map((viewId) => destroyAiView(viewId))).then(() => undefined)
}

/**
 * Closes every managed view that belongs to one AI platform.
 *
 * The registry entry of a custom platform can disappear while its page is
 * still live. The view has to close before the partition is wiped and before
 * the platform record is deleted, or the guest can write cookies back into a
 * session the user just removed.
 *
 * Only views whose resolved source is this platform are touched: another AI
 * tab, the Google group and the Drive panel keep their own sessions. A view
 * whose attach is still resolving is not in `views` yet, so the delete flow
 * calls this once more after the record is gone; its late attach then cannot
 * resolve the removed platform.
 */
export async function destroyAiViewsForPlatform(modelId: string): Promise<void> {
  const sourceKey = sourceKeyOf({ kind: 'ai-platform', modelId })
  const ids = [...views.values()]
    .filter((entry) => entry.sourceKey === sourceKey)
    .map((entry) => entry.viewId)

  const results = await Promise.all(
    ids.map((viewId) => destroyAiViewForPlatformDeletion(viewId, sourceKey))
  )
  if (results.includes('close_failed')) {
    throw new Error('platform_view_close_failed')
  }

  // A normal close that was queued ahead of the strict destroy removes the
  // view from the map before its asynchronous `destroyed` event. Collect those
  // records only after the queue has drained, then wait before the caller is
  // allowed to wipe the partition.
  if (!(await waitForPendingPlatformCloses(sourceKey))) {
    throw new Error('platform_view_close_failed')
  }
}
