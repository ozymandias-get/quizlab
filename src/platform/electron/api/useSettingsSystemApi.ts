import type { CacheCleanupResult } from '@shared-core/types'

import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { useElectronMutation, useElectronQuery } from '../useElectron'

const SYSTEM_VERSION_KEY = ['system', 'version']
const SYSTEM_CACHE_INFO_KEY = ['system', 'cache-info']

export function useAppVersion() {
  return useElectronQuery<string>({
    key: SYSTEM_VERSION_KEY,
    queryFn: (api) => api.getAppVersion(),
    options: {
      staleTime: Infinity
    }
  })
}

/**
 * The single manual cache cleanup.
 *
 * The outcome is rendered inline by the Storage tab, so this mutation does not
 * raise a success toast: the previous screen-level "cleared" toast duplicated
 * the result it was already showing. A transport failure still reaches the
 * shared error toast through `useElectronMutation`.
 */
export function useClearCache() {
  const queryClient = useQueryClient()
  const { t } = useTranslation()

  return useElectronMutation<CacheCleanupResult, void>((api) => api.clearCache(), {
    errorMessage: t('toast_cache_cleared_failed'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
    }
  })
}

export function useCacheInfo() {
  return useElectronQuery({
    key: SYSTEM_CACHE_INFO_KEY,
    queryFn: (api) => api.getCacheInfo(),
    options: {
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false
    }
  })
}
