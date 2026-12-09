/**
 * The cache status block: total size, the fact that automatic cleanup is
 * app-managed, and the last cleanup time when one is actually known.
 *
 * No pressure meter, capacity percentage or per-source breakdown lives here any
 * more. The scheduler still computes pressure internally; the user only needs
 * to know how much disk the cache uses.
 *
 * Rendered inside the compact About card, so it is a flat row group instead of
 * a second bordered card.
 */
import { formatBytes } from '@shared/lib/formatUtils'

import type { TFunction } from 'i18next'
import { HardDrive, Loader2 } from 'lucide-react'
import { memo } from 'react'

import { formatTimeAgo } from './storageUtils'

function TotalCacheSection({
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
  const hasMeasurementFailed = isError || (!isLoading && totalBytes === undefined)

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-ql-12 text-foreground flex items-center gap-2 font-medium">
          <HardDrive className="text-muted h-3.5 w-3.5 shrink-0" aria-hidden />
          {t('total_cache')}
        </span>

        {isLoading ? (
          <span role="status" className="text-ql-11 text-muted flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden />
            {t('cache_measuring')}
          </span>
        ) : hasMeasurementFailed || totalBytes === undefined ? (
          <span role="alert" className="text-ql-11 text-danger">
            {t('cache_measure_failed')}
          </span>
        ) : (
          <span className="text-ql-13 text-foreground font-semibold tabular-nums">
            {formatBytes(totalBytes)}
          </span>
        )}
      </div>

      <p className="text-ql-11 text-muted">{t('cache_auto_managed_desc')}</p>

      {lastCleanup ? (
        <p className="text-ql-11 text-muted">
          {t('cache_last_cleanup', { time: formatTimeAgo(lastCleanup, language) })}
        </p>
      ) : (
        <p className="text-ql-11 text-muted">{t('cache_never_cleaned')}</p>
      )}
    </div>
  )
}

export default memo(TotalCacheSection)
