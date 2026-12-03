import type { ToastOverlayDecision, ToastOverlayState } from '@shared-core/types/toastOverlay'

import type { Toast } from '@shared/stores/toastStore'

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
