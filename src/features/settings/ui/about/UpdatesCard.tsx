import type { UpdateInfo } from '@app/providers'
import { Button, InlineSpinner } from '@shared/ui/components/primitives'
import { DownloadIcon } from '@ui/components/Icons'

import { memo, type ReactNode } from 'react'

type UpdateStatus = 'idle' | 'checking' | 'available' | 'latest' | 'error'

interface UpdatesCardProps {
  updateStatus: UpdateStatus
  updateInfo: UpdateInfo | null
  t: (key: string) => string
  checkForUpdates: () => Promise<void>
  openReleasesPage: () => Promise<void>
}

function StatusDot({ tone }: { tone: 'success' | 'danger' }) {
  return (
    <span
      aria-hidden
      className={`size-1.5 shrink-0 rounded-full ${tone === 'success' ? 'bg-emerald-500' : 'bg-danger'}`}
    />
  )
}

function renderUpdateStatusContent(
  status: UpdateStatus,
  updateInfo: UpdateInfo | null,
  t: (key: string) => string
): ReactNode {
  switch (status) {
    case 'idle':
      // `idle` means no check has finished yet, not that an update is absent.
      return <p className="text-ql-11 text-muted">{t('update_not_checked')}</p>
    case 'latest':
      return (
        <div className="text-ql-11 flex items-center gap-2 font-medium">
          <StatusDot tone="success" />
          {t('you_have_latest')}
        </div>
      )
    case 'checking':
      return (
        <div className="text-ql-11 text-muted flex items-center gap-2">
          <InlineSpinner size="xs" aria-label={t('checking_updates')} />
          {t('checking_updates')}
        </div>
      )
    case 'available':
      if (!updateInfo) return null

      return (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="text-ql-11 text-foreground font-semibold">{t('new_version')}:</span>
            <span className="text-ql-11 text-foreground font-mono font-medium">
              {updateInfo.version}
            </span>
          </div>
          {updateInfo.releaseName && (
            <p className="text-ql-11 text-muted italic">&ldquo;{updateInfo.releaseName}&rdquo;</p>
          )}
          {updateInfo.releaseNotes && (
            <p className="text-ql-11 text-muted line-clamp-3 leading-relaxed">
              {updateInfo.releaseNotes}
            </p>
          )}
        </div>
      )
    case 'error':
      return (
        <div className="text-ql-11 text-danger flex items-center gap-2 font-medium">
          <StatusDot tone="danger" />
          {t('update_error')}
        </div>
      )
    default:
      return null
  }
}

const UpdatesCard = memo(
  ({ updateStatus, updateInfo, t, checkForUpdates, openReleasesPage }: UpdatesCardProps) => {
    const isChecking = updateStatus === 'checking'
    const isAvailable = updateStatus === 'available'

    return (
      <section
        aria-labelledby="about-updates-title"
        className="border-border flex items-start justify-between gap-3 border-t px-4 py-3"
      >
        <div className="min-w-0 flex-1">
          <h3
            id="about-updates-title"
            className="text-ql-12 text-foreground tracking-ql-tight font-semibold"
          >
            {t('updates')}
          </h3>
          <div className="mt-1 min-w-0">
            {renderUpdateStatusContent(updateStatus, updateInfo, t)}
          </div>
        </div>

        {isAvailable ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void openReleasesPage()}
            className="shrink-0 gap-1.5"
          >
            <DownloadIcon className="size-3.5" />
            <span className="text-ql-12 font-medium">{t('download_from_github')}</span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void checkForUpdates()}
            disabled={isChecking}
            aria-busy={isChecking}
            className="shrink-0 whitespace-nowrap"
          >
            <span className="text-ql-12 font-medium">{t('check_for_updates')}</span>
          </Button>
        )}
      </section>
    )
  }
)

UpdatesCard.displayName = 'UpdatesCard'
export default UpdatesCard
