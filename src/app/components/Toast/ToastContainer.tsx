import { type Toast as ToastData, useToastList } from '@app/providers'
import { TOAST_DURATION } from '@shared/constants/appConstants'

import { Toast, ToastQueue } from '@heroui/react'
import { memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import ToastItem, { toastVariant } from './ToastItem'

interface HeroToastPayload {
  toast: ToastData
}

const ToastContainer = memo(function ToastContainer() {
  const { t } = useTranslation()
  const { toasts, removeToast } = useToastList()
  const queueRef = useRef<ToastQueue<HeroToastPayload> | null>(null)
  if (!queueRef.current) {
    queueRef.current = new ToastQueue<HeroToastPayload>({
      maxVisibleToasts: 3,
      exitDuration: 200
    })
  }
  const queue = queueRef.current
  const queueKeysRef = useRef(new Map<string, string>())

  /**
   * The store remains the public service contract (`showError`, `addToast`,
   * dedupe, max three, action-toast eviction). HeroUI's queue owns everything
   * that happens after a toast is admitted: timers, hover/focus pause, stack
   * order, enter/exit animation and the live-region wiring.
   *
   * This effect is only the one-way bridge. It adds new store rows once,
   * mirrors store evictions into queue closes, and lets the queue's onClose
   * remove the row on timeout or explicit dismissal. No second timer exists.
   */
  useEffect(() => {
    const activeIds = new Set(toasts.map((toast) => toast.id))

    for (const [id, key] of queueKeysRef.current) {
      if (activeIds.has(id)) continue
      queue.close(key)
      queueKeysRef.current.delete(id)
    }

    for (const toast of toasts) {
      if (queueKeysRef.current.has(toast.id)) continue
      const key = queue.add({ toast } satisfies HeroToastPayload, {
        timeout: toast.duration ?? TOAST_DURATION.DEFAULT,
        onClose: () => {
          queueKeysRef.current.delete(toast.id)
          removeToast(toast.id)
        }
      })
      queueKeysRef.current.set(toast.id, key)
    }
  }, [queue, removeToast, toasts])

  // Release pending queue timers when the app shell unmounts. The store is
  // untouched: this is UI teardown, not a user "clear notifications" action.
  useEffect(() => () => queue.destroy(), [queue])

  return (
    <Toast.Provider
      aria-label={t('notifications')}
      placement="top"
      width={420}
      gap={8}
      maxVisibleToasts={3}
      // The old renderer had no global toast hotkey; do not add a new one.
      hotkey={[]}
      queue={queue}
    >
      {({ toast: queuedToast }) => {
        const payload = queuedToast.content
        return (
          <Toast
            toast={queuedToast}
            variant={toastVariant(payload.toast.type)}
            data-testid="toast-item"
            className="border-border bg-surface text-foreground border shadow-[var(--overlay-shadow)]"
          >
            <ToastItem
              toast={payload.toast}
              onRemove={() => {
                queue.close(queuedToast.key)
              }}
            />
          </Toast>
        )
      }}
    </Toast.Provider>
  )
})

export default ToastContainer
