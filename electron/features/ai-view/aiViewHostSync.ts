import { Logger } from '../../core/logger.js'
import { areBoundsEqual, isUsableBounds, parseBounds } from './aiViewContract.js'
import { getManagedAiView, type ManagedAiView, views } from './aiViewState.js'

/**
 * Host claims over a managed view: which placeholder may move it, where it sits,
 * and whether it is painted.
 *
 * A surface swap is a pure re-claim of an existing view: the same WebContents
 * keeps running, only the rectangle and the owner change. That is why this stays
 * separate from attach and destroy, and why it is the only code outside the
 * lifecycle that touches the native view's geometry and visibility.
 */

/**
 * Drops every claim a host placeholder made on a view.
 *
 * Factored out of `detachAiViewHost` because a re-attach has to do exactly the
 * same thing, and skipping it there is what let a view get stranded. The claims
 * are a mirror of a renderer that may already be gone: the token belongs to
 * whichever host published last, and the rectangle is the one that host measured.
 * Keeping either one means the next host's first message is judged against a
 * previous owner (and can be dropped for that), while keeping `shown` means a
 * message that *is* dropped leaves the previous rectangle painted with nothing
 * left that could correct it.
 */
export function releaseHostClaims(entry: ManagedAiView): void {
  entry.hostToken = null
  entry.visible = false
  entry.bounds = null
  applyVisibility(entry)
}

/**
 * Releases a host placeholder's claim without destroying the view.
 *
 * This is what makes a focus-mode switch (or any surface swap) a pure
 * reposition: the same `WebContents` keeps running, so the conversation, the
 * login and the scroll position all survive.
 */
export function detachAiViewHost(viewId: string, hostToken: string): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  if (entry.hostToken !== null && entry.hostToken !== hostToken) return false

  releaseHostClaims(entry)
  return true
}

/**
 * Drops the host claim on every managed view.
 *
 * A renderer reload — a Vite full reload in development, a crash recovery in a
 * packaged build — tears the React tree down without running a single cleanup,
 * so no `detach` ever reaches this process and the mirror goes on describing a
 * renderer that no longer exists. The next renderer starts its host tokens from
 * zero again, so its first geometry message can be rejected against a token
 * belonging to the dead one; and because the sync channel is fire-and-forget it
 * never learns that it lost, which leaves the view painting its old rectangle
 * until something unrelated resizes it.
 *
 * A main-frame navigation is the only moment this process can observe a renderer
 * it did not create going away, so it is treated as "everybody let go". Nothing
 * is destroyed: the guests keep running and the next host re-attaches onto them
 * with the URL and scroll position they had.
 */
export function releaseAllAiViewHosts(): void {
  for (const entry of views.values()) releaseHostClaims(entry)
}

/**
 * Applies a host placeholder's rectangle and visibility in one step.
 *
 * The message doubles as the ownership claim: a host that is not the current
 * owner is rejected outright, so a stale placeholder that is still mounted
 * during a focus-mode animation can never move the active host's view.
 */
export function syncAiViewHost(
  viewId: string,
  hostToken: string,
  rawBounds: unknown,
  isVisible: boolean
): boolean {
  const entry = getManagedAiView(viewId)
  if (!entry) return false
  if (entry.hostToken !== null && entry.hostToken !== hostToken) return false

  const bounds = parseBounds(rawBounds)
  if (!bounds) return false

  const nextRadius = bounds.borderRadius ?? 0
  // Radius first: the clip has to exist before the first frame painted at the
  // new geometry, otherwise the corner is square for one frame. A no-op when the
  // platform already accepted this value.
  ensureBorderRadius(entry, nextRadius)

  if (!isVisible || !isUsableBounds(bounds)) {
    /*
     * A host that is not showing the view gives up its claim instead of keeping
     * it warm.
     *
     * Keeping the token while hidden is what stranded the view on a focus-mode
     * handoff: the exiting overlay keeps its props for the whole exit animation,
     * so its host stays "visible" from its own point of view and owns the token,
     * while the workspace that is already mounted keeps publishing into a
     * rejection. Its ready re-assertion is a few frames, all spent inside the
     * exit, and the host dedupes whatever comes after — so when the overlay
     * finally unmounted and released, nothing was left to claim the view and the
     * AI panel came back blank.
     *
     * Releasing here, on the hide that the closing overlay now sends in its first
     * frame, frees the token before the workspace's attach can resolve. A host
     * that wants the view again simply publishes visible:true, which re-claims
     * it; the manager already compares rectangles, so a hidden-and-restored host
     * pays one message.
     */
    entry.hostToken = null
    entry.bounds = null
    entry.visible = false
    applyVisibility(entry)
    return true
  }

  if (!areBoundsEqual(entry.bounds, bounds)) {
    entry.bounds = bounds
    entry.view.setBounds(bounds)
  }

  entry.hostToken = hostToken
  entry.visible = true
  applyVisibility(entry)
  return true
}

/**
 * Applies the panel's corner radius to a native view.
 *
 * The AI panel rounds its content with CSS, and the main-process window used to
 * inherit that for free because a `<webview>` was a DOM element. A
 * `WebContentsView` is composited above the DOM instead, so without this it
 * paints square corners straight over the rounded frame.
 *
 * `View.setBorderRadius` is new in Electron 42 and is the only per-view rounding
 * API; `BrowserWindow.setShape` would clip the whole window, including the title
 * bar and the other panels. It takes an *integer*, so a fractional radius is
 * rejected by the argument converter before the call ever reaches the platform;
 * `parseBounds` rounds it at the trust boundary for that reason.
 *
 * Two things happen on failure, and both matter:
 *
 * - The value is *not* stored as applied, so the next geometry message retries
 *   it. Storing the request instead made a rejected call permanent.
 * - The warning is emitted once per rejected value. Geometry now arrives on
 *   every frame of a move, so a platform without the API would otherwise write a
 *   warning per frame for the whole session.
 */
function ensureBorderRadius(entry: ManagedAiView, radius: number): boolean {
  if (entry.appliedBorderRadius === radius) return true
  try {
    entry.view.setBorderRadius(radius)
    entry.appliedBorderRadius = radius
    entry.radiusFailureLogged = null
    return true
  } catch (error) {
    if (entry.radiusFailureLogged !== radius) {
      entry.radiusFailureLogged = radius
      Logger.warn('[AiView] setBorderRadius failed:', error)
    }
    return false
  }
}

/** Shows a view only when its current host has a usable visible rectangle. */

function applyVisibility(entry: ManagedAiView): void {
  const shouldShow = entry.visible && isUsableBounds(entry.bounds)
  if (shouldShow === entry.shown) return
  entry.view.setVisible(shouldShow)
  entry.shown = shouldShow

  // Throttle background activity: when hidden, mute audio to prevent hidden
  // provider views from keeping media pipeline / audio hardware clocks awake.
  if (!entry.webContents.isDestroyed()) {
    try {
      entry.webContents.setAudioMuted(!shouldShow)
    } catch {
      // Degrades gracefully if unavailable
    }
  }
}
