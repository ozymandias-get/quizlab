import { Button, SettingsRowIcon } from '@shared/ui/components/primitives'

import { Check, CircleNotch, Database, Trash } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import { memo } from 'react'

import { formatTimeAgo } from '../storage/storageUtils'
import AboutActionCard from './AboutActionCard'

interface CacheControlProps {
  t: TFunction
  language: string
  handleClearCache: () => void
  isClearing: boolean
  isClearSuccess: boolean
  handleDeepClean?: () => void
  isDeepCleaning?: boolean
  cacheSize?: string | null
  lastCleanupTime?: number | null
}

const CacheControl = memo(
  ({
    t,
    language,
    handleClearCache,
    isClearing,
    isClearSuccess,
    handleDeepClean,
    isDeepCleaning,
    cacheSize,
    lastCleanupTime
  }: CacheControlProps) => {
    const lastCleanupText = lastCleanupTime
      ? t('cache_last_cleanup', { time: formatTimeAgo(lastCleanupTime, language) })
      : null

    const description = cacheSize
      ? `${t('clear_cache_desc')} (${cacheSize})${lastCleanupText ? ` \u2022 ${lastCleanupText}` : ''}`
      : t('clear_cache_desc')

    return (
      <AboutActionCard
        title={t('clear_cache_title')}
        description={description}
        leading={
          <SettingsRowIcon>
            <Database className="h-4 w-4" />
          </SettingsRowIcon>
        }
        trailing={
          <div className="flex shrink-0 items-center gap-2">
            {handleDeepClean && (
              <Button
                type="button"
                onClick={handleDeepClean}
                disabled={isDeepCleaning}
                variant="destructive-outline"
                size="sm"
                className="gap-1.5"
              >
                {isDeepCleaning ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash className="h-3.5 w-3.5" />
                )}
                <span className="text-ql-12 font-medium">{t('deep_clean')}</span>
              </Button>
            )}
            <Button
              type="button"
              onClick={handleClearCache}
              disabled={isClearing}
              variant="secondary"
              size="sm"
              className="gap-1.5"
            >
              {isClearing ? (
                <>
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  <span className="text-ql-12 font-medium">{t('clearing')}</span>
                </>
              ) : isClearSuccess ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span className="text-ql-12 font-medium">{t('cleared')}</span>
                </>
              ) : (
                <>
                  <Trash className="h-3.5 w-3.5" />
                  <span className="text-ql-12 font-medium">{t('clear_cache')}</span>
                </>
              )}
            </Button>
          </div>
        }
      />
    )
  }
)

CacheControl.displayName = 'CacheControl'
export default CacheControl
