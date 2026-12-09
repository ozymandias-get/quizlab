import type {
  NativeMessagingExtensionInfo,
  NativeMessagingExtensionInstallResult,
  NativeMessagingProfileRemovalResult,
  NativeMessagingProfileRenameResult
} from '@shared-core/types'

import { getElectronApi, hasElectronApi } from '@shared/lib/electronApi'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { useElectronMutation, useElectronQuery } from '../useElectron'

const NATIVE_MESSAGING_STATUS_KEY = ['native-messaging', 'status'] as const
const NATIVE_MESSAGING_PAIRING_CODE_KEY = ['native-messaging', 'pairing-code'] as const

/** How often the extension status is re-fetched while the query is mounted. */
const NATIVE_MESSAGING_POLL_MS = 5000

/**
 * The pairing code the user pastes into the extension popup.
 *
 * The query is disabled until the pairing dialog is open: the code is only
 * read when the user asks to pair.
 */
export function useNativeMessagingPairingCodeQuery(enabled: boolean) {
  const { t } = useTranslation()

  return useElectronQuery<string>({
    key: NATIVE_MESSAGING_PAIRING_CODE_KEY,
    queryFn: async (api) => {
      if (!api.nativeMessaging?.getPairingCode) {
        throw new Error(t('error_electron_unavailable'))
      }
      const result = await api.nativeMessaging.getPairingCode()
      return result.code
    },
    options: {
      enabled,
      staleTime: Infinity,
      retry: false
    }
  })
}

/**
 * Copies the extension that ships with the app to a folder the user can load.
 *
 * The main process writes the folder; the caller decides whether to copy the
 * path to the clipboard and how to explain the Chrome steps.
 */
export function useInstallExtensionMutation() {
  const { t } = useTranslation()

  return useElectronMutation<NativeMessagingExtensionInstallResult, void>(
    async (api) => {
      if (!api.nativeMessaging?.installExtension) {
        throw new Error(t('error_electron_unavailable'))
      }
      return api.nativeMessaging.installExtension()
    },
    {
      // The caller surfaces failures inline (installFailed), so the base
      // hook must not add a second, generic toast on top of it.
      showErrorToast: false
    }
  )
}

/**
 * Forgets one Chrome profile in the app.
 *
 * Removing the selected source clears the sessions imported from it in the
 * main process; the site-session list is refreshed by the broadcast the main
 * process sends after the action.
 */
export function useRemoveExtensionProfileMutation() {
  const queryClient = useQueryClient()
  const { t } = useTranslation()

  return useElectronMutation<NativeMessagingProfileRemovalResult, { profileId: string }>(
    async (api, { profileId }) => {
      if (!api.nativeMessaging?.removeProfile) {
        throw new Error(t('error_electron_unavailable'))
      }
      return api.nativeMessaging.removeProfile(profileId)
    },
    {
      // The selector shows its own domain toast for removal failures.
      showErrorToast: false,
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: NATIVE_MESSAGING_STATUS_KEY })
      }
    }
  )
}

/**
 * Gives one Chrome profile a custom name, or clears it with an empty string.
 *
 * The profile id and its permanent number are display-independent: the mutation
 * only changes the label, so no session is touched and no source operation is
 * needed.
 */
export function useRenameExtensionProfileMutation() {
  const queryClient = useQueryClient()
  const { t } = useTranslation()

  return useElectronMutation<
    NativeMessagingProfileRenameResult,
    { profileId: string; name: string }
  >(
    async (api, { profileId, name }) => {
      if (!api.nativeMessaging?.renameProfile) {
        throw new Error(t('error_electron_unavailable'))
      }
      return api.nativeMessaging.renameProfile(profileId, name)
    },
    {
      // The selector shows its own domain toast for rename failures.
      showErrorToast: false,
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: NATIVE_MESSAGING_STATUS_KEY })
      }
    }
  )
}

/**
 * Live native-messaging extension status (STD-014). Centralizes the polling
 * interval and connect/disconnect event invalidation so consumers never wire
 * their own `setInterval` + `.then()` chains.
 */
export function useNativeMessagingStatusQuery() {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!hasElectronApi()) return
    const api = getElectronApi()
    if (!api?.nativeMessaging) return

    const invalidate = () => {
      void queryClient.invalidateQueries({ queryKey: NATIVE_MESSAGING_STATUS_KEY })
    }
    const unsubConnected = api.nativeMessaging.onExtensionConnected(invalidate)
    const unsubDisconnected = api.nativeMessaging.onExtensionDisconnected(invalidate)
    return () => {
      unsubConnected()
      unsubDisconnected()
    }
  }, [queryClient])

  return useElectronQuery<NativeMessagingExtensionInfo | null>({
    key: NATIVE_MESSAGING_STATUS_KEY,
    queryFn: async (api) => {
      if (!api.nativeMessaging) return null
      return api.nativeMessaging.getStatus()
    },
    options: {
      refetchInterval: NATIVE_MESSAGING_POLL_MS,
      staleTime: NATIVE_MESSAGING_POLL_MS - 1000,
      retry: false
    }
  })
}
