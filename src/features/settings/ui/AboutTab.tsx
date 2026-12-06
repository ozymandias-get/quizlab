import type { UpdateInfo } from '@app/providers'

import { Card } from '@heroui/react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import AppInfoSection from './about/AppInfoSection'
import IssueReportCard from './about/IssueReportCard'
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
 *
 * The screen is one compact card with four rows. App information, updates,
 * Windows integration and support are sections of the same surface, not four
 * large cards competing for attention.
 */
const AboutTab = memo(
  ({ appVersion, updateStatus, updateInfo, checkForUpdates, openReleasesPage }: AboutTabProps) => {
    const { t, i18n } = useTranslation()

    return (
      <div className="pb-4">
        <Card
          variant="default"
          className="border-border flex flex-col gap-0 rounded-2xl border p-0 shadow-none"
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

          <IssueReportCard t={t} appVersion={appVersion} language={i18n.language} />
        </Card>
      </div>
    )
  }
)

AboutTab.displayName = 'AboutTab'

export default AboutTab
