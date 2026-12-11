import type { AiPlatform } from '@shared-core/types'

import { IconButton, SettingsRowIcon } from '@shared/ui/components/primitives'
import { GridIcon } from '@ui/components/Icons'

import { ChevronRight, Star } from 'lucide-react'
import { memo, type ReactNode } from 'react'

import { getAiPlatformIcon, getAiPlatformLabel } from '../shared/aiPlatformPresentation'
import SettingsToggleSwitch from '../shared/SettingsToggleSwitch'

/** Wraps every case-insensitive occurrence of `query` in a highlight mark. */
function highlightMatch(text: string, query: string): ReactNode {
  const needle = query.trim()
  if (!needle) return text
  const haystack = text.toLowerCase()
  const target = needle.toLowerCase()
  let cursor = 0
  let index = haystack.indexOf(target)
  if (index === -1) return text

  const parts: ReactNode[] = []
  let key = 0
  while (index !== -1) {
    if (index > cursor) parts.push(text.slice(cursor, index))
    parts.push(
      <mark key={key} className="text-foreground rounded-sm bg-amber-400/30">
        {text.slice(index, index + target.length)}
      </mark>
    )
    key += 1
    cursor = index + target.length
    index = haystack.indexOf(target, cursor)
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

function hostnameOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

interface AiModelRowProps {
  modelKey: string
  site: AiPlatform
  isEnabled: boolean
  isLastModel: boolean
  isFavorite: boolean
  canFavorite: boolean
  searchQuery: string
  t: (key: string) => string
  onToggle: (key: string) => void
  onToggleFavorite: (key: string) => void
  isExpanded?: boolean
  onToggleExpanded?: (key: string) => void
}

/**
 * Lightweight AI-Home-style platform card.
 *
 * Uses a flat native group + button overlay instead of an Accordion/Panel tree
 * so large catalogues render and scroll without layout or animation stutter.
 */
const AiModelRow = memo(function AiModelRow({
  modelKey,
  site,
  isEnabled,
  isLastModel,
  isFavorite,
  canFavorite,
  searchQuery,
  t,
  onToggle,
  onToggleFavorite,
  isExpanded = false,
  onToggleExpanded
}: AiModelRowProps) {
  const isCustom = site.isCustom
  const hostname = hostnameOf(site.url)
  const platformLabel = getAiPlatformLabel(site, modelKey, t)
  const isDisclosureEnabled = Boolean(onToggleExpanded)

  return (
    <div
      role="group"
      aria-label={platformLabel}
      className={`group/row relative flex items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 ${
        isExpanded
          ? 'border-border-secondary bg-surface-secondary/70'
          : 'border-border/80 bg-surface hover:border-border-secondary'
      }`}
    >
      {isDisclosureEnabled && (
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={`${t(isExpanded ? 'ai_platform_collapse' : 'ai_platform_expand')} — ${platformLabel}`}
          onClick={() => onToggleExpanded?.(modelKey)}
          className="focus-visible:inset-ring-focus hover:bg-surface-secondary/60 absolute inset-0 z-0 h-full w-full cursor-pointer rounded-2xl focus-visible:inset-ring-2 focus-visible:outline-none"
        />
      )}

      <div className="pointer-events-none relative z-10 flex min-w-0 items-center gap-3">
        <SettingsRowIcon className="size-9 rounded-xl">
          {getAiPlatformIcon(site, modelKey, <GridIcon className="h-5 w-5" />)}
        </SettingsRowIcon>

        <div className="min-w-0 space-y-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-ql-13 text-foreground truncate font-semibold">
              {highlightMatch(platformLabel, searchQuery)}
            </span>
            {isCustom && (
              <span className="text-accent border-accent/20 bg-surface-secondary text-ql-10 shrink-0 rounded-md border px-1.5 py-0.5 font-semibold uppercase">
                {t('custom_badge')}
              </span>
            )}
          </div>
          <div className="text-ql-11 flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden
              className={`size-1.5 shrink-0 rounded-full ${
                isEnabled ? 'bg-emerald-400' : 'bg-muted/40'
              }`}
            />
            <span className="sr-only">{isEnabled ? t('model_active') : t('model_inactive')}</span>
            {hostname && <span className="text-muted truncate">{hostname}</span>}
          </div>
        </div>
      </div>

      <div className="pointer-events-none relative z-10 flex shrink-0 items-center gap-1">
        {canFavorite && (
          <IconButton
            type="button"
            size="compact"
            variant="ghost"
            aria-pressed={isFavorite}
            aria-label={`${t(isFavorite ? 'remove_favorite_model' : 'add_favorite_model')} — ${platformLabel}`}
            className={`pointer-events-auto ${isFavorite ? 'text-amber-400' : 'text-muted'}`}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onToggleFavorite(modelKey)
            }}
          >
            <Star fill={isFavorite ? 'currentColor' : 'none'} />
          </IconButton>
        )}

        <SettingsToggleSwitch
          aria-label={platformLabel}
          checked={isEnabled}
          onChange={() => !isLastModel && onToggle(modelKey)}
          disabled={isLastModel}
          className="pointer-events-auto"
        />

        {isDisclosureEnabled && (
          <ChevronRight
            aria-hidden
            className={`text-muted group-hover/row:text-foreground pointer-events-none ms-0.5 size-3.5 shrink-0 transition-transform ${
              isExpanded ? 'rotate-90' : ''
            }`}
          />
        )}
      </div>
    </div>
  )
})

export default AiModelRow
