import type { Tab } from '@app/providers/ai-context'
import { Button } from '@shared/ui/components/primitives'

import { MousePointerClick, Search, X } from 'lucide-react'
import { type KeyboardEvent, memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { type AiSiteMap, safeAiAccentColor } from '../../model/home'

interface AiHomeHeroProps {
  activeTabId: string
  aiSites: AiSiteMap
  isCompact: boolean
  onOpenModel: (id: string) => void
  /** Activates an already-open tab by id without creating a new session. */
  onOpenTab?: (tabId: string) => void
  onSearchChange?: (value: string) => void
  searchQuery?: string
  tabs: Tab[]
}

const AiHomeHero = memo(function AiHomeHero({
  activeTabId,
  aiSites,
  isCompact,
  onOpenModel,
  onOpenTab,
  onSearchChange,
  searchQuery = '',
  tabs
}: AiHomeHeroProps) {
  const { t } = useTranslation()
  const hiddenTabCount = Math.max(0, tabs.length - 5)

  const handleSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape' && searchQuery && onSearchChange) {
        event.preventDefault()
        onSearchChange('')
      }
    },
    [onSearchChange, searchQuery]
  )

  return (
    <section className="border-border/80 bg-surface relative overflow-hidden rounded-2xl border p-4 sm:p-5">
      {/* Subtle top hairline sheen & ambient corner tint */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -left-24 size-64 rounded-full opacity-20 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, var(--selection-color-source, var(--color-accent, #6366f1)) 0%, transparent 70%)'
        }}
      />

      <div className="relative flex flex-col gap-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className={isCompact ? 'max-w-none' : 'max-w-2xl'}>
            <h1 className="text-foreground text-ql-20 tracking-ql-tight font-semibold">
              {t('ai_home.title')}
            </h1>
            <p className="text-ql-12 text-muted mt-1 leading-relaxed">{t('ai_home.description')}</p>
          </div>

          {tabs.length > 0 && (
            <span className="border-border/80 bg-default/70 text-ql-11 text-foreground/90 inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium tabular-nums backdrop-blur-sm">
              <span
                className="bg-accent size-1.5 rounded-full shadow-[0_0_8px_currentColor]"
                aria-hidden
              />
              {t('ai_home.open_tabs_count', { count: tabs.length })}
            </span>
          )}
        </div>

        {onSearchChange && (
          <div className="border-border/80 bg-default/40 focus-within:border-focus/60 focus-within:bg-default/60 focus-within:ring-focus/20 relative flex items-center rounded-xl border transition-all focus-within:ring-2">
            <Search
              aria-hidden
              className="text-muted pointer-events-none ml-3.5 h-4 w-4 shrink-0"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t('ai_home.search_placeholder')}
              aria-label={t('ai_home.search_placeholder')}
              className="text-ql-13 text-foreground placeholder:text-muted/70 h-10 w-full bg-transparent px-3 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <div className="mr-2 flex shrink-0 items-center gap-1.5">
                <kbd className="border-border/80 bg-surface text-ql-10 text-muted hidden rounded border px-1.5 py-0.5 font-mono sm:inline-block">
                  Esc
                </kbd>
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label={t('ai_home.search_clear')}
                  title={t('ai_home.search_clear')}
                  className="text-muted hover:text-foreground hover:bg-default flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors"
                >
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {tabs.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="text-muted flex items-center gap-2">
              <span className="text-ql-10 tracking-ql-label font-semibold uppercase">
                {t('ai_home_open_tabs_label')}
              </span>
              <span aria-hidden className="bg-border/50 h-px flex-1" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tabs.slice(0, 5).map((tab) => {
                const site = aiSites[tab.modelId]
                const accent = safeAiAccentColor(site?.color)
                const isActive = tab.id === activeTabId
                const displayName = site?.displayName || site?.name || tab.modelId
                const sameModelTabs = tabs.filter((candidate) => candidate.modelId === tab.modelId)
                const sessionNumber =
                  sameModelTabs.findIndex((candidate) => candidate.id === tab.id) + 1
                // There is no stored conversation title for web tabs; numbering the
                // duplicates is the only honest disambiguator. URL path tails are
                // technical ids, so they are not shown as a fake session name.
                const label =
                  sameModelTabs.length > 1 ? `${displayName} (${sessionNumber})` : displayName
                return (
                  <Button
                    key={tab.id}
                    type="button"
                    variant={isActive ? 'outline' : 'ghost'}
                    size="xs"
                    onClick={() => (onOpenTab ? onOpenTab(tab.id) : onOpenModel(tab.modelId))}
                    aria-current={isActive ? 'true' : undefined}
                    title={label}
                    style={
                      isActive
                        ? {
                            borderColor: `color-mix(in srgb, ${accent} 45%, transparent)`,
                            backgroundColor: `color-mix(in srgb, ${accent} 10%, transparent)`
                          }
                        : undefined
                    }
                    className="max-w-[220px] gap-1.5 rounded-full border px-3 py-1 @max-[420px]:max-w-[10rem]"
                  >
                    <span
                      aria-hidden
                      className="size-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: accent,
                        boxShadow: isActive
                          ? `0 0 8px color-mix(in srgb, ${accent} 65%, transparent)`
                          : undefined
                      }}
                    />
                    <span className="min-w-0 truncate">{label}</span>
                  </Button>
                )
              })}
              {hiddenTabCount > 0 && (
                <span
                  className="text-ql-10 text-muted border-border bg-default inline-flex h-6 shrink-0 items-center rounded-full border px-2 font-semibold tabular-nums"
                  title={t('ai_home_more_tabs', { total: hiddenTabCount })}
                >
                  +{hiddenTabCount}
                  <span className="sr-only">
                    {' '}
                    {t('ai_home_more_tabs', { total: hiddenTabCount })}
                  </span>
                </span>
              )}
            </div>
          </div>
        )}

        {tabs.length === 0 && !searchQuery && (
          <div className="text-muted flex items-center gap-2 pt-0.5">
            <MousePointerClick
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--selection-color-source, currentColor)' }}
            />
            <p className="text-ql-12">{t('ai_home.get_started_hint')}</p>
          </div>
        )}
      </div>
    </section>
  )
})

export default AiHomeHero
