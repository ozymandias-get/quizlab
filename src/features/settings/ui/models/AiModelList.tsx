import type { AiPlatform } from '@shared-core/types'

import { EmptyState } from '@shared/ui/components/primitives'

import { Accordion, SearchField } from '@heroui/react'
import { Globe } from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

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
  /** Unified screen: the platform whose details are open, if any. */
  expandedPlatformId?: string | null
  /** Platforms whose panels are still playing their close animations. */
  exitingPlatformIds?: string[]
  onToggleExpanded?: (key: string) => void
  onCloseAnimationEnd?: (key: string) => void
  /** Rendered only for the open (or still-closing) platform. */
  renderDetails?: (key: string) => ReactNode
}

interface LatestHandlers {
  aiSites: Record<string, AiPlatform>
  toggleModel: (key: string) => void
  toggleFavoriteModel?: (key: string) => void
  t: (key: string) => string
}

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

  // The row list must receive stable action identities for memo to work. The
  // latest props are mirrored into a ref so the callbacks can stay constant
  // without going stale.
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

  const expandedKeys = useMemo(
    () => new Set(expandedPlatformId ? [expandedPlatformId] : []),
    [expandedPlatformId]
  )
  const enabledSet = useMemo(() => new Set(enabledModels), [enabledModels])
  const favoriteSet = useMemo(() => new Set(favoriteModels), [favoriteModels])
  const modelIdSet = useMemo(() => new Set(modelsList), [modelsList])
  const exitingSet = useMemo(() => new Set(exitingPlatformIds), [exitingPlatformIds])
  // A stale id from an older catalogue must not count as an enabled platform:
  // otherwise the last real platform could be switched off.
  const enabledModelCount = useMemo(
    () => enabledModels.filter((id) => modelIdSet.has(id)).length,
    [enabledModels, modelIdSet]
  )

  const filteredModelsList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return modelsList
    return modelsList.filter((key) => {
      const site = aiSites[key]
      if (!site) return key.toLowerCase().includes(q)
      const name = (site.name || '').toLowerCase()
      const displayName = (site.displayName || '').toLowerCase()
      const url = (site.url || '').toLowerCase()
      return (
        key.toLowerCase().includes(q) ||
        name.includes(q) ||
        displayName.includes(q) ||
        url.includes(q)
      )
    })
  }, [modelsList, aiSites, searchQuery])

  const handleToggle = useCallback((key: string) => {
    latest.current.toggleModel(key)
  }, [])

  const handleToggleFavorite = useCallback((key: string) => {
    latest.current.toggleFavoriteModel?.(key)
  }, [])

  // A filtered-out row unmounts before its close animation can report
  // completion. The same happens when a custom platform leaves the catalogue.
  // Release those temporary ids from the list itself so a later search cannot
  // remount stale details.
  useEffect(() => {
    if (!onCloseAnimationEnd || exitingSet.size === 0) return
    const visibleIds = new Set(filteredModelsList)
    for (const id of exitingSet) {
      if (!aiSites[id] || !visibleIds.has(id)) {
        onCloseAnimationEnd(id)
      }
    }
  }, [aiSites, exitingSet, filteredModelsList, onCloseAnimationEnd])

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

  return (
    <div className="flex flex-col gap-2">
      {modelsList.length > 5 && (
        <SearchField
          fullWidth
          value={searchQuery}
          onChange={setSearchQuery}
          onClear={() => setSearchQuery('')}
          aria-label={t('search_ai_placeholder')}
          className="text-ql-12 mb-1"
        >
          <SearchField.Group className="border-field-border bg-field focus-within:border-focus/60 h-8.5 w-full rounded-lg transition-colors">
            <SearchField.SearchIcon className="text-muted ms-2.5 size-3.5" />
            <SearchField.Input
              placeholder={t('search_ai_placeholder')}
              className="text-ql-12 min-w-0 px-2"
            />
            {searchQuery && (
              <SearchField.ClearButton
                aria-label={t('clear_search')}
                className="text-muted hover:text-foreground me-1"
              />
            )}
          </SearchField.Group>
        </SearchField>
      )}
      {filteredModelsList.length === 0 && (
        <p role="status" className="text-muted text-ql-12 py-4 text-center">
          {t('ai_catalog_no_results')}
        </p>
      )}
      <Accordion
        hideSeparator
        allowsMultipleExpanded={false}
        className="flex flex-col gap-2"
        expandedKeys={expandedKeys}
        onExpandedChange={(keys) => {
          if (!onToggleExpanded) return
          const next = [...keys][0]
          if (next === expandedPlatformId) return
          if (next != null) onToggleExpanded(String(next))
          else if (expandedPlatformId) onToggleExpanded(expandedPlatformId)
        }}
      >
        {filteredModelsList.map((key) => {
          const isEnabled = enabledSet.has(key)
          const isLastModel = isEnabled && enabledModelCount <= minEnabledModels
          const isExpanded = expandedPlatformId === key
          const isExiting = exitingSet.has(key)
          const shouldShowDetails = isExpanded || isExiting
          return (
            <AiModelRow
              key={key}
              modelKey={key}
              site={aiSites[key]}
              isEnabled={isEnabled}
              isLastModel={isLastModel}
              isFavorite={favoriteSet.has(key)}
              canFavorite={!!toggleFavoriteModel}
              searchQuery={searchQuery}
              t={t}
              onToggle={handleToggle}
              onToggleFavorite={handleToggleFavorite}
              isExpanded={isExpanded}
              onToggleExpanded={onToggleExpanded}
              details={shouldShowDetails && renderDetails ? renderDetails(key) : null}
              onCloseAnimationEnd={isExiting ? onCloseAnimationEnd : undefined}
            />
          )
        })}
      </Accordion>
    </div>
  )
})

export default AiModelList
