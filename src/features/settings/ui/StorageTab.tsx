/**
 * Storage settings, reduced to the two things a user needs: how much cache the
 * app uses, and one button to clean it.
 *
 * Pressure, partition activity and eviction are still computed in the main
 * process; they drive the scheduler, not this screen. The detailed breakdown,
 * the per-platform clear rows and the auto-clean switch were removed because
 * they exposed internals without changing what the user could safely do.
 */
import { useCacheInfo, useClearCache } from '@platform/electron/api/useSettingsSystemApi'

import { SettingsTabIcon, SettingsTabIntro } from '@shared/ui/components/primitives'
import { RefreshIcon } from '@ui/components/Icons'

import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { CacheActionsSection } from './storage/CacheActionsSection'
import { TotalCacheSection } from './storage/TotalCacheSection'

function StorageTab() {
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
    <div className="space-y-4 pb-4">
      <SettingsTabIntro
        icon={
          <SettingsTabIcon>
            <RefreshIcon className="h-5 w-5" />
          </SettingsTabIcon>
        }
        description={t('storage_description')}
      />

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
  )
}

export default StorageTab
