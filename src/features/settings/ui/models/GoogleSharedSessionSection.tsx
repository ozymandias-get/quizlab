import type { SiteSessionView } from '@shared-core/types/siteSession'

import { SettingsSection } from '@shared/ui/components/primitives'
import { GlobeIcon } from '@ui/components/Icons'

import { forwardRef, memo } from 'react'

import SiteSessionCard from '../siteSessions/SiteSessionCard'
import type { SiteSessionQueryState, SiteSessionTranslate } from '../siteSessions/types'

interface GoogleSharedSessionSectionProps {
  view: SiteSessionView | null
  queryState: SiteSessionQueryState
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
 *
 * The section stays visible while the list loads or fails. Hiding it would read
 * as "the shared session no longer exists", which the query state does not
 * prove.
 */
const GoogleSharedSessionSection = forwardRef<HTMLDivElement, GoogleSharedSessionSectionProps>(
  function GoogleSharedSessionSection({ view, queryState, isBusy, onToggle, t }, ref) {
    const placeholder =
      queryState === 'loading'
        ? { role: 'status' as const, className: 'text-muted', key: 'ws_session_loading' }
        : queryState === 'error'
          ? {
              role: 'alert' as const,
              className: 'text-danger border-danger/30 bg-danger/10',
              key: 'ws_session_query_error'
            }
          : {
              role: 'status' as const,
              className: 'text-muted',
              key: 'ws_google_shared_unavailable'
            }

    return (
      <div ref={ref} id="google-shared-session">
        <SettingsSection
          icon={<GlobeIcon className="h-4 w-4" />}
          title={t('ws_google_shared_title')}
          detail={t('ws_google_shared_description')}
        >
          {view ? (
            <SiteSessionCard view={view} disabled={isBusy} onToggle={onToggle} embedded t={t} />
          ) : (
            <p
              role={placeholder.role}
              className={`text-ql-12 border-border rounded-lg border px-3 py-2.5 leading-relaxed ${placeholder.className}`}
            >
              {t(placeholder.key)}
            </p>
          )}
        </SettingsSection>
      </div>
    )
  }
)

export default memo(GoogleSharedSessionSection)
