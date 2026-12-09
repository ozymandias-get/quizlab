import type { WebContents } from 'electron'

import type { AiViewEvent } from '../../../shared/types/aiView.js'

/**
 * Translates `WebContents` lifecycle events into the typed payload the
 * renderer controller consumes.
 *
 * The renderer used to receive these as `<webview>` DOM events; they now
 * arrive over a single IPC event channel. Each payload carries the generation
 * of the view that produced it so a destroyed view can never write state into
 * its replacement.
 */

const NON_CRASH_REASONS = new Set(['clean-exit', 'killed'])

function isCrashReason(reason: string): boolean {
  return !NON_CRASH_REASONS.has(reason)
}

interface ConsoleMessagePayload {
  level: string
  message: string
  lineNumber: number
  sourceId: string
}

/**
 * Reads the console payload off the event object Electron hands to a
 * `console-message` listener.
 *
 * The positional tuple that used to follow the event is deprecated, and
 * declaring it makes Electron log a removal warning on every message, so the
 * object form is the only supported shape. Coercion is kept because this is the
 * transport the Magic Selector reports its result over: a malformed payload
 * must arrive as an empty string the picker bridge filters out, never as a
 * dropped event that hangs the selection.
 */
function normalizeConsoleMessage(event: unknown): ConsoleMessagePayload {
  const source = (event ?? {}) as Partial<Record<keyof ConsoleMessagePayload, unknown>>
  const readString = (value: unknown): string => (typeof value === 'string' ? value : '')
  const readNumber = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0

  return {
    level: readString(source.level),
    message: readString(source.message),
    lineNumber: readNumber(source.lineNumber),
    sourceId: readString(source.sourceId)
  }
}

export interface AiViewEventBridgeContext {
  viewId: string
  generation: number
  webContents: WebContents
  emit: (event: AiViewEvent) => void
  /**
   * Reports a change to the view's authoritative load state.
   *
   * The bridge is the only place that observes every lifecycle transition, so it
   * is also the only place the manager's `currentUrl` / `isLoading` /
   * `hasLoadedOnce` mirror can be kept truthful without duplicating the listener
   * list. Snapshots use these same fields without a second derived load status.
   */
  onLoadStateChange: (change: AiViewLoadStateChange) => void
}

export interface AiViewLoadStateChange {
  isLoading?: boolean
  hasLoadedOnce?: boolean
  /** Last main-frame load failure; `null` clears a previously recorded one. */
  error?: { code: number; description: string } | null
  /** Current guest URL, when the transition revealed a newer one. */
  currentUrl?: string
  /** True when the main frame committed a navigation, SPA route change, or crashed. */
  documentChanged?: boolean
}

