import {
  useCacheInfo,
  useClearCache,
  useDeepCleanCache
} from '@platform/electron/api/useSettingsSystemApi'

import { ConfirmDialog } from '@app/components/ui/confirm-dialog'
import type { UpdateInfo } from '@app/providers'
import { formatBytes } from '@shared/lib/formatUtils'
import { SettingsTabIcon, SettingsTabIntro } from '@shared/ui/components/primitives'
import { InfoIcon } from '@ui/components/Icons'

import { memo, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import AppInfoSection from './about/AppInfoSection'
import CacheControl from './about/CacheControl'
import IssueReportCard from './about/IssueReportCard'
import RepositoryLink from './about/RepositoryLink'
import ShellIntegrationCard from './about/ShellIntegrationCard'
import UpdatesCard from './about/UpdatesCard'
import { groupPartitionCacheRows, resolvePartitionCacheRows } from './storage/cacheUsageSummary'
import { useDeepCleanConfirm } from './storage/useDeepCleanConfirm'

interface AboutTabProps {
  appVersion: string | null
  updateStatus: 'idle' | 'checking' | 'available' | 'latest' | 'error'
  updateInfo: UpdateInfo | null
  checkForUpdates: () => Promise<void>
  openReleasesPage: () => Promise<void>
}

const AboutTab = memo(
  ({ appVersion, updateStatus, updateInfo, checkForUpdates, openReleasesPage }: AboutTabProps) => {
    const { t, i18n } = useTranslation()
    const language = i18n.language

    const {
      mutate: clearCache,
      isPending: isClearing,
      isSuccess: isClearSuccess,
      reset: resetClear
    } = useClearCache()
    const { mutate: deepCleanCache, isPending: isDeepCleaning } = useDeepCleanCache()
    const { data: cacheInfo } = useCacheInfo()

    const handleClearCache = useCallback(() => {
      clearCache()
    }, [clearCache])

    const handleDeepCleanConfirmed = useCallback(() => {
      resetClear()
      deepCleanCache()
    }, [deepCleanCache, resetClear])

    const groups = useMemo(
      () => groupPartitionCacheRows(resolvePartitionCacheRows(cacheInfo, t), t),
      [cacheInfo, t]
    )
    const { requestDeepClean, confirmProps: deepCleanConfirmProps } = useDeepCleanConfirm({
      groups,
      t,
      onConfirm: handleDeepCleanConfirmed
    })

    const cacheSize = useMemo(() => {
      if (!cacheInfo?.breakdown?.total) return null
      return formatBytes(cacheInfo.breakdown.total)
    }, [cacheInfo])

    return (
      <div className="space-y-4 pb-4">
        <SettingsTabIntro
          icon={
            <SettingsTabIcon>
              <InfoIcon className="h-5 w-5" />
            </SettingsTabIcon>
          }
          description={t('configure_settings')}
        />

        <AppInfoSection t={t} appVersion={appVersion} />

        <div className="space-y-4">
          <UpdatesCard
            updateStatus={updateStatus}
            updateInfo={updateInfo}
            t={t}
            checkForUpdates={checkForUpdates}
            openReleasesPage={openReleasesPage}
          />

          <RepositoryLink t={t} />

          <ShellIntegrationCard />

          <CacheControl
            t={t}
            language={language}
            handleClearCache={handleClearCache}
            isClearing={isClearing}
            isClearSuccess={isClearSuccess}
            handleDeepClean={requestDeepClean}
            isDeepCleaning={isDeepCleaning}
            cacheSize={cacheSize}
            lastCleanupTime={cacheInfo?.lastCleanup ?? null}
          />

          <IssueReportCard t={t} appVersion={appVersion} />
        </div>

        <ConfirmDialog {...deepCleanConfirmProps} />
      </div>
    )
  }
)

AboutTab.displayName = 'AboutTab'

export default AboutTab
