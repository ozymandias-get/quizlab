import type { SiteSessionView } from '@shared-core/types/siteSession'

import { SettingsSection } from '@shared/ui/components/primitives'
import { GlobeIcon } from '@ui/components/Icons'

import { forwardRef, memo } from 'react'

import SiteSessionCard from '../siteSessions/SiteSessionCard'
import type { SiteSessionTranslate } from '../siteSessions/types'

interface GoogleSharedSessionSectionProps {
  view: SiteSessionView
  isBusy: boolean
  onToggle: (siteId: string) => void
  t: SiteSessionTranslate
}

/**
 * The single management surface for the Google session.
 *
 * Gemini, AI Studio, NotebookLM and Google Drive share one partition and one
 * cookie set, so there is exactly one switch and one status here. The platform
 * rows link back to this block instead of owning a copy.
 */
const GoogleSharedSessionSection = forwardRef<HTMLDivElement, GoogleSharedSessionSectionProps>(
  function GoogleSharedSessionSection({ view, isBusy, onToggle, t }, ref) {
    return (
      <div ref={ref} id="google-shared-session">
        <SettingsSection
          icon={<GlobeIcon className="h-4 w-4" />}
          title={t('ws_google_shared_title')}
          detail={t('ws_google_shared_description')}
        >
          <SiteSessionCard view={view} disabled={isBusy} onToggle={onToggle} embedded t={t} />
        </SettingsSection>
      </div>
    )
  }
)

export default memo(GoogleSharedSessionSection)
