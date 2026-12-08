import type { ToastOverlayDecision, ToastOverlayState } from '@shared-core/types/toastOverlay'

import type { Toast } from '@shared/stores/toastStore'

/** Stack width shared by the in-DOM stack and its native mirror, so both paint the same card. */
export const TOAST_STACK_WIDTH = 420

/** Exit animation length shared by both queues; the mirror replays the in-DOM stack's exit. */
export const TOAST_EXIT_DURATION_MS = 200

/**
 * `Toast.Provider` props both renderers share, so the in-DOM stack and its
 * native mirror cannot drift in placement or visible count. The old renderer
 * had no global toast hotkey; do not add a new one.
 */
export const TOAST_PROVIDER_PROPS: {
  placement: 'top'
  width: number
  gap: number
  maxVisibleToasts: number
  hotkey: string[]
} = {
  placement: 'top',
  width: TOAST_STACK_WIDTH,
  gap: 8,
  maxVisibleToasts: 3,
  hotkey: []
}

/**
 * The native toast overlay is a second renderer, so the API is read directly
 * instead of through `getElectronApi()`. The helper logs a warning when it is
 * missing, and the in-DOM stack renders in every jsdom test; the overlay simply
 * falls back to the in-DOM stack there. The browser dev fallback exposes the
 * same shape with inert methods; using it would hide the DOM stack with nothing
 * to replace it.
 */
export function getToastOverlayApi() {
  if (typeof window === 'undefined') return null
  const api = window.electronAPI?.toastOverlay
  if (!api || api.available === false) return null
  return api
}

/**
 * Maps the renderer toast store onto the overlay's presentation contract.
 *
 * The store remains the source of truth; this only copies the plain data the
 * mirror needs. Translations are kept as keys + params because the overlay runs
 * the same i18n bundle and must re-render when the language changes.
 */
export function buildToastOverlayState(
  toasts: Toast[],
  language: string,
  theme: 'dark' | 'light'
): ToastOverlayState {
  return {
    language,
    theme,
    toasts: toasts.map((toast) => ({
      id: toast.id,
      type: toast.type,
      message: toast.message,
      ...(toast.title ? { title: toast.title } : {}),
      ...(toast.params && Object.keys(toast.params).length > 0 ? { params: toast.params } : {}),
      ...(toast.actionLabel ? { actionLabel: toast.actionLabel } : {})
    }))
  }
}

/**
 * Runs the same callbacks the in-DOM `ToastItem` runs for a user decision.
 *
 * The overlay never owns these callbacks; it only reports which button the user
 * pressed, and this function keeps `onAction`/`onDismiss` semantics identical to
 * the store's existing contract (an action still dismisses, a failure in the
 * action still dismisses).
 */
export function runToastOverlayDecision(toast: Toast, decision: ToastOverlayDecision): void {
  if (decision === 'action') {
    try {
      toast.onAction?.()
    } finally {
      toast.onDismiss?.()
    }
    return
  }
  toast.onDismiss?.()
}
