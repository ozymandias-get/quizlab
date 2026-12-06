import type { UpdateInfo } from '@app/providers'
import { SettingsTabIcon, SettingsTabIntro } from '@shared/ui/components/primitives'
import { InfoIcon } from '@ui/components/Icons'

import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import AppInfoSection from './about/AppInfoSection'
import IssueReportCard from './about/IssueReportCard'
import RepositoryLink from './about/RepositoryLink'
import ShellIntegrationCard from './about/ShellIntegrationCard'
import UpdatesCard from './about/UpdatesCard'

interface AboutTabProps {
  appVersion: string | null
  updateStatus: 'idle' | 'checking' | 'available' | 'latest' | 'error'
  updateInfo: UpdateInfo | null
  checkForUpdates: () => Promise<void>
  openReleasesPage: () => Promise<void>
}

/**
 * About is app metadata only. Cache management lives exclusively in the Storage
 * tab; duplicating its size readout, clear action and deep-clean confirmation
 * here made the two screens disagree and gave a second, unlabelled path to the
 * same destructive operation.
 */
const AboutTab = memo(
  ({ appVersion, updateStatus, updateInfo, checkForUpdates, openReleasesPage }: AboutTabProps) => {
    const { t } = useTranslation()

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

          <IssueReportCard t={t} appVersion={appVersion} />
        </div>
      </div>
    )
  }
)

AboutTab.displayName = 'AboutTab'

export default AboutTab
