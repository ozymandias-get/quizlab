import type { AiPlatform } from '@shared-core/types'

import { ensureErrorMessage } from '@shared/lib/errorUtils'
import { Logger } from '@shared/lib/logger'
import { useToastActions } from '@shared/stores/toastStore'
import { EmptyState } from '@shared/ui/components/primitives'

import { SearchField } from '@heroui/react'
import { Globe } from 'lucide-react'
import {
  memo,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState
} from 'react'

import AiModelRow from './AiModelRow'

interface AiModelListProps {
  modelsList: string[]
  enabledModels: string[]
  favoriteModels?: string[]
  toggleFavoriteModel?: (key: string) => void
  aiSites: Record<string, AiPlatform>
  toggleModel: (key: string) => void
  handleDeleteAi: (e: MouseEvent, id: string, name: string) => Promise<void>
  handleClearModelData?: (
    e: MouseEvent,
    id: string,
    name: string,
    onConfirmed?: () => void
  ) => Promise<void>
  isDeleting: boolean
  isClearingModelData?: boolean
  minEnabledModels: number
  defaultAiModel?: string
  setDefaultAiModel?: (model: string) => void
  t: (key: string) => string
  /** Unified screen: the platform whose details are open, if any. */
  expandedPlatformId?: string | null
  onToggleExpanded?: (key: string) => void
  /** Rendered only for the expanded platform. */
  renderDetails?: (key: string) => ReactNode
  /** Unified rows keep destructive actions in the General section. */
  showRowDelete?: boolean
  /** Unified rows keep the default selection in the General section. */
  showRowDefault?: boolean
}

interface LatestHandlers {
  aiSites: Record<string, AiPlatform>
  toggleModel: (key: string) => void
  toggleFavoriteModel?: (key: string) => void
  setDefaultAiModel?: (model: string) => void
  handleDeleteAi: (e: MouseEvent, id: string, name: string) => Promise<void>
  handleClearModelData?: (
    e: MouseEvent,
    id: string,
    name: string,
    onConfirmed?: () => void
  ) => Promise<void>
  t: (key: string) => string
}

const AiModelList = memo(function AiModelList({
  modelsList,
  enabledModels,
  favoriteModels = [],
  toggleFavoriteModel,
  aiSites,
  toggleModel,
  handleDeleteAi,
  handleClearModelData,
  isDeleting,
  isClearingModelData,
  minEnabledModels,
  defaultAiModel,
  setDefaultAiModel,
  t,
  expandedPlatformId,
  onToggleExpanded,
  renderDetails,
  showRowDelete,
  showRowDefault
}: AiModelListProps) {
  const { showError } = useToastActions()
  const [localDeletingId, setLocalDeletingId] = useState<string | null>(null)
  const [localClearingId, setLocalClearingId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  // The row list must receive stable action identities for memo to work. The
  // latest props are mirrored into a ref so the callbacks can stay constant
  // without going stale.
  const latest = useRef<LatestHandlers>({
    aiSites,
    toggleModel,
    toggleFavoriteModel,
    setDefaultAiModel,
    handleDeleteAi,
    handleClearModelData,
    t
  })
  latest.current = {
    aiSites,
    toggleModel,
    toggleFavoriteModel,
    setDefaultAiModel,
    handleDeleteAi,
    handleClearModelData,
    t
  }

  const enabledSet = useMemo(() => new Set(enabledModels), [enabledModels])
  const favoriteSet = useMemo(() => new Set(favoriteModels), [favoriteModels])
  const modelIdSet = useMemo(() => new Set(modelsList), [modelsList])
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

  const handleSetDefault = useCallback((key: string) => {
    latest.current.setDefaultAiModel?.(key)
  }, [])

  const handleDelete = useCallback(
    async (event: MouseEvent, key: string) => {
      const site = latest.current.aiSites[key]
      if (!site) return
      setLocalDeletingId(site.id)
      try {
        await latest.current.handleDeleteAi(event, site.id, site.name)
      } catch (err) {
        Logger.error('[AiModelList] Delete failed:', err)
        showError(ensureErrorMessage(err, latest.current.t('toast_ai_config_delete_failed')))
      } finally {
        setLocalDeletingId(null)
      }
    },
    [showError]
  )

  const handleClear = useCallback(
    async (event: MouseEvent, key: string) => {
      const { aiSites: sites, handleClearModelData: clearModelData } = latest.current
      if (!clearModelData) return
      const site = sites[key]
      if (!site) return
      // The row must stay enabled while the confirmation is open: disabling it
      // first moves focus to <body>, so the shared dialog cannot restore focus
      // to the trigger when the user cancels.
      try {
        await clearModelData(event, site.id, site.name, () => setLocalClearingId(site.id))
      } catch (err) {
        Logger.error('[AiModelList] Clear model data failed:', err)
        showError(ensureErrorMessage(err, latest.current.t('error_invalid_input')))
      } finally {
        setLocalClearingId(null)
      }
    },
    [showError]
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
      {filteredModelsList.map((key, index) => {
        const isEnabled = enabledSet.has(key)
        const isLastModel = isEnabled && enabledModelCount <= minEnabledModels
        const isExpanded = expandedPlatformId === key
        return (
          <AiModelRow
            key={key}
            modelKey={key}
            site={aiSites[key]}
            isEnabled={isEnabled}
            isLastModel={isLastModel}
            isFavorite={favoriteSet.has(key)}
            isDefault={defaultAiModel === key}
            canFavorite={!!toggleFavoriteModel}
            canClear={!!handleClearModelData}
            canDelete={showRowDelete === false ? false : undefined}
            canSetDefault={
              showRowDefault !== false && !!setDefaultAiModel && defaultAiModel !== undefined
            }
            isDeleting={isDeleting}
            isClearingModelData={!!isClearingModelData}
            isCurrentlyDeleting={localDeletingId === aiSites[key].id}
            isCurrentlyClearing={localClearingId === aiSites[key].id}
            searchQuery={searchQuery}
            animationDelay={Math.min(index, 6) * 0.03}
            t={t}
            onToggle={handleToggle}
            onToggleFavorite={handleToggleFavorite}
            onSetDefault={handleSetDefault}
            onDelete={handleDelete}
            onClear={handleClear}
            isExpanded={isExpanded}
            onToggleExpanded={onToggleExpanded}
            details={isExpanded && renderDetails ? renderDetails(key) : null}
          />
        )
      })}
    </div>
  )
})

export default AiModelList
