import type { AiContentInputEvent } from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import {
  getManagedAiView,
  isAlive,
  liveUrlOf,
  settlePendingNavigation,
  views
} from './aiViewState.js'
import { isUrlTrustedForTarget } from './aiViewTargets.js'

/**
 * Owns every remote surface the app embeds.
 *
 * A `WebContentsView` is not part of any DOM tree, so its lifetime, geometry
 * and visibility are decided here rather than by React. The renderer owns only
 * a placeholder rectangle and a host token; it can neither name a partition nor
 * address a `WebContents` that this map does not contain.
 *
 * The pieces live in sibling modules: aiViewState (registry, event sink,
 * snapshots, lifecycle queue), aiViewAttachLifecycle (attach and destroy) and
 * aiViewHostSync (host claims, geometry, visibility). They are re-exported here
 * so the rest of the process keeps addressing one module.
 */

export {
  attachAiView,
  destroyAiView,
  destroyAiViewsForPlatform,
  destroyAllAiViews
} from './aiViewAttachLifecycle.js'
export { detachAiViewHost, releaseAllAiViewHosts, syncAiViewHost } from './aiViewHostSync.js'
export {
  beginPlatformDeletion,
  endPlatformDeletion,
  getManagedAiView,
  isPlatformDeletionInProgress,
  listManagedAiViewIds,
  setAiViewEventSink
} from './aiViewState.js'

/**
 * How long an identical navigation may stay "in flight" before a repeat is
 * allowed again.
 *
 * `loadURL` resolves on `did-finish-load`; a page that never settles would
 * otherwise suppress a legitimate retry for the rest of the session. Ten
 * seconds covers the overlap this guard exists for without hiding a real hung
 * load from the user.
 */
const PENDING_NAVIGATION_MAX_AGE_MS = 10_000

export function getAiViewUrl(viewId: string): string | null {
  const entry = getManagedAiView(viewId)
  if (!entry) return null
  return liveUrlOf(entry)
}

/**
 * Opaque lifecycle token for the view's current document.
 *
 * Changes when the view is closed, recreated, reloaded (even to the same URL),
 * or navigates (including SPA route changes).
 */
export function getAiViewDocumentToken(viewId: string): string | null {
  const entry = getManagedAiView(viewId)
  if (!entry) return null
  return `${entry.generation}:${entry.documentRevision}`
}

export function reloadAiView(viewId: string): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  // An explicit reload supersedes any navigation whose load has not settled.
  entry.documentRevision += 1
  entry.pendingNavigationEpoch += 1
  settlePendingNavigation(entry, entry.pendingNavigationEpoch)
  entry.webContents.reload()
  return true
}

/**
 * Reloads every live view that runs in a partition.
 *
 * Used after an import that changed the cookie identities of the site: the
 * cookies are in the network service already, but a page that rendered before
 * the import keeps its old signed-out state. Only the partition named by the
 * import is touched — the Google apps share one, every other site has its own.
 */
export function reloadManagedViewsInPartition(partition: string): number {
  if (!partition) return 0
  let reloaded = 0
  for (const [viewId, entry] of views) {
    if (entry.partition !== partition || !isAlive(entry)) continue
    try {
      if (reloadAiView(viewId)) reloaded += 1
    } catch (error) {
      Logger.warn('[AiView] A view of the imported session could not be reloaded:', error)
    }
  }
  return reloaded
}

/**
 * Renderer-initiated navigation into an existing view.
 *
 * Validated against the same partition policy the entry URL went through, so a
 * compromised renderer cannot use a managed `WebContents` (and its provider
 * session cookies) as a browser for an arbitrary https origin. Falling back to
 * the registry entry instead of loading would be worse than refusing: it would
 * silently discard the caller's intent, so an untrusted request is rejected.
 */
export function loadAiViewUrl(viewId: string, rawUrl: unknown): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  const url = typeof rawUrl === 'string' ? rawUrl : ''
  if (!isUrlTrustedForTarget(entry.target, url)) {
    Logger.warn('[AiView] Refused navigation outside the partition trusted origins:', {
      viewId,
      partition: entry.partition
    })
    return false
  }

  let normalized: string
  try {
    normalized = new URL(url).toString()
  } catch {
    return false
  }

  const now = Date.now()
  if (
    entry.pendingNavigationUrl === normalized &&
    now - entry.pendingNavigationStartedAt < PENDING_NAVIGATION_MAX_AGE_MS
  ) {
    // The same document is already on its way into this view. A second
    // `loadURL` would abort and restart the request, discarding the work the
    // first one has done (and any upload the site started from it).
    return true
  }

  entry.documentRevision += 1
  entry.pendingNavigationUrl = normalized
  entry.pendingNavigationStartedAt = now
  const epoch = ++entry.pendingNavigationEpoch
  void entry.webContents.loadURL(normalized).then(
    () => settlePendingNavigation(entry, epoch),
    (error: unknown) => {
      settlePendingNavigation(entry, epoch)
      Logger.warn('[AiView] loadURL failed:', { viewId, error })
    }
  )
  return true
}

export function navigateAiView(viewId: string, delta: -1 | 1): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  if (delta === -1) entry.webContents.navigationHistory.goBack()
  else entry.webContents.navigationHistory.goForward()
  return true
}

export async function executeAiViewScript(viewId: string, script: string): Promise<unknown> {
  const entry = getManagedAiView(viewId)
  if (!entry) throw new Error('view_not_found')
  return entry.webContents.executeJavaScript(script, true)
}

export function insertAiViewText(viewId: string, text: string): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  entry.webContents.insertText(text)
  return true
}

type Modifier = NonNullable<Electron.KeyboardInputEvent['modifiers']>[number]

const MODIFIER_ALIASES: Readonly<Record<string, Modifier>> = {
  shift: 'shift',
  control: 'control',
  ctrl: 'ctrl',
  alt: 'alt',
  meta: 'meta',
  command: 'command',
  cmd: 'cmd'
}

/** Accepts only the modifier names `sendInputEvent` understands. */
function toElectronModifiers(modifiers: string[] | undefined): Modifier[] | undefined {
  if (!modifiers) return undefined
  const accepted = modifiers
    .map((modifier) => MODIFIER_ALIASES[modifier.toLowerCase()])
    .filter((modifier): modifier is Modifier => modifier !== undefined)
  return accepted.length > 0 ? accepted : undefined
}

export function sendAiViewInputEvent(viewId: string, inputEvent: AiContentInputEvent): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  const { type, keyCode } = inputEvent
  const modifiers = toElectronModifiers(inputEvent.modifiers)
  entry.webContents.sendInputEvent({
    type,
    keyCode,
    ...(modifiers ? { modifiers } : {})
  } as Electron.KeyboardInputEvent)
  return true
}

export function pasteAiView(viewId: string): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  entry.webContents.paste()
  return true
}

export function focusAiView(viewId: string): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  entry.webContents.focus()
  return true
}
