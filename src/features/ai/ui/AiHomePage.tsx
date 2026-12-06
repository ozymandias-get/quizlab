import { Button } from '@shared/ui/components/primitives'

import { Accordion } from '@heroui/react'
import { History, Pin, Search, Sparkles, Star } from 'lucide-react'
import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAiHomeState } from '../hooks/useAiHomeState'
import { usePinnedAiProjects } from '../hooks/usePinnedAiProjects'
import { useRecentAiWork } from '../hooks/useRecentAiWork'
import AiHomeCardGrid from './home/AiHomeCards'
import AiHomeChromeStatus from './home/AiHomeChromeStatus'
import AiHomeHero from './home/AiHomeHero'
import AiHomePinnedProjects from './home/AiHomePinnedProjects'
import AiHomeRecentWork from './home/AiHomeRecentWork'
import AiHomeSection from './home/AiHomeSection'

/** Stable icon refs — hoisted outside the component so that `memo` on
 *  `AiHomeSection` actually works (inline JSX creates a new element on
 *  every render of the parent, breaking shallow comparison). */
const FAVORITES_SECTION_ICON = <Star className="h-4 w-4 text-amber-500" />
const OTHER_SECTION_ICON = <Sparkles className="h-4 w-4" />
const RECENT_SECTION_ICON = <History className="h-4 w-4" />
const PINNED_SECTION_ICON = <Pin className="h-4 w-4" />

/** Projects and history stay collapsed; platform access is always visible. */
const DEFAULT_EXPANDED_SECTIONS: string[] = []

interface AiHomePageProps {
  onOpenModel: (modelId: string) => void
  onOpenRecent?: (modelId: string, url: string) => void
  onOpenPinned?: (modelId: string, url: string) => void
  onOpenSettings?: (tab?: string) => void
}

