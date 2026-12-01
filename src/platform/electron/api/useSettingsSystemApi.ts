import { useToastActions } from '@shared/stores/toastStore'

import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { useElectronMutation, useElectronQuery } from '../useElectron'

const SYSTEM_VERSION_KEY = ['system', 'version']
const SYSTEM_CACHE_INFO_KEY = ['system', 'cache-info']

async function requireCacheSuccess(operation: Promise<boolean>): Promise<boolean> {
  if (!(await operation)) throw new Error('cache_operation_failed')
  return true
}

/**
 * Shared toast/invalidation options for every cache mutation.
 *
 * All cache actions answer the same question ("the cache changed"), so a
 * partial invalidation or a different success title would make the settings
 * screen disagree with itself.
 */
function useCacheMutationOptions(withSuccessToast = false) {
  const queryClient = useQueryClient()
  const { showSuccess } = useToastActions()
  const { t } = useTranslation()

  return {
    errorMessage: t('toast_cache_cleared_failed'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
    },
    ...(withSuccessToast
      ? {
          onSuccess: () => {
            showSuccess(t('toast_cache_cleared'), t('toast_system_title'))
          }
        }
      : {})
  }
}

export function useAppVersion() {
  return useElectronQuery<string>({
    key: SYSTEM_VERSION_KEY,
    queryFn: (api) => api.getAppVersion(),
    options: {
      staleTime: Infinity
    }
  })
}

export function useClearCache() {
  return useElectronMutation<boolean, void>(
    (api) => requireCacheSuccess(api.clearCache()),
    useCacheMutationOptions(true)
  )
}

export function useDeepCleanCache() {
  return useElectronMutation<boolean, void>(
    (api) => requireCacheSuccess(api.deepCleanCache()),
    useCacheMutationOptions(true)
  )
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

export function useSetCacheAutoClean() {
  return useElectronMutation<boolean, boolean>(
    (api, enabled) => requireCacheSuccess(api.setCacheAutoClean(enabled)),
    useCacheMutationOptions()
  )
}

export function useSmartCacheAction() {
  return useElectronMutation<boolean, 'clean_cold' | 'clean_all'>(
    (api, action) => requireCacheSuccess(api.smartCacheAction(action)),
    useCacheMutationOptions(true)
  )
}

export function useClearPartitionCache() {
  return useElectronMutation<boolean, { partition: string }>((api, input) => {
    const partition = input.partition.startsWith('persist:')
      ? input.partition
      : `persist:${input.partition}`
    const rawKey = partition.replace(/^persist:/, '')
    const id = rawKey.startsWith('ai_') ? rawKey.replace(/^ai_/, '') : rawKey
    return requireCacheSuccess(api.clearAiModelData({ id, partition, cacheOnly: true }))
  }, useCacheMutationOptions(true))
}
