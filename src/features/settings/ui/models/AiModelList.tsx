import type { AiPlatform } from '@shared-core/types'

import { Button, EmptyState, IconButton, SettingsRowIcon } from '@shared/ui/components/primitives'
import { GridIcon } from '@ui/components/Icons'

import { SearchField } from '@heroui/react'
import { ChevronDown, Globe, Sparkles, Star, X } from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getAiPlatformIcon, getAiPlatformLabel } from '../shared/aiPlatformPresentation'
import AiModelRow from './AiModelRow'

interface AiModelListProps {
  modelsList: string[]
  enabledModels: string[]
  favoriteModels?: string[]
  toggleFavoriteModel?: (key: string) => void
  aiSites: Record<string, AiPlatform>
  toggleModel: (key: string) => void
  minEnabledModels: number
  t: (key: string) => string
  expandedPlatformId?: string | null
  exitingPlatformIds?: string[]
  onToggleExpanded?: (key: string) => void
  onCloseAnimationEnd?: (key: string) => void
  renderDetails?: (key: string) => ReactNode
}

interface LatestHandlers {
  aiSites: Record<string, AiPlatform>
  toggleModel: (key: string) => void
  toggleFavoriteModel?: (key: string) => void
  t: (key: string) => string
}

type FilterMode = 'all' | 'active' | 'favorites'

const SECTION_HEADER_CLASS = 'flex items-center gap-2 px-0.5'
const SECTION_ICON_CLASS =
  'border-border/80 bg-surface text-muted flex size-6 items-center justify-center rounded-md border'
const SECTION_TITLE_CLASS = 'text-ql-12 text-foreground font-semibold'
const SECTION_COUNT_CLASS =
  'text-ql-11 border-border/80 bg-surface text-muted rounded-full border px-2 py-0.25 font-medium tabular-nums'

