import type { WebContents, WebContentsView } from 'electron'

import type {
  AiViewBounds,
  AiViewEvent,
  AiViewSource,
  AiViewStateSnapshot
} from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import type { AiViewLoadStateChange } from './aiViewEventBridge.js'
import type { AiViewTarget } from './aiViewTargets.js'

/**
 * Shared state behind the managed remote surfaces.
 *
 * The manager facade owns attach, destroy and navigation; this module owns what
 * all of them have to agree on: the registry map, the guards that decide whether
 * an entry is still addressable, the snapshot a host is handed, the event sink,
 * and the per-view queue that orders an attach against a destroy. It sits below
 * both the lifecycle and the host-sync modules so neither has to import the
 * facade back, which would make the module graph cyclic.
 */

export interface ManagedAiView {
  view: WebContentsView
  webContents: WebContents
  /** Stable key the renderer addresses this view by (an AI tab id or namespaced pdf id). */
  viewId: string
  /** Registry identity this view was resolved from. */
  sourceKey: string
  /**
   * The main-process resolved target. Kept for the lifetime of the view so every
   * later navigation request can be re-validated against the partition this view
   * was actually created in — the renderer never names a partition itself.
   */
  target: AiViewTarget
  partition: string
  /** Mirror of the guest URL, refreshed on every navigation and on every snapshot. */
  currentUrl: string
  /** Mirror of the guest load state; the input to every snapshot this manager hands out. */
  isLoading: boolean
  hasLoadedOnce: boolean
  /** Last main-frame load failure, cleared by the next attempt or the next document. */
  loadError: { code: number; description: string } | null
  generation: number
  /** Incremented on every main-frame navigation, SPA route change, or reload. */
  documentRevision: number
  visible: boolean
  /** What `setVisible` was last called with, so repeat calls are skipped. */
  shown: boolean
  bounds: AiViewBounds | null
  /**
   * Radius `setBorderRadius` last accepted, or `null` while none has been.
   *
   * Kept apart from `bounds.borderRadius` because the two can disagree: Electron
   * validates the radius as an integer and throws on anything else. Remembering
   * the request instead of the result would make a rejected call permanent — the
   * next geometry message would compare equal and skip the retry, so the view
   * would stay square for its whole lifetime.
   */
  appliedBorderRadius: number | null
  /**
   * Radius whose failure was already logged, so a platform that rejects the API
   * outright does not emit one warning per geometry message — the host now
   * publishes on every frame of a move, not just on resize.
   */
  radiusFailureLogged: number | null
  /** Token of the host placeholder currently allowed to move this view. */
  hostToken: string | null
  /**
   * URL of a renderer-requested navigation whose load has not settled yet.
   *
   * Two hosts can process the same one-shot "open this conversation" request
   * during a focus-mode handoff, and a retry can race the original attempt. The
   * duplicate is dropped only while this exact URL is still in flight, so an
   * explicit reload, a failed load or a later visit to the same URL all keep
   * working. This is per view and time-bounded; it is deliberately not a global
   * "current URL equals request URL" shortcut.
   */
  pendingNavigationUrl: string | null
  pendingNavigationStartedAt: number
  /** Stamp that invalidates the completion of an older navigation attempt. */
  pendingNavigationEpoch: number
  disposeBridge: () => void
  /**
   * Removes the provider shortcut guard from this view's `WebContents`.
   *
   * Bound per view rather than globally: the guard belongs to the guest that
   * has focus, and the next attachment creates a new `WebContents`.
   */
  disposeKeyboardGuard: () => void
  /**
   * Removes the clipboard context menu listener from this view's `WebContents`.
   *
   * Bound per view for the same reason as the shortcut guard: the listener is
   * attached to the guest that was created for this attachment, and a new
   * attachment builds a new `WebContents`.
   */
  disposeContextMenu: () => void
}

export const views = new Map<string, ManagedAiView>()
let generationCounter = 0

/**
 * AI platforms whose deletion is in progress.
 *
 * A deletion is asynchronous: it closes the live guests, wipes the partition
 * and only then removes the registry record. Without this guard an attach that
 * is already resolving its target can create a new view after the first
 * destroy and write cookies back into a session the user is deleting.
 *
 * The set is process-local and deliberately tiny: one entry per platform, held
 * only for the duration of the delete IPC call.
 */
const deletingPlatforms = new Set<string>()

export function beginPlatformDeletion(modelId: string): boolean {
  const id = modelId.trim()
  if (!id || deletingPlatforms.has(id)) return false
  deletingPlatforms.add(id)
  return true
}

export function endPlatformDeletion(modelId: string): void {
  deletingPlatforms.delete(modelId.trim())
}

export function isPlatformDeletionInProgress(modelId: string): boolean {
  return deletingPlatforms.has(modelId.trim())
}

/** The next view generation; every snapshot and document token is keyed on it. */
export function nextGeneration(): number {
  return ++generationCounter
}

