import type { ComponentProps } from 'react'

import ToastCard from './ToastCard'
import ToastItem from './ToastItem'

interface ToastQueueRowProps {
  /** HeroUI queue entry that owns this row's stack animation and dismissal state. */
  heroToast: ComponentProps<typeof ToastCard>['toast']
  /** Store-shaped toast rendered as the card body. */
  toast: ComponentProps<typeof ToastItem>['toast']
  /** Closes the owning queue entry (the in-DOM stack) or no-ops (the overlay mirror). */
  onRemove: ComponentProps<typeof ToastItem>['onRemove']
  onDecision?: ComponentProps<typeof ToastItem>['onDecision']
  onOpenExternal?: ComponentProps<typeof ToastItem>['onOpenExternal']
}

/**
 * One queued toast row: the shared HeroUI frame plus its body. Both renderers
 * paint through this so the in-DOM stack and the native overlay mirror cannot
 * drift apart visually; only the decision callbacks differ.
 */
function ToastQueueRow({
  heroToast,
  toast,
  onRemove,
  onDecision,
  onOpenExternal
}: ToastQueueRowProps) {
  return (
    <ToastCard toast={heroToast} type={toast.type}>
      <ToastItem
        toast={toast}
        onRemove={onRemove}
        onDecision={onDecision}
        onOpenExternal={onOpenExternal}
      />
    </ToastCard>
  )
}

export default ToastQueueRow
