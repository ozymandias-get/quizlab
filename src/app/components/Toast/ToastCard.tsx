import type { NotificationType } from '@app/providers'

import { Toast } from '@heroui/react'
import type { ComponentProps, ReactNode } from 'react'

import { toastVariant } from './ToastItem'

interface ToastCardProps {
  /** HeroUI toast object that owns the stack animation and dismissal state. */
  toast: ComponentProps<typeof Toast>['toast']
  /** Notification kind, mapped to the HeroUI toast variant. */
  type: NotificationType
  children: ReactNode
}

/**
 * The single HeroUI toast frame used by both renderers: the in-DOM stack and
 * the native overlay mirror must paint the same variant, test id and surface.
 * Row content stays with the caller, because the overlay routes decisions back
 * to the main process while the in-DOM stack closes its own queue entry.
 */
function ToastCard({ toast, type, children }: ToastCardProps) {
  return (
    <Toast
      toast={toast}
      variant={toastVariant(type)}
      data-testid="toast-item"
      className="border-border bg-surface text-foreground shadow-overlay border"
    >
      {children}
    </Toast>
  )
}

export default ToastCard
