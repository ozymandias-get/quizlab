/**
 * Wire contract between the renderer-owned toast store and the native toast
 * overlay.
 *
 * The store and HeroUI's `ToastQueue` stay the single source of truth: they own
 * the notification lifetime, hover/focus pause, dedupe and the decision
 * callbacks. The overlay is a presentation mirror living in a separate
 * `WebContentsView` so it can composite above the managed AI/Drive views. It
 * never runs a notification timer; it only renders what the main renderer
 * publishes and reports the two user decisions back (`close` / `action`).
 */

export type ToastOverlayType = 'success' | 'error' | 'warning' | 'info'

/** Theme resolved by the main renderer, so the overlay never guesses. */
export type ToastOverlayTheme = 'dark' | 'light'

/**
 * One toast as the overlay needs it.
 *
 * Translation stays in the renderer: `title`, `message`, `actionLabel` and the
 * interpolation params travel as the same i18n keys the store holds, and the
 * overlay translates them with the language sent alongside. Nothing here is
 * executable, so a compromised overlay can at most dismiss or action a toast
 * that still exists in the store.
 */
export interface ToastOverlayItem {
  id: string
  type: ToastOverlayType
  message: string
  title?: string
  params?: Record<string, string>
  actionLabel?: string
}

export interface ToastOverlayState {
  toasts: ToastOverlayItem[]
  /** Active i18n language, e.g. `tr` or `en`. */
  language: string
  theme: ToastOverlayTheme
}

/**
 * Which action the user invoked in the overlay.
 *
 * `link` is not a store decision: it carries a URL the main renderer opens
 * through its own trusted `openExternal` handler. The overlay never gets to
 * open a shell itself.
 */
export type ToastOverlayDecision = 'close' | 'action' | 'link'

export interface ToastOverlayIntent {
  id: string
  decision: ToastOverlayDecision
  /** Required for `link`; validated again by the main renderer's open handler. */
  url?: string
}
