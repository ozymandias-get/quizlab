import { useToastActions } from '@shared/stores/toastStore'

import { useEffect } from 'react'

/**
 * Reports connection transitions as toasts.
 *
 * The app has no UI that reads the current online flag, so the hook does not
 * keep one: storing it would re-render the whole shell on every network blip.
 */
export function useOnlineStatus(): void {
  const { showWarning, showSuccess } = useToastActions()

  useEffect(() => {
    const handleOnline = () => {
      showSuccess('connection_restored')
    }

    const handleOffline = () => {
      showWarning('connection_lost')
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [showSuccess, showWarning])
}
