import { getSiteSessionMemberAppName } from '@shared-core/constants/siteSessionMemberApps'
import type { SiteSessionView } from '@shared-core/types/siteSession'

import { Button } from '@shared/ui/components/primitives'

import { memo } from 'react'

import SettingsToggleSwitch from '../shared/SettingsToggleSwitch'
import {
  getSiteSessionImportedAt,
  getSiteSessionStatusDotTone
} from '../siteSessions/sessionStatus'
import type { SiteSessionQueryState, SiteSessionTranslate } from '../siteSessions/types'

interface PlatformSessionSectionProps {
  view: SiteSessionView | null
  queryState: SiteSessionQueryState
  isGoogleShared: boolean
  isBusy: boolean
  onToggle: (siteId: string) => void
  onManageGoogle: () => void
  t: SiteSessionTranslate
}

/**
 * One platform's session panel.
 *
 * Google members never get their own switch: they share one site, so their
 * panel links to the single shared section instead of pretending to own state.
 * A platform with no session target shows that fact rather than a dead control.
 */
const PlatformSessionSection = memo(function PlatformSessionSection({
  view,
  queryState,
  isGoogleShared,
  isBusy,
  onToggle,
  onManageGoogle,
  t
}: PlatformSessionSectionProps) {
  if (!view) {
    if (queryState === 'loading') {
      return (
        <p
          role="status"
          className="text-ql-12 text-muted border-border bg-surface rounded-lg border px-3 py-2.5 leading-relaxed"
        >
          {t('ws_session_loading')}
        </p>
      )
    }

    if (queryState === 'error') {
      return (
        <p
          role="alert"
          className="text-ql-12 text-danger border-danger/30 bg-danger/10 rounded-lg border px-3 py-2.5 leading-relaxed"
        >
          {t('ws_session_query_error')}
        </p>
      )
    }

    return (
      <p className="text-ql-12 text-muted border-border bg-surface rounded-lg border px-3 py-2.5 leading-relaxed">
        {t('ws_session_unavailable')}
      </p>
    )
  }

  const importedAt = getSiteSessionImportedAt(view.status, view.importedAt)

  if (isGoogleShared) {
    const memberNames = view.memberAppIds.map(getSiteSessionMemberAppName)
    return (
      <div className="flex flex-col gap-3">
        <div className="border-border bg-surface flex flex-col gap-2 rounded-lg border px-3 py-2.5">
          <p className="text-ql-12 text-foreground font-semibold">
            {t('ws_google_shared_member_title')}
          </p>
          <p className="text-ql-11 text-muted leading-relaxed">
            {t('ws_google_shared_member_desc')}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {memberNames.map((name) => (
              <span
                key={name}
                className="text-muted text-ql-11 border-border bg-surface-tertiary rounded-full border px-2.5 py-1 font-medium"
              >
                {name}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden
              className={`size-1.5 shrink-0 rounded-full ${getSiteSessionStatusDotTone(view.status)}`}
            />
            <span className="text-ql-11 text-muted">{t(`ws_status_${view.status}`)}</span>
            {importedAt && (
              <span className="text-ql-11 text-muted">
                · {t('ws_last_pull', { time: importedAt })}
              </span>
            )}
          </div>
          {view.lastError && (
            <p className="text-ql-11 text-danger">{t(`ws_error_${view.lastError}`)}</p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onManageGoogle}
            className="mt-1 self-start"
          >
            <span className="text-ql-11 font-semibold">{t('ws_google_shared_manage_btn')}</span>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="border-border bg-surface flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-ql-11 text-muted flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden
              className={`size-1.5 shrink-0 rounded-full ${getSiteSessionStatusDotTone(view.status)}`}
            />
            <span className="truncate">{t(`ws_status_${view.status}`)}</span>
          </p>
          {importedAt && (
            <p className="text-ql-11 text-muted mt-1">{t('ws_last_pull', { time: importedAt })}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-ql-11 text-muted font-medium">{t('ws_toggle_label')}</span>
          <SettingsToggleSwitch
            aria-label={t('ws_toggle_label')}
            checked={view.enabled}
            onChange={() => onToggle(view.siteId)}
            disabled={isBusy}
          />
        </div>
      </div>

      {view.lastError && (
        <p className="text-ql-11 text-danger">{t(`ws_error_${view.lastError}`)}</p>
      )}

      <p className="text-ql-11 text-muted leading-relaxed">{t('ws_toggle_hint')}</p>
    </div>
  )
})

export default PlatformSessionSection
