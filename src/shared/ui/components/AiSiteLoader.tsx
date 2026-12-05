import { getAiIcon } from '@ui/components/Icons'

import { memo } from 'react'
import { useTranslation } from 'react-i18next'

interface AiSiteLoaderProps {
  /** Model id used to resolve the site's icon. */
  modelId: string
  /** Registry override (a custom platform can point at another icon). */
  iconKey?: string
}

/**
 * Waiting surface for an AI site.
 *
 * The site's own brand mark is the whole content: it names what is about to
 * appear, and a card full of invented "calibrating" messages competed with the
 * interface it was hiding. The placeholder disappears as soon as the guest
 * paints its first frame.
 */
const AiSiteLoader = memo(function AiSiteLoader({ modelId, iconKey }: AiSiteLoaderProps) {
  const { t } = useTranslation()
  const icon = getAiIcon(iconKey || modelId)
  const initial = (iconKey || modelId).charAt(0).toUpperCase()

  return (
    // No `backdrop-filter`: this surface only exists before the guest paints
    // (and is never re-shown for an in-page load), so the backdrop is the empty
    // panel shell. A full-panel blur there is invisible behind a 95 % opaque
    // background and lands exactly while the page is loading.
    <div
      role="status"
      aria-label={t('loading')}
      data-testid="ai-site-loader"
      className="bg-surface absolute inset-0 z-10 flex items-center justify-center"
    >
      <span
        aria-hidden
        className="border-border bg-surface ring-border flex size-16 items-center justify-center rounded-2xl border shadow-[var(--overlay-shadow)] ring-1 motion-safe:animate-pulse [&_svg]:size-9"
      >
        {icon ?? <span className="text-ql-18 text-foreground font-bold uppercase">{initial}</span>}
      </span>
    </div>
  )
})

export default AiSiteLoader