function AiHomePage({ onOpenModel, onOpenRecent, onOpenPinned, onOpenSettings }: AiHomePageProps) {
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = useState('')
  const [showAllPlatforms, setShowAllPlatforms] = useState(false)
  const {
    activeModelIds,
    aiSites,
    enableModel,
    enabledModelOrder,
    favoriteModelIds,
    favoriteOrder,
    favoriteDrag,
    cardColumns,
    modelDrag,
    modelOrder,
    pageRef,
    toggleFavoriteModel
  } = useAiHomeState()
  const { recentWorks, removeRecentWork } = useRecentAiWork()
  const { pinnedProjects, removePinnedProject } = usePinnedAiProjects()
  const handleOpenRecent = onOpenRecent ?? onOpenModel
  const handleOpenPinned = onOpenPinned ?? onOpenModel
  const handleOpenModel = useCallback(
    (id: string) => {
      enableModel(id)
      onOpenModel(id)
    },
    [enableModel, onOpenModel]
  )

  const favoriteFocusTokenRef = useRef(0)
  const handleToggleFavorite = useCallback(
    (id: string, previousControl?: HTMLElement) => {
      toggleFavoriteModel?.(id)
      if (!previousControl) return

      const token = ++favoriteFocusTokenRef.current
      requestAnimationFrame(() => {
        // A newer toggle or a closed AI Home supersedes this request.
        if (token !== favoriteFocusTokenRef.current) return
        const page = pageRef.current
        if (!page || !page.isConnected) return

        // Never steal focus from a control the user moved to after the click.
        const active = document.activeElement
        if (active && active !== document.body && active !== previousControl) return

        const nextControl = [...page.querySelectorAll<HTMLElement>('[data-favorite-toggle]')].find(
          (element) => element.dataset.favoriteToggle === id
        )
        // The card did not move (for example a search result), or it is gone.
        if (!nextControl || nextControl === previousControl) return
        nextControl.focus()
      })
    },
    [pageRef, toggleFavoriteModel]
  )
  const favoriteToggleHandler = handleToggleFavorite

  // Favorites keep their own preference order; the remaining enabled platforms
  // follow the catalogue order. A platform that is already a favorite is never
  // rendered a second time.
  const otherEnabledIds = useMemo(
    () => enabledModelOrder.filter((id) => !favoriteModelIds.has(id)),
    [enabledModelOrder, favoriteModelIds]
  )
  const disabledOtherIds = useMemo(
    () => modelOrder.filter((id) => !enabledModelOrder.includes(id) && Boolean(aiSites[id])),
    [aiSites, enabledModelOrder, modelOrder]
  )

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase()
  const isSearching = normalizedQuery.length > 0

  const filteredResults = useMemo(() => {
    if (!isSearching) return null

    const matchesModel = (id: string) => {
      const site = aiSites[id]
      if (!site) return false
      const displayName = (site.displayName || site.name || id).toLocaleLowerCase()
      const url = (site.url || '').toLocaleLowerCase()
      return (
        displayName.includes(normalizedQuery) ||
        id.toLocaleLowerCase().includes(normalizedQuery) ||
        url.includes(normalizedQuery)
      )
    }

    const models = modelOrder.filter(matchesModel)

    const recent = recentWorks.filter((entry) => {
      const site = aiSites[entry.modelId]
      const modelName = (site?.displayName || site?.name || entry.modelId).toLocaleLowerCase()
      const docName = (entry.documentName || '').toLocaleLowerCase()
      return modelName.includes(normalizedQuery) || docName.includes(normalizedQuery)
    })

    const pinned = pinnedProjects.filter((project) => {
      const site = aiSites[project.modelId]
      const modelName = (site?.displayName || site?.name || project.modelId).toLocaleLowerCase()
      return (
        project.name.toLocaleLowerCase().includes(normalizedQuery) ||
        modelName.includes(normalizedQuery)
      )
    })

    const total = models.length + recent.length + pinned.length

    return { models, recent, pinned, total }
  }, [aiSites, isSearching, modelOrder, normalizedQuery, pinnedProjects, recentWorks])

  return (
    <div
      ref={pageRef}
      className="custom-scrollbar absolute inset-0 overflow-y-auto overscroll-contain"
    >
      <div className="relative min-h-full px-4 py-5 sm:px-6 sm:py-6">
        <div className="@container relative z-10 mx-auto flex max-w-6xl flex-col gap-5">
          <AiHomeHero
            chromeStatus={
              onOpenSettings ? <AiHomeChromeStatus onOpenSettings={onOpenSettings} /> : undefined
            }
            onSearchChange={setSearchQuery}
            searchQuery={searchQuery}
          />

          {filteredResults ? (
            <div className="flex flex-col gap-4">
              <div className="text-muted flex items-center justify-between px-1">
                <span className="text-ql-11 font-medium tabular-nums">
                  {t('ai_home.search_results_count', { count: filteredResults.total })}
                </span>
              </div>

              {filteredResults.total === 0 ? (
                <div className="border-border/80 bg-surface flex flex-col items-center justify-center gap-3 rounded-2xl border px-6 py-12 text-center">
                  <div className="border-border bg-default text-muted flex size-10 items-center justify-center rounded-xl border">
                    <Search aria-hidden className="h-4 w-4" />
                  </div>
                  <p className="text-ql-13 text-muted">
                    {t('ai_home.search_empty', { query: searchQuery.trim() })}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setSearchQuery('')}
                  >
                    {t('ai_home.search_clear')}
                  </Button>
                </div>
              ) : (
                <>
                  {filteredResults.models.length > 0 && (
                    <section className="border-border/80 bg-surface rounded-2xl border p-4">
                      <h2 className="text-ql-12 text-muted mb-3 font-semibold">
                        {t('ai_home.models_title')}
                      </h2>
                      <AiHomeCardGrid
                        activeModelIds={activeModelIds}
                        aiSites={aiSites}
                        cardColumns={cardColumns}
                        dragState={modelDrag}
                        favoriteModelIds={favoriteModelIds}
                        ids={filteredResults.models}
                        onOpenModel={handleOpenModel}
                        onToggleFavorite={favoriteToggleHandler}
                      />
                    </section>
                  )}

                  {filteredResults.recent.length > 0 && (
                    <section className="border-border/80 bg-surface rounded-2xl border p-4">
                      <h2 className="text-ql-12 text-muted mb-3 font-semibold">
                        {t('ai_home.recent_title')}
                      </h2>
                      <AiHomeRecentWork
                        aiSites={aiSites}
                        entries={filteredResults.recent}
                        onOpen={handleOpenRecent}
                        onRemove={removeRecentWork}
                      />
                    </section>
                  )}

                  {filteredResults.pinned.length > 0 && (
                    <section className="border-border/80 bg-surface rounded-2xl border p-4">
                      <h2 className="text-ql-12 text-muted mb-3 font-semibold">
                        {t('ai_home.pinned_title')}
                      </h2>
                      <AiHomePinnedProjects
                        aiSites={aiSites}
                        projects={filteredResults.pinned}
                        onOpen={handleOpenPinned}
                        onRemove={removePinnedProject}
                      />
                    </section>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <section className="border-border/80 bg-surface rounded-2xl border p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-500">
                    {FAVORITES_SECTION_ICON}
                  </span>
                  <h2 className="text-ql-13 text-foreground font-semibold">
                    {t('ai_home.favorites_title')}
                  </h2>
                  {favoriteOrder.length > 0 && (
                    <span className="text-ql-11 border-border/80 bg-default text-muted rounded-full border px-2 py-0.25 font-medium tabular-nums">
                      {favoriteOrder.length}
                    </span>
                  )}
                </div>
                {favoriteOrder.length > 0 ? (
                  <AiHomeCardGrid
                    activeModelIds={activeModelIds}
                    aiSites={aiSites}
                    cardColumns={cardColumns}
                    dragState={favoriteDrag}
                    favoriteModelIds={favoriteModelIds}
                    ids={favoriteOrder}
                    onOpenModel={handleOpenModel}
                    onToggleFavorite={favoriteToggleHandler}
                  />
                ) : (
                  <p className="text-ql-12 text-muted py-2">{t('ai_home.favorites_empty')}</p>
                )}
              </section>

              {otherEnabledIds.length > 0 && (
                <section className="border-border/80 bg-surface rounded-2xl border p-4">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="border-border bg-default text-muted flex size-7 items-center justify-center rounded-lg border">
                      {OTHER_SECTION_ICON}
                    </span>
                    <h2 className="text-ql-13 text-foreground font-semibold">
                      {t('ai_home.other_platforms_title')}
                    </h2>
                    <span className="text-ql-11 border-border/80 bg-default text-muted rounded-full border px-2 py-0.25 font-medium tabular-nums">
                      {otherEnabledIds.length}
                    </span>
                  </div>
                  <AiHomeCardGrid
                    activeModelIds={activeModelIds}
                    aiSites={aiSites}
                    cardColumns={cardColumns}
                    dragState={modelDrag}
                    favoriteModelIds={favoriteModelIds}
                    ids={otherEnabledIds}
                    onOpenModel={handleOpenModel}
                    onToggleFavorite={favoriteToggleHandler}
                  />
                </section>
              )}

              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-expanded={showAllPlatforms}
                  onClick={() => setShowAllPlatforms((current) => !current)}
                >
                  {showAllPlatforms
                    ? t('ai_home.hide_all_platforms')
                    : t('ai_home.show_all_platforms')}
                </Button>
              </div>

              {showAllPlatforms && disabledOtherIds.length > 0 && (
                <section className="border-border/80 bg-surface rounded-2xl border p-4">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="border-border bg-default text-muted flex size-7 items-center justify-center rounded-lg border">
                      {OTHER_SECTION_ICON}
                    </span>
                    <h2 className="text-ql-13 text-foreground font-semibold">
                      {t('ai_home.all_platforms_title')}
                    </h2>
                    <span className="text-ql-11 border-border/80 bg-default text-muted rounded-full border px-2 py-0.25 font-medium tabular-nums">
                      {disabledOtherIds.length}
                    </span>
                  </div>
                  <AiHomeCardGrid
                    activeModelIds={activeModelIds}
                    aiSites={aiSites}
                    cardColumns={cardColumns}
                    dragState={modelDrag}
                    favoriteModelIds={favoriteModelIds}
                    ids={disabledOtherIds}
                    onOpenModel={handleOpenModel}
                    onToggleFavorite={favoriteToggleHandler}
                  />
                </section>
              )}

              <Accordion
                allowsMultipleExpanded
                hideSeparator
                className="flex flex-col gap-3.5"
                defaultExpandedKeys={DEFAULT_EXPANDED_SECTIONS}
              >
                <AiHomeSection
                  id="pinned"
                  title={t('ai_home.pinned_title')}
                  detail={t('ai_home.pinned_detail')}
                  icon={PINNED_SECTION_ICON}
                  count={pinnedProjects.length}
                >
                  {pinnedProjects.length > 0 ? (
                    <AiHomePinnedProjects
                      aiSites={aiSites}
                      projects={pinnedProjects}
                      onOpen={handleOpenPinned}
                      onRemove={removePinnedProject}
                    />
                  ) : (
                    <p className="text-ql-12 text-muted py-2">{t('ai_home.pinned_empty')}</p>
                  )}
                </AiHomeSection>

                <AiHomeSection
                  id="recent"
                  title={t('ai_home.recent_title')}
                  detail={t('ai_home.recent_detail')}
                  icon={RECENT_SECTION_ICON}
                  count={recentWorks.length}
                >
                  {recentWorks.length > 0 ? (
                    <AiHomeRecentWork
                      aiSites={aiSites}
                      entries={recentWorks}
                      onOpen={handleOpenRecent}
                      onRemove={removeRecentWork}
                    />
                  ) : (
                    <p className="text-ql-12 text-muted py-2">{t('ai_home.recent_empty')}</p>
                  )}
                </AiHomeSection>
              </Accordion>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default memo(AiHomePage)
