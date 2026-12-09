import { useAppVersion } from '@platform/electron/api/useSettingsSystemApi'
import { useOpenExternal } from '@platform/electron/api/useSystemApi'

import { type UpdateInfo, useUpdate } from '@app/providers'
import { APP_CONSTANTS } from '@shared/constants/appConstants'

import { useCallback, useMemo } from 'react'

interface UseSettingsReturn {
  appVersion: string | null
  updateStatus: 'checking' | 'error' | 'available' | 'latest' | 'idle'
  updateInfo: UpdateInfo | null
  checkForUpdates: () => Promise<void>
  openReleasesPage: () => Promise<void>
}

export function useSettings(): UseSettingsReturn {
  const {
    hasUpdateAvailable,
    updateInfo: appUpdateInfo,
    isCheckingUpdate,
    hasCheckedUpdate,
    checkForUpdates: appCheckForUpdates
  } = useUpdate()

  const { data: appVersion } = useAppVersion()
  const { mutate: openExternal } = useOpenExternal()

  const updateStatus = useMemo(() => {
    if (isCheckingUpdate) return 'checking'
    if (appUpdateInfo?.error) return 'error'
    if (hasUpdateAvailable) return 'available'
    if (hasCheckedUpdate && !hasUpdateAvailable) return 'latest'
    return 'idle'
  }, [isCheckingUpdate, appUpdateInfo, hasUpdateAvailable, hasCheckedUpdate])

  const checkForUpdates = useCallback(async () => {
    await appCheckForUpdates()
  }, [appCheckForUpdates])

  const openReleasesPage = useCallback(async () => {
    openExternal(APP_CONSTANTS.GITHUB_RELEASES_URL)
  }, [openExternal])

  return useMemo(
    () => ({
      appVersion: appVersion ?? null,
      updateStatus,
      updateInfo: appUpdateInfo,
      checkForUpdates,
      openReleasesPage
    }),
    [appVersion, updateStatus, appUpdateInfo, checkForUpdates, openReleasesPage]
  )
}