export function bridgeWebContentsEvents(context: AiViewEventBridgeContext): () => void {
  const { viewId, generation, webContents, emit, onLoadStateChange } = context
  const base = { viewId, generation }
  const currentUrl = (): string => {
    try {
      return webContents.isDestroyed() ? '' : webContents.getURL()
    } catch {
      return ''
    }
  }

  const handleDidStartLoading = () => {
    // A new attempt supersedes the previous outcome, so a stale failure must not
    // survive into the next navigation's snapshot. `hasLoadedOnce` is
    // deliberately untouched: it means "the first load attempt settled", and a
    // re-navigation does not un-settle it.
    onLoadStateChange({ isLoading: true, error: null })
    emit({ ...base, kind: 'did-start-loading', currentUrl: currentUrl() })
  }

  const handleDomReady = () => {
    applyPageChrome(webContents)
    // A document arrived, so the load produced something real.
    onLoadStateChange({ error: null, currentUrl: currentUrl() })
    emit({ ...base, kind: 'dom-ready', currentUrl: currentUrl() })
  }

  const handleDidStopLoading = () => {
    onLoadStateChange({
      isLoading: false,
      hasLoadedOnce: true,
      currentUrl: currentUrl()
    })
    emit({ ...base, kind: 'did-stop-loading', currentUrl: currentUrl() })
  }

  const handleDidFailLoad = (
    _event: Electron.Event,
    errorCode: number,
    errorDescription: string,
    validatedURL: string,
    isMainFrame: boolean
  ) => {
    if (!isMainFrame) return
    // Deliberately does not touch `isLoading` / `hasLoadedOnce`: `did-fail-load`
    // also fires for an aborted redirect hop, where the navigation is still in
    // flight. `did-stop-loading` is the authority on "the attempt settled".
    onLoadStateChange({
      error: { code: errorCode, description: errorDescription },
      currentUrl: validatedURL || currentUrl()
    })
    emit({
      ...base,
      kind: 'did-fail-load',
      errorCode,
      errorDescription,
      currentUrl: validatedURL || currentUrl()
    })
  }

  // Electron 42's `did-navigate` no longer carries `isMainFrame`; it is the
  // main-frame navigation event (`did-frame-navigate` covers child frames and is
  // deliberately not bridged, so SPA traffic inside an iframe cannot be mistaken
  // for the panel's own document).
  const handleDidNavigate = (
    _event: Electron.Event,
    url: string,
    _httpResponseCode: number,
    _httpStatusText: string
  ) => {
    // Without this the manager's `currentUrl` would stay on the entry URL
    // forever, and the next host to attach to this view would be handed that
    // entry URL instead of the conversation the user is actually looking at.
    onLoadStateChange({ currentUrl: url, documentChanged: true })
    emit({ ...base, kind: 'did-navigate', url, isMainFrame: true })
  }

  const handleDidNavigateInPage = (
    _event: Electron.Event,
    url: string,
    isMainFrame: boolean,
    _frameProcessId: number,
    _frameRoutingId: number
  ) => {
    if (!isMainFrame) return
    onLoadStateChange({ currentUrl: url, documentChanged: true })
    emit({ ...base, kind: 'did-navigate-in-page', url, isMainFrame })
  }

  const handleRenderProcessGone = (
    _event: Electron.Event,
    details: Electron.RenderProcessGoneDetails
  ) => {
    const reason = details?.reason ?? ''
    if (!isCrashReason(reason)) return
    // No load is in flight any more, and none will report itself as finished. The
    // crash-recovery path in the renderer owns the UX; this only keeps the
    // snapshot honest, so a host that attaches during the retry window does not
    // sit behind a splash for a guest that will never paint.
    onLoadStateChange({ isLoading: false, documentChanged: true })
    emit({
      ...base,
      kind: 'render-process-gone',
      reason,
      exitCode: details?.exitCode ?? 0
    })
  }

  const handleConsoleMessage = (
    event: Electron.Event<Electron.WebContentsConsoleMessageEventParams>
  ) => {
    emit({
      ...base,
      kind: 'console-message',
      ...normalizeConsoleMessage(event)
    })
  }

  webContents.on('did-start-loading', handleDidStartLoading)
  webContents.on('did-stop-loading', handleDidStopLoading)
  webContents.on('dom-ready', handleDomReady)
  webContents.on('did-fail-load', handleDidFailLoad)
  webContents.on('did-navigate', handleDidNavigate)
  webContents.on('did-navigate-in-page', handleDidNavigateInPage)
  webContents.on('render-process-gone', handleRenderProcessGone)
  webContents.on('console-message', handleConsoleMessage)

  return () => {
    if (webContents.isDestroyed()) return
    webContents.removeListener('did-start-loading', handleDidStartLoading)
    webContents.removeListener('did-stop-loading', handleDidStopLoading)
    webContents.removeListener('dom-ready', handleDomReady)
    webContents.removeListener('did-fail-load', handleDidFailLoad)
    webContents.removeListener('did-navigate', handleDidNavigate)
    webContents.removeListener('did-navigate-in-page', handleDidNavigateInPage)
    webContents.removeListener('render-process-gone', handleRenderProcessGone)
    webContents.removeListener('console-message', handleConsoleMessage)
  }
}

/**
 * Page chrome for a guest document: thin scrollbars, and no window drag regions.
 *
 * Done in the main process because a `WebContentsView` has no renderer-side
 * element to inject into.
 *
 * The drag rule is not cosmetic. Provider sites ship their own title bar for
 * their desktop shells — ChatGPT marks a fixed, full-width
 * `header.shell-header-controls` as `draggable` (`-webkit-app-region: drag`).
 * Electron resolves draggable regions window-wide, ignoring which view is on
 * top and whether a nested element says `no-drag`, so inside a managed view
 * that strip turns the top of the panel into a caption area: clicks drag the
 * app window instead of reaching the page, and the site's own buttons under it
 * stop responding. Declaring `no-drag` on every element leaves the guest with
 * no drag regions at all, which is the only correct answer for a page hosted
 * inside another app. `!important` wins over the site's normal declaration;
 * `[class]` repeats the rule at class specificity so a future `!draggable`
 * utility on their side (which they already ship, marked `!important`) cannot
 * take the region back by specificity.
 */
const PAGE_CHROME_CSS = `
  html,
  html *,
  [class] {
    -webkit-app-region: no-drag !important;
  }

  html, body {
    scrollbar-width: thin;
    scrollbar-color: rgba(255,255,255,0.28) rgba(255,255,255,0.08);
  }

  *::-webkit-scrollbar {
    width: 10px;
    height: 10px;
  }

  *::-webkit-scrollbar-track {
    background: rgba(255,255,255,0.08);
    border-radius: 999px;
    border: 2px solid transparent;
    background-clip: padding-box;
  }

  *::-webkit-scrollbar-thumb {
    background: linear-gradient(180deg, rgba(255,255,255,0.34), rgba(255,255,255,0.18));
    border-radius: 999px;
    border: 2px solid transparent;
    background-clip: padding-box;
  }

  *::-webkit-scrollbar-thumb:hover {
    background: linear-gradient(180deg, rgba(255,255,255,0.46), rgba(255,255,255,0.24));
    border-radius: 999px;
    border: 2px solid transparent;
    background-clip: padding-box;
  }

  *::-webkit-scrollbar-corner {
    background: transparent;
  }
`

function applyPageChrome(webContents: WebContents): void {
  // insertCSS belongs to the current document. dom-ready fires once for each
  // new document, while in-page navigation keeps the existing stylesheet.
  void webContents.insertCSS(PAGE_CHROME_CSS).catch(() => {
    // A rejected injection is not fatal: the scrollbars stay default, and a
    // site that declares a drag region keeps it (clicks at the top of the panel
    // then move the window). The next document retries; nothing here can.
  })
}
