/**
 * The cache status section: total size, the fact that automatic cleanup is
 * app-managed, and the last cleanup time when one is actually known.
 *
 * No pressure meter, capacity percentage or per-source breakdown lives here any
 * more. The scheduler still computes pressure internally; the user only needs
 * to know how much disk the cache uses.
 */
import { formatBytes } from '@shared/lib/formatUtils'
import { SettingsSection } from '@shared/ui/components/primitives'

import type { TFunction } from 'i18next'
import { HardDrive, Loader2 } from 'lucide-react'
import { memo } from 'react'

import { formatTimeAgo } from './storageUtils'

export const TotalCacheSection = memo(function TotalCacheSection({
  totalBytes,
  isLoading,
  isError,
  lastCleanup,
  language,
  t
}: {
  /** `undefined` = not measured yet, never treated as an empty cache. */
  totalBytes: number | undefined
  isLoading: boolean
  isError: boolean
  lastCleanup: number | null | undefined
  language: string
  t: TFunction
}) {
  const measurementFailed = isError || (!isLoading && totalBytes === undefined)

  return (
    <SettingsSection
      icon={<HardDrive className="h-4 w-4" />}
      title={t('total_cache')}
      detail={t('cache_auto_managed_desc')}
    >
      {isLoading ? (
        <div role="status" className="flex items-center gap-2">
          <Loader2 className="text-muted h-4 w-4 motion-safe:animate-spin" aria-hidden />
          <span className="text-ql-12 text-muted">{t('cache_measuring')}</span>
        </div>
      ) : measurementFailed || totalBytes === undefined ? (
        <p role="alert" className="text-ql-12 text-danger">
          {t('cache_measure_failed')}
        </p>
      ) : (
        <p className="text-ql-20 text-foreground font-semibold tabular-nums">
          {formatBytes(totalBytes)}
        </p>
      )}

      {lastCleanup ? (
        <p className="text-ql-11 text-muted">
          {t('cache_last_cleanup', { time: formatTimeAgo(lastCleanup, language) })}
        </p>
      ) : (
        <p className="text-ql-11 text-muted">{t('cache_never_cleaned')}</p>
      )}
    </SettingsSection>
  )
})
