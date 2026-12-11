import type { UpdateInfo } from '@app/providers'

import { Card } from '@heroui/react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import AppInfoSection from './about/AppInfoSection'
import IssueReportCard from './about/IssueReportCard'
import ShellIntegrationCard from './about/ShellIntegrationCard'
import StorageSettingsSection from './about/StorageSettingsSection'
import UpdatesCard from './about/UpdatesCard'

interface AboutTabProps {
  appVersion: string | null
  updateStatus: 'idle' | 'checking' | 'available' | 'latest' | 'error'
  updateInfo: UpdateInfo | null
  checkForUpdates: () => Promise<void>
  openReleasesPage: () => Promise<void>
}

/**
 * About is the app's system surface: metadata, updates, Windows integration,
 * storage and support. Storage has exactly one UI owner here (the section's
 * own cache query/mutation); there is no second clear action elsewhere.
 *
 * The screen is one compact card with five rows. Each section is a row of the
 * same surface, not a large card competing for attention.
 */
const AboutTab = memo(
  ({ appVersion, updateStatus, updateInfo, checkForUpdates, openReleasesPage }: AboutTabProps) => {
    const { t, i18n } = useTranslation()

    return (
      <div className="pb-4">
        <Card
          variant="default"
          className="border-border/80 bg-surface hover:border-border-secondary flex flex-col gap-0 rounded-2xl border p-0 shadow-none transition-colors"
        >
          <AppInfoSection t={t} appVersion={appVersion} />

          <UpdatesCard
            updateStatus={updateStatus}
            updateInfo={updateInfo}
            t={t}
            checkForUpdates={checkForUpdates}
            openReleasesPage={openReleasesPage}
          />

          <ShellIntegrationCard />

          <StorageSettingsSection />

          <IssueReportCard t={t} appVersion={appVersion} language={i18n.language} />
        </Card>
      </div>
    )
  }
)

AboutTab.displayName = 'AboutTab'

export default AboutTab
