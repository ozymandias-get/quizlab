import { useCacheInfo, useClearCache } from '@platform/electron/api/useSettingsSystemApi'

import { HardDrive } from 'lucide-react'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { CacheActionsSection } from '../storage/CacheActionsSection'
import { TotalCacheSection } from '../storage/TotalCacheSection'

/**
 * Storage inside About.
 *
 * The cache query and the clear mutation still have exactly one owner (this
 * component), moved here from the removed Storage tab. Opening About only
 * subscribes to the cache query; it never starts a cleanup by itself.
 */
const StorageSettingsSection = () => {
  const { t, i18n } = useTranslation()
  const { data: cacheInfo, isLoading, isError } = useCacheInfo()
  const {
    mutate: clearCache,
    isPending: isClearing,
    data: clearResult,
    error: clearError
  } = useClearCache()

  const handleClear = useCallback(() => {
    // The button is disabled while pending, but a keyboard or assistive
    // activation can still race the same tick. Guard the action itself.
    if (isClearing) return
    clearCache()
  }, [clearCache, isClearing])

  return (
    <section aria-labelledby="about-storage-title" className="border-border border-t px-4 py-3">
      <div className="mb-2 flex items-center gap-2">
        <HardDrive className="text-muted h-3.5 w-3.5 shrink-0" aria-hidden />
        <h3
          id="about-storage-title"
          className="text-ql-12 text-foreground tracking-ql-tight font-semibold"
        >
          {t('storage')}
        </h3>
      </div>
      <p className="text-ql-11 text-muted mb-2.5 leading-relaxed">{t('storage_description')}</p>

      <div className="space-y-3">
        <TotalCacheSection
          totalBytes={cacheInfo?.breakdown.total}
          isLoading={isLoading}
          isError={isError}
          lastCleanup={cacheInfo?.lastCleanup}
          language={i18n.language}
          t={t}
        />

        <CacheActionsSection
          isClearing={isClearing}
          result={clearResult}
          error={clearError}
          onClear={handleClear}
          t={t}
        />
      </div>
    </section>
  )
}

export default StorageSettingsSection