/**
 * Per-view tail of the lifecycle queue.
 *
 * Attach and destroy both arrive as independent IPC messages, and attach is not
 * synchronous: it awaits target resolution, which for a custom platform reads
 * the custom-platform store off disk. A destroy that lands in that window finds
 * nothing in `views` — the view does not exist yet — and would be dropped,
 * leaving the attach to finish and create a WebContents for a tab the user has
 * already closed. Serialising per view id makes the final state a function of the
 * message order instead of of how the two awaits interleave.
 *
 * Per id, not global: an unrelated AI tab must not have to wait for another
 * tab's target resolution to finish.
 */
export const lifecycleTails = new Map<string, Promise<void>>()

export function enqueueLifecycle<T>(viewId: string, run: () => Promise<T> | T): Promise<T> {
  const previous = lifecycleTails.get(viewId) ?? Promise.resolve()
  // `run` on both settled paths: a rejected predecessor (an attach whose target
  // could not be resolved) must not cancel the destroy queued behind it.
  const settled = previous.then(run, run)
  const tail = settled.then(
    () => undefined,
    () => undefined
  )
  lifecycleTails.set(viewId, tail)
  void tail.then(() => {
    // Drop the entry once this view's queue drains so the map cannot grow with
    // every id the user has ever opened.
    if (lifecycleTails.get(viewId) === tail) lifecycleTails.delete(viewId)
  })
  return settled
}

type EventListener = (event: AiViewEvent) => void
const listeners = new Set<EventListener>()

/** Registered once at startup by the IPC layer; fans events out to the renderer. */
export function setAiViewEventSink(sink: EventListener | null): void {
  if (sink) listeners.add(sink)
  else listeners.clear()
}

export function emit(event: AiViewEvent): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (error) {
      Logger.warn('[AiView] Event listener threw:', error)
    }
  }
}

export function sourceKeyOf(source: AiViewSource): string {
  return source.kind === 'ai-platform' ? `ai:${source.modelId}` : `google:${source.appId}`
}

export function isAlive(entry: ManagedAiView | undefined): entry is ManagedAiView {
  return Boolean(entry) && !entry!.webContents.isDestroyed()
}

export function getManagedAiView(viewId: string): ManagedAiView | null {
  const entry = views.get(viewId)
  return isAlive(entry) ? entry : null
}

export function listManagedAiViewIds(): string[] {
  return [...views.values()].map((entry) => entry.viewId)
}

/**
 * The guest URL as the live `WebContents` reports it.
 *
 * `currentUrl` on the entry is a mirror kept by the event bridge, and a mirror
 * can always be one navigation behind; `getURL()` cannot. It still falls back to
 * the mirror because Chromium answers with an empty string until the first
 * navigation commits, and the entry URL is the honest answer for that window.
 */
export function liveUrlOf(entry: ManagedAiView): string {
  try {
    return entry.webContents.getURL() || entry.currentUrl
  } catch {
    return entry.currentUrl
  }
}

/**
 * The single description of a view's state, handed to every host that attaches
 * to it. See `AiViewStateSnapshot` for why a host needs one at all.
 */
export function snapshotOf(entry: ManagedAiView): AiViewStateSnapshot {
  return {
    generation: entry.generation,
    currentUrl: liveUrlOf(entry),
    isLoading: entry.isLoading,
    hasLoadedOnce: entry.hasLoadedOnce,
    error: entry.loadError
  }
}

/**
 * Folds a lifecycle transition into the entry's mirror and republishes it when
 * something a host depends on actually changed.
 *
 * The republish is what makes a mounted host self-healing: `sendEvent` drops
 * every event while the window is not ready, so a host can miss the one
 * `did-stop-loading` it was waiting for. A snapshot arriving later restores the
 * truth without the renderer having to re-attach.
 */
export function commitLoadState(entry: ManagedAiView, change: AiViewLoadStateChange): void {
  let hasChanged = false

  if (change.documentChanged) entry.documentRevision += 1
  if (change.currentUrl) entry.currentUrl = change.currentUrl
  if (change.isLoading !== undefined && change.isLoading !== entry.isLoading) {
    entry.isLoading = change.isLoading
    hasChanged = true
  }
  if (change.hasLoadedOnce !== undefined && change.hasLoadedOnce !== entry.hasLoadedOnce) {
    entry.hasLoadedOnce = change.hasLoadedOnce
    hasChanged = true
  }
  if (change.error !== undefined) {
    const before = entry.loadError
    entry.loadError = change.error
    if (before?.code !== entry.loadError?.code) hasChanged = true
    if (before?.description !== entry.loadError?.description) hasChanged = true
  }

  if (!hasChanged) return
  emit({ viewId: entry.viewId, kind: 'state', ...snapshotOf(entry) })
}

/**
 * Clears the in-flight navigation marker for exactly one attempt.
 *
 * The epoch check is what keeps a superseded `loadURL` promise from clearing a
 * newer request's marker when it eventually settles.
 */
export function settlePendingNavigation(entry: ManagedAiView, epoch: number): void {
  if (entry.pendingNavigationEpoch !== epoch) return
  entry.pendingNavigationUrl = null
  entry.pendingNavigationStartedAt = 0
}