const AiModelList = memo(function AiModelList({
  modelsList,
  enabledModels,
  favoriteModels = [],
  toggleFavoriteModel,
  aiSites,
  toggleModel,
  minEnabledModels,
  t,
  expandedPlatformId,
  exitingPlatformIds = [],
  onToggleExpanded,
  onCloseAnimationEnd,
  renderDetails
}: AiModelListProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [showInactive, setShowInactive] = useState(false)

  const latest = useRef<LatestHandlers>({
    aiSites,
    toggleModel,
    toggleFavoriteModel,
    t
  })
  latest.current = {
    aiSites,
    toggleModel,
    toggleFavoriteModel,
    t
  }

  const enabledSet = useMemo(() => new Set(enabledModels), [enabledModels])
  const favoriteSet = useMemo(() => new Set(favoriteModels), [favoriteModels])
  const modelIdSet = useMemo(() => new Set(modelsList), [modelsList])
  const enabledModelCount = useMemo(
    () => enabledModels.filter((id) => modelIdSet.has(id)).length,
    [enabledModels, modelIdSet]
  )

  useEffect(() => {
    if (!onCloseAnimationEnd || exitingPlatformIds.length === 0) return
    for (const id of exitingPlatformIds) {
      onCloseAnimationEnd(id)
    }
  }, [exitingPlatformIds, onCloseAnimationEnd])

  const trimmedQuery = searchQuery.trim().toLowerCase()
  const isSearchingOrFiltering = trimmedQuery.length > 0 || filterMode !== 'all'

  const filteredModelsList = useMemo(() => {
    return modelsList.filter((key) => {
      if (filterMode === 'active' && !enabledSet.has(key)) return false
      if (filterMode === 'favorites' && !favoriteSet.has(key)) return false
      if (!trimmedQuery) return true
      const site = aiSites[key]
      if (!site) return key.toLowerCase().includes(trimmedQuery)
      const name = (site.name || '').toLowerCase()
      const displayName = (site.displayName || '').toLowerCase()
      const url = (site.url || '').toLowerCase()
      return (
        key.toLowerCase().includes(trimmedQuery) ||
        name.includes(trimmedQuery) ||
        displayName.includes(trimmedQuery) ||
        url.includes(trimmedQuery)
      )
    })
  }, [modelsList, aiSites, trimmedQuery, filterMode, enabledSet, favoriteSet])

  const { favoriteIds, activeIds, inactiveIds } = useMemo(() => {
    const favorites: string[] = []
    const active: string[] = []
    const inactive: string[] = []

    for (const id of modelsList) {
      if (favoriteSet.has(id)) {
        favorites.push(id)
      } else if (enabledSet.has(id)) {
        active.push(id)
      } else {
        inactive.push(id)
      }
    }

    return { favoriteIds: favorites, activeIds: active, inactiveIds: inactive }
  }, [modelsList, favoriteSet, enabledSet])

  const handleToggle = useCallback((key: string) => {
    latest.current.toggleModel(key)
  }, [])

  const handleToggleFavorite = useCallback((key: string) => {
    latest.current.toggleFavoriteModel?.(key)
  }, [])

  const renderCard = useCallback(
    (key: string) => {
      const site = aiSites[key]
      if (!site) return null
      const isEnabled = enabledSet.has(key)
      const isLastModel = isEnabled && enabledModelCount <= minEnabledModels

      return (
        <AiModelRow
          key={key}
          modelKey={key}
          site={site}
          isEnabled={isEnabled}
          isLastModel={isLastModel}
          isFavorite={favoriteSet.has(key)}
          canFavorite={Boolean(toggleFavoriteModel)}
          searchQuery={searchQuery}
          t={t}
          onToggle={handleToggle}
          onToggleFavorite={handleToggleFavorite}
          isExpanded={expandedPlatformId === key}
          onToggleExpanded={onToggleExpanded}
        />
      )
    },
    [
      aiSites,
      enabledSet,
      enabledModelCount,
      minEnabledModels,
      favoriteSet,
      toggleFavoriteModel,
      searchQuery,
      t,
      handleToggle,
      handleToggleFavorite,
      expandedPlatformId,
      onToggleExpanded
    ]
  )

  if (modelsList.length === 0) {
    return (
      <EmptyState
        bare
        icon={Globe}
        title={t('ai_home.empty_models_title')}
        description={t('ai_home.empty_models_description')}
        size="sm"
      />
    )
  }

  const expandedSite = expandedPlatformId ? aiSites[expandedPlatformId] : null
  const expandedDetails =
    expandedPlatformId && expandedSite && renderDetails ? renderDetails(expandedPlatformId) : null

  return (
    <div className="flex flex-col gap-4">
      {modelsList.length > 5 && (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <SearchField
            fullWidth
            value={searchQuery}
            onChange={setSearchQuery}
            onClear={() => setSearchQuery('')}
            aria-label={t('search_ai_placeholder')}
            className="text-ql-12 flex-1"
          >
            <SearchField.Group className="border-border/80 bg-surface focus-within:border-border-secondary h-10 w-full rounded-xl border shadow-none transition-colors">
              <SearchField.SearchIcon className="text-muted ms-3 size-4" />
              <SearchField.Input
                placeholder={t('search_ai_placeholder')}
                className="text-ql-13 min-w-0 px-2.5"
              />
              {searchQuery && (
                <SearchField.ClearButton
                  aria-label={t('clear_search')}
                  className="text-muted hover:text-foreground me-1"
                />
              )}
            </SearchField.Group>
          </SearchField>

          <div
            role="group"
            aria-label={t('ai_platforms_title')}
            className="border-border/80 bg-surface flex shrink-0 items-center gap-1 rounded-xl border p-1"
          >
            <button
              type="button"
              aria-pressed={filterMode === 'all'}
              aria-label={`${t('ai_home.all_platforms_title')} (${modelsList.length})`}
              onClick={() => setFilterMode('all')}
              className={`text-ql-11 cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                filterMode === 'all'
                  ? 'bg-surface-secondary text-foreground'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              {modelsList.length}
            </button>
            <button
              type="button"
              aria-pressed={filterMode === 'active'}
              aria-label={`${t('active_platforms')} (${enabledModelCount})`}
              onClick={() => setFilterMode('active')}
              className={`text-ql-11 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                filterMode === 'active'
                  ? 'bg-surface-secondary text-foreground'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              <span aria-hidden className="size-1.5 rounded-full bg-emerald-400" />
              {enabledModelCount}
            </button>
            {favoriteModels.length > 0 && (
              <button
                type="button"
                aria-pressed={filterMode === 'favorites'}
                aria-label={`${t('ai_home.favorites_title')} (${favoriteModels.length})`}
                onClick={() => setFilterMode('favorites')}
                className={`text-ql-11 inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                  filterMode === 'favorites'
                    ? 'bg-surface-secondary text-foreground'
                    : 'text-muted hover:text-foreground'
                }`}
              >
                <span aria-hidden className="text-amber-400">
                  ★
                </span>
                {favoriteModels.length}
              </button>
            )}
          </div>
        </div>
      )}

      {expandedPlatformId && expandedSite && expandedDetails && (
        <section
          aria-label={getAiPlatformLabel(expandedSite, expandedPlatformId, t)}
          className="border-border-secondary bg-surface animate-surface-in flex flex-col gap-3.5 rounded-2xl border p-4"
        >
          <div className="border-border/60 flex items-center justify-between gap-3 border-b pb-3">
            <div className="flex min-w-0 items-center gap-3">
              <SettingsRowIcon className="size-9 rounded-xl">
                {getAiPlatformIcon(
                  expandedSite,
                  expandedPlatformId,
                  <GridIcon className="h-5 w-5" />
                )}
              </SettingsRowIcon>
              <div className="min-w-0">
                <h3 className="text-ql-14 text-foreground truncate font-semibold">
                  {getAiPlatformLabel(expandedSite, expandedPlatformId, t)}
                </h3>
                {expandedSite.url && (
                  <p className="text-ql-11 text-muted truncate">{expandedSite.url}</p>
                )}
              </div>
            </div>
            {onToggleExpanded && (
              <IconButton
                type="button"
                size="compact"
                variant="ghost"
                aria-label={`${t('ai_platform_collapse')} — ${getAiPlatformLabel(expandedSite, expandedPlatformId, t)}`}
                onClick={() => onToggleExpanded(expandedPlatformId)}
                className="text-muted hover:bg-surface-secondary hover:text-foreground rounded-lg"
              >
                <X className="size-4" />
              </IconButton>
            )}
          </div>

          {expandedDetails}
        </section>
      )}

      {isSearchingOrFiltering ? (
        filteredModelsList.length === 0 ? (
          <p role="status" className="text-muted text-ql-12 py-6 text-center">
            {t('ai_catalog_no_results')}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {filteredModelsList.map((key) => renderCard(key))}
          </div>
        )
      ) : (
        <div className="flex flex-col gap-5">
          {favoriteIds.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <div className={SECTION_HEADER_CLASS}>
                <span className={SECTION_ICON_CLASS}>
                  <Star className="size-3.5 text-amber-500" />
                </span>
                <h3 className={SECTION_TITLE_CLASS}>{t('ai_home.favorites_title')}</h3>
                <span className={SECTION_COUNT_CLASS}>{favoriteIds.length}</span>
              </div>
              <div className="flex flex-col gap-2">{favoriteIds.map((key) => renderCard(key))}</div>
            </section>
          )}

          {activeIds.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <div className={SECTION_HEADER_CLASS}>
                <span className={SECTION_ICON_CLASS}>
                  <Sparkles className="size-3.5" />
                </span>
                <h3 className={SECTION_TITLE_CLASS}>{t('active_platforms')}</h3>
                <span className={SECTION_COUNT_CLASS}>{activeIds.length}</span>
              </div>
              <div className="flex flex-col gap-2">{activeIds.map((key) => renderCard(key))}</div>
            </section>
          )}

          {inactiveIds.length > 0 && (
            <section className="flex flex-col gap-3">
              {!showInactive ? (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowInactive(true)}
                    className="border-border/80 bg-surface hover:border-border-secondary hover:bg-surface-secondary gap-2 rounded-full px-4"
                  >
                    <ChevronDown className="size-3.5" />
                    <span className="text-ql-12">
                      {t('ai_home.show_all_platforms')} ({inactiveIds.length})
                    </span>
                  </Button>
                </div>
              ) : (
                <>
                  <div className={SECTION_HEADER_CLASS}>
                    <span className={SECTION_ICON_CLASS}>
                      <Globe className="size-3.5" />
                    </span>
                    <h3 className={SECTION_TITLE_CLASS}>{t('model_inactive')}</h3>
                    <span className={SECTION_COUNT_CLASS}>{inactiveIds.length}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {inactiveIds.map((key) => renderCard(key))}
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
})

export default AiModelList
