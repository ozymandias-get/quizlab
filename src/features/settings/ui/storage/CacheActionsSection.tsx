/**
 * The single manual cache cleanup.
 *
 * The old screen offered safe clear, smart clean, deep clean and a manual
 * refresh side by side; three of those were the same disk sweep with different
 * labels. One button, one honest result.
 *
 * Rendered inside the compact About card, so it is a flat row group instead of
 * a second bordered card.
 */
import type { CacheCleanupResult } from '@shared-core/types'

import { formatBytes } from '@shared/lib/formatUtils'
import { Button } from '@shared/ui/components/primitives'

import type { TFunction } from 'i18next'
import { Loader2, Trash2 } from 'lucide-react'
import { memo } from 'react'

export const CacheActionsSection = memo(function CacheActionsSection({
  isClearing,
  result,
  error,
  onClear,
  t
}: {
  isClearing: boolean
  /** The outcome of this run, or `undefined` before the first click. */
  result: CacheCleanupResult | undefined
  /** A transport/query failure, distinct from a cleanup that ran and failed. */
  error: Error | null
  onClear: () => void
  t: TFunction
}) {
  // A previous run's result must not sit on screen pretending to describe the
  // run that is currently in progress.
  const status = isClearing ? undefined : result?.status
  const visibleError = isClearing ? null : error

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Trash2 className="text-muted h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="text-ql-12 text-foreground font-medium">{t('clear_cache_title')}</span>
      </div>
      <p className="text-ql-11 text-muted">{t('clear_cache_desc')}</p>

      <Button
        type="button"
        onClick={onClear}
        disabled={isClearing}
        aria-busy={isClearing}
        variant="secondary"
        size="sm"
        className="gap-1.5"
      >
        {isClearing ? (
          <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden />
        ) : (
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        )}
        {isClearing ? t('clearing') : t('clear_cache')}
      </Button>

      {visibleError ? (
        <p role="alert" className="text-ql-11 text-danger">
          {t('toast_cache_cleared_failed')}
        </p>
      ) : status === 'failed' ? (
        <p role="alert" className="text-ql-11 text-danger">
          {t('cache_clear_failed')}
        </p>
      ) : status === 'partial' ? (
        <div role="status" className="space-y-1">
          <p className="text-ql-11 text-amber-500">{t('cache_clear_partial')}</p>
          {result && result.bytesFreed > 0 && (
            <p className="text-ql-11 text-muted">
              {t('cache_clear_bytes_freed', { bytes: formatBytes(result.bytesFreed) })}
            </p>
          )}
          {result && result.skippedPartitions > 0 && (
            <p className="text-ql-11 text-muted">
              {t('cache_clear_skipped_partitions', { count: result.skippedPartitions })}
            </p>
          )}
        </div>
      ) : status === 'success' ? (
        <div role="status" className="space-y-1">
          <p className="text-ql-11 text-success">{t('cache_clear_success')}</p>
          {result && result.bytesFreed > 0 && (
            <p className="text-ql-11 text-muted">
              {t('cache_clear_bytes_freed', { bytes: formatBytes(result.bytesFreed) })}
            </p>
          )}
          {result && result.skippedPartitions > 0 && (
            <p className="text-ql-11 text-muted">
              {t('cache_clear_skipped_partitions', { count: result.skippedPartitions })}
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
})
