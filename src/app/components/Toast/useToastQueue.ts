import { ToastQueue } from '@heroui/react'
import { useEffect, useRef } from 'react'

import { TOAST_EXIT_DURATION_MS } from './toastOverlayBridge'

/**
 * Lazily created HeroUI queue shared by the in-DOM toast stack and its native
 * overlay mirror: both cap the visible stack at three, replay the same exit
 * duration, and destroy the queue when their owner unmounts.
 */
export function useToastQueue<Payload extends object>() {
  const queueRef = useRef<ToastQueue<Payload> | null>(null)
  if (!queueRef.current) {
    queueRef.current = new ToastQueue<Payload>({
      maxVisibleToasts: 3,
      exitDuration: TOAST_EXIT_DURATION_MS
    })
  }
  const queue = queueRef.current

  useEffect(
    () => () => {
      queue.destroy()
      if (queueRef.current === queue) {
        queueRef.current = null
      }
    },
    [queue]
  )

  return queue
}
