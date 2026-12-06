import { GOOGLE_AI_WEB_SESSION_PARTITION } from '@shared-core/constants/googleAiWebApps'
import type { AiPlatform } from '@shared-core/types'

import { Button } from '@shared/ui/components/primitives'
import { RefreshIcon, TrashIcon } from '@ui/components/Icons'

import { memo } from 'react'

interface PlatformGeneralSectionProps {
  site: AiPlatform
  isEnabled: boolean
  isDefault: boolean
  isDeleting: boolean
  isClearingData: boolean
  onSetDefault: () => void
  onClearData: () => void
  onDelete: () => void
  t: (key: string) => string
}

/**
 * The non-repeatable half of platform management: the default selection and
 * the two destructive actions. Enable and favourite stay on the row above, so
 * this section does not duplicate them.
 */
const PlatformGeneralSection = memo(function PlatformGeneralSection({
  site,
  isEnabled,
  isDefault,
  isDeleting,
  isClearingData,
  onSetDefault,
  onClearData,
  onDelete,
  t
}: PlatformGeneralSectionProps) {
  const hostname = (() => {
    try {
      return site.url ? new URL(site.url).hostname : ''
    } catch {
      return ''
    }
  })()
  const usesGooglePartition = site.partition === GOOGLE_AI_WEB_SESSION_PARTITION

  return (
    <div className="flex flex-col gap-3">
      <div className="border-border bg-surface flex flex-col gap-2 rounded-lg border px-3 py-2.5">
        <span className="text-ql-10 tracking-ql-label text-muted font-semibold uppercase">
          {t('ai_platform_default_label')}
        </span>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-ql-12 text-muted leading-relaxed">
            {isDefault ? t('ai_platform_default_current') : t('ai_platform_default_hint')}
          </span>
          {isDefault ? (
            <span className="text-ql-10 border-accent/25 bg-accent/10 text-accent rounded-full border px-2 py-0.5 font-semibold">
              {t('is_default_model')}
            </span>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!isEnabled}
              onClick={onSetDefault}
              className="shrink-0"
            >
              <span className="text-ql-11 font-semibold">{t('set_as_default')}</span>
            </Button>
          )}
        </div>
      </div>

      {hostname && (
        <div className="border-border bg-surface flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
          <span className="text-ql-10 tracking-ql-label text-muted font-semibold uppercase">
            {t('ai_platform_address_label')}
          </span>
          <code className="text-ql-11 text-foreground truncate font-mono" title={site.url}>
            {hostname}
          </code>
        </div>
      )}

      <div className="border-border flex flex-col gap-2.5 rounded-lg border px-3 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-ql-12 text-foreground font-semibold">{t('clear_ai_model_data')}</p>
            <p className="text-ql-11 text-muted mt-0.5 leading-relaxed">
              {t('ai_platform_clear_data_hint')}
            </p>
            {usesGooglePartition && (
              <p className="text-ql-11 text-warning mt-1 leading-relaxed">
                {t('ai_platform_clear_google_hint')}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isClearingData}
            onClick={onClearData}
            className="shrink-0 gap-1.5"
          >
            <RefreshIcon className="h-3.5 w-3.5" />
            <span className="text-ql-11 font-semibold">{t('reset')}</span>
          </Button>
        </div>

        {site.isCustom && (
          <div className="border-border flex flex-wrap items-start justify-between gap-3 border-t pt-2.5">
            <div className="min-w-0">
              <p className="text-ql-12 text-foreground font-semibold">{t('delete_custom_ai')}</p>
              <p className="text-ql-11 text-muted mt-0.5 leading-relaxed">
                {t('ai_platform_delete_hint')}
              </p>
            </div>
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              disabled={isDeleting}
              onClick={onDelete}
              className="shrink-0 gap-1.5"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span className="text-ql-11 font-semibold">{t('delete')}</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  )
})

export default PlatformGeneralSection
