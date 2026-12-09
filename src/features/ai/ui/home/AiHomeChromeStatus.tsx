import {
  hasEnabledSiteSession,
  hasSiteSessionNeedingAttention,
  useSiteSessionListQuery
} from '@platform/electron/api/useSiteSessionApi'

import { cn } from '@shared/lib/uiUtils'
import { Button } from '@shared/ui/components/primitives'

import { Globe } from 'lucide-react'
import { memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

interface AiHomeChromeStatusProps {
  onOpenSettings: (tab?: string) => void
}

/**
 * Compact Chrome session signal on AI Home.
 *
 * The old dock button was named after Gemini, but the feature belongs to every
 * site that imports a session from Chrome. It stays hidden while no site has
 * session import switched on, and routes to the unified AI Platforms screen
 * where the Chrome integration section lives.
 */
const AiHomeChromeStatus = memo(function AiHomeChromeStatus({
  onOpenSettings
}: AiHomeChromeStatusProps) {
  const { t } = useTranslation()
  const { data: siteSessionData } = useSiteSessionListQuery()
  const views = siteSessionData?.views ?? []

  const handleClick = useCallback(() => {
    onOpenSettings('models')
  }, [onOpenSettings])

  if (!hasEnabledSiteSession(views)) return null

  const hasSessionNeedingAttention = hasSiteSessionNeedingAttention(views)
  const label = hasSessionNeedingAttention ? t('ws_toolbar_attention') : t('ws_toolbar_title')

  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      onClick={handleClick}
      aria-label={label}
      className="text-ql-12 text-muted hover:text-foreground inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5"
    >
      <span
        aria-hidden
        className={cn(
          'size-1.5 rounded-full',
          hasSessionNeedingAttention ? 'bg-warning motion-safe:animate-pulse' : 'bg-success'
        )}
      />
      <Globe aria-hidden className="size-3.5" />
      <span className="max-w-[14rem] truncate">{label}</span>
    </Button>
  )
})

export default AiHomeChromeStatus
