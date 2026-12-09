import type { ShellIntegrationStatus } from '@shared-core/types'

import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { useElectronMutation, useElectronQuery } from '../useElectron'

const SHELL_INTEGRATION_KEY = ['shell-integration', 'status'] as const

export function useShellIntegrationStatus() {
  return useElectronQuery<ShellIntegrationStatus | null>({
    key: SHELL_INTEGRATION_KEY,
    queryFn: async (api) => {
      if (!api.shellIntegration) return null
      return api.shellIntegration.getStatus()
    },
    options: {
      staleTime: 30 * 1000,
      retry: false
    }
  })
}

export function useShellIntegrationInstall() {
  const queryClient = useQueryClient()
  const { t } = useTranslation()

  return useElectronMutation<{ success: boolean; error?: string }, string | undefined>(
    async (api, locale) => {
      if (!api.shellIntegration?.install) {
        throw new Error(t('error_electron_unavailable'))
      }
      return api.shellIntegration.install(locale)
    },
    {
      // The card shows its own domain toast for install failures.
      showErrorToast: false,
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: SHELL_INTEGRATION_KEY })
      }
    }
  )
}

export function useShellIntegrationRemove() {
  const queryClient = useQueryClient()
  const { t } = useTranslation()

  return useElectronMutation<{ success: boolean; error?: string }, void>(
    async (api) => {
      if (!api.shellIntegration?.remove) {
        throw new Error(t('error_electron_unavailable'))
      }
      return api.shellIntegration.remove()
    },
    {
      // The card shows its own domain toast for removal failures.
      showErrorToast: false,
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: SHELL_INTEGRATION_KEY })
      }
    }
  )
}
