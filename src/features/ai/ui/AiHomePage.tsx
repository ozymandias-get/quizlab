import { Button } from '@shared/ui/components/primitives'

import { Accordion } from '@heroui/react'
import {
  ClockCounterClockwise,
  Globe,
  MagnifyingGlass,
  PushPin,
  Sparkle,
  Star
} from '@phosphor-icons/react'
import { memo, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAiHomeState } from '../hooks/useAiHomeState'
import { usePinnedAiProjects } from '../hooks/usePinnedAiProjects'
import { useRecentAiWork } from '../hooks/useRecentAiWork'
import AiHomeCardGrid, { EmptySitesState } from './home/AiHomeCards'
import AiHomeHero from './home/AiHomeHero'
import AiHomePinnedProjects from './home/AiHomePinnedProjects'
import AiHomeRecentWork from './home/AiHomeRecentWork'
import AiHomeSection from './home/AiHomeSection'

/** Stable icon refs — hoisted outside the component so that `memo` on
 *  `AiHomeSection` actually works (inline JSX creates a new element on
 *  every render of the parent, breaking shallow comparison). */
const MODELS_SECTION_ICON = <Sparkle className="h-4 w-4" />
const SITES_SECTION_ICON = <Globe className="h-4 w-4" />
const FAVORITES_SECTION_ICON = <Star className="h-4 w-4 text-amber-500" />
const RECENT_SECTION_ICON = <ClockCounterClockwise className="h-4 w-4" />
const PINNED_SECTION_ICON = <PushPin className="h-4 w-4" />

/** Every section starts collapsed so the home page opens as a compact list. */
const DEFAULT_EXPANDED_SECTIONS: string[] = []

interface AiHomePageProps {
  onOpenModel: (modelId: string) => void
  onOpenTab?: (tabId: string) => void
  onOpenRecent?: (modelId: string, url: string) => void
  onOpenPinned?: (modelId: string, url: string) => void
}

function AiHomePage({ onOpenModel, onOpenTab, onOpenRecent, onOpenPinned }: AiHomePageProps) {
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = useState('')
  const {
    activeModelIds,
    activeTabId,
    aiSites,
    enableModel,
    favoriteOrder,
    favoriteDrag,
    cardColumns,
    isCompact,
    modelDrag,
    modelOrder,
    pageRef,
    siteDrag,
    siteOrder,
    tabs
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

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase()
  const isSearching = normalizedQuery.length > 0

  const filteredResults = useMemo(() => {
    if (!isSearching) return null

    const matchesSite = (id: string) => {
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

    const models = modelOrder.filter(matchesSite)
    const apiChatLabel = t('api_chat_home_card_title').toLocaleLowerCase()
    const apiChatDesc = t('api_chat_home_card_desc').toLocaleLowerCase()
    const includeApiChat =
      apiChatLabel.includes(normalizedQuery) ||
      apiChatDesc.includes(normalizedQuery) ||
      'api-chat'.includes(normalizedQuery)
    const sites = siteOrder.filter(matchesSite)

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

    const total =
      models.length + (includeApiChat ? 1 : 0) + sites.length + recent.length + pinned.length

    return { models, includeApiChat, sites, recent, pinned, total }
  }, [aiSites, isSearching, modelOrder, normalizedQuery, pinnedProjects, recentWorks, siteOrder, t])

  return (
    <div
      ref={pageRef}
      className="custom-scrollbar absolute inset-0 overflow-y-auto overscroll-contain"
    >
      <div className="relative min-h-full px-4 py-5 sm:px-6 sm:py-6">
        <div className="@container relative z-10 mx-auto flex max-w-6xl flex-col gap-4">
          <AiHomeHero
            activeTabId={activeTabId}
            aiSites={aiSites}
            isCompact={isCompact}
            onOpenModel={onOpenModel}
            onOpenTab={onOpenTab}
            onSearchChange={setSearchQuery}
            searchQuery={searchQuery}
            tabs={tabs}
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
                    <MagnifyingGlass aria-hidden className="h-4 w-4" />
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
                  {(filteredResults.models.length > 0 || filteredResults.includeApiChat) && (
                    <section className="border-border/80 bg-surface rounded-2xl border p-4">
                      <h2 className="text-ql-12 text-muted mb-3 font-semibold">
                        {t('ai_home.models_title')}
                      </h2>
                      <AiHomeCardGrid
                        activeModelIds={activeModelIds}
                        aiSites={aiSites}
                        cardColumns={cardColumns}
                        dragState={modelDrag}
                        ids={filteredResults.models}
                        onOpenModel={handleOpenModel}
                        tone="model"
                        showApiChat={filteredResults.includeApiChat}
                      />
                    </section>
                  )}

                  {filteredResults.sites.length > 0 && (
                    <section className="border-border/80 bg-surface rounded-2xl border p-4">
                      <h2 className="text-ql-12 text-muted mb-3 font-semibold">
                        {t('ai_home.sites_title')}
                      </h2>
                      <AiHomeCardGrid
                        activeModelIds={activeModelIds}
                        aiSites={aiSites}
                        cardColumns={cardColumns}
                        dragState={siteDrag}
                        ids={filteredResults.sites}
                        onOpenModel={onOpenModel}
                        tone="site"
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
            <Accordion
              allowsMultipleExpanded
              hideSeparator
              className="flex flex-col gap-3.5"
              defaultExpandedKeys={DEFAULT_EXPANDED_SECTIONS}
            >
              <AiHomeSection
                id="favorites"
                title={t('ai_home.favorites_title')}
                detail={t('ai_home.favorites_detail')}
                icon={FAVORITES_SECTION_ICON}
                accentClassName="border-amber-500/25 bg-amber-500/10 text-amber-500"
                count={favoriteOrder.length}
              >
                {favoriteOrder.length > 0 ? (
                  <AiHomeCardGrid
                    activeModelIds={activeModelIds}
                    aiSites={aiSites}
                    cardColumns={cardColumns}
                    dragState={favoriteDrag}
                    ids={favoriteOrder}
                    onOpenModel={onOpenModel}
                    tone="model"
                    showApiChat={false}
                  />
                ) : (
                  <p className="text-ql-12 text-muted py-2">{t('ai_home.favorites_empty')}</p>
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
                id="models"
                title={t('ai_home.models_title')}
                detail={t('ai_home.models_detail')}
                icon={MODELS_SECTION_ICON}
                count={modelOrder.length}
              >
                <AiHomeCardGrid
                  activeModelIds={activeModelIds}
                  aiSites={aiSites}
                  cardColumns={cardColumns}
                  dragState={modelDrag}
                  ids={modelOrder}
                  onOpenModel={handleOpenModel}
                  tone="model"
                />
              </AiHomeSection>

              <AiHomeSection
                id="sites"
                title={t('ai_home.sites_title')}
                detail={t('ai_home.sites_detail')}
                icon={SITES_SECTION_ICON}
                count={siteOrder.length}
              >
                {siteOrder.length > 0 ? (
                  <AiHomeCardGrid
                    activeModelIds={activeModelIds}
                    aiSites={aiSites}
                    cardColumns={cardColumns}
                    dragState={siteDrag}
                    ids={siteOrder}
                    onOpenModel={onOpenModel}
                    tone="site"
                  />
                ) : (
                  <EmptySitesState />
                )}
              </AiHomeSection>
            </Accordion>
          )}
        </div>
      </div>
    </div>
  )
}

export default memo(AiHomePage)
