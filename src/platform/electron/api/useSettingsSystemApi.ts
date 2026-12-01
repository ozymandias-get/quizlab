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
  const queryClient = useQueryClient()
  const { showSuccess } = useToastActions()
  const { t } = useTranslation()

  return useElectronMutation<boolean, void>((api) => requireCacheSuccess(api.clearCache()), {
    errorMessage: t('toast_cache_cleared_failed'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
    },
    onSuccess: () => {
      showSuccess(t('toast_cache_cleared'), t('toast_system_title'))
    }
  })
}

export function useDeepCleanCache() {
  const queryClient = useQueryClient()
  const { showSuccess } = useToastActions()
  const { t } = useTranslation()

  return useElectronMutation<boolean, void>((api) => requireCacheSuccess(api.deepCleanCache()), {
    errorMessage: t('toast_cache_cleared_failed'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
    },
    onSuccess: () => {
      showSuccess(t('toast_cache_cleared'), t('toast_system_title'))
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

export function useSetCacheAutoClean() {
  const queryClient = useQueryClient()
  const { t } = useTranslation()
  return useElectronMutation<boolean, boolean>(
    (api, enabled) => requireCacheSuccess(api.setCacheAutoClean(enabled)),
    {
      errorMessage: t('toast_cache_cleared_failed'),
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
      }
    }
  )
}

export function useSmartCacheAction() {
  const queryClient = useQueryClient()
  const { showSuccess } = useToastActions()
  const { t } = useTranslation()
  return useElectronMutation<boolean, 'clean_cold' | 'clean_all'>(
    (api, action) => requireCacheSuccess(api.smartCacheAction(action)),
    {
      errorMessage: t('toast_cache_cleared_failed'),
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
      },
      onSuccess: () => {
        showSuccess(t('toast_cache_cleared'), t('toast_system_title'))
      }
    }
  )
}

export function useClearPartitionCache() {
  const queryClient = useQueryClient()
  const { showSuccess } = useToastActions()
  const { t } = useTranslation()
  return useElectronMutation<boolean, { partition: string }>(
    (api, input) => {
      const partition = input.partition.startsWith('persist:')
        ? input.partition
        : `persist:${input.partition}`
      const rawKey = partition.replace(/^persist:/, '')
      const id = rawKey.startsWith('ai_') ? rawKey.replace(/^ai_/, '') : rawKey
      return requireCacheSuccess(api.clearAiModelData({ id, partition, cacheOnly: true }))
    },
    {
      errorMessage: t('toast_cache_cleared_failed'),
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: SYSTEM_CACHE_INFO_KEY })
      },
      onSuccess: () => {
        showSuccess(t('toast_cache_cleared'), t('toast_system_title'))
      }
    }
  )
}

/**
 * Re-exported rather than duplicated: `useSystemApi` owns the implementation
 * and the settings screen consumes it there, while the settings tier imports it
 * through this module. Two byte-identical implementations of one IPC mutation
 * is how they drift.
 */
export { useOpenExternal } from './useSystemApi'
