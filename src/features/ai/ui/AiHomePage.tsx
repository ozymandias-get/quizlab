import { STORAGE_KEYS } from '@shared/constants/storageKeys'
import { Button } from '@shared/ui/components/primitives'

import { Accordion } from '@heroui/react'
import { ChevronDown, ChevronUp, History, Pin, Search, Sparkles, Star } from 'lucide-react'
import { type ComponentProps, type Key, memo, useCallback, useMemo, useRef, useState } from 'react'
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

/** Projects and history stay collapsed by default until the user expands them. */
const VALID_ACCORDION_SECTIONS = new Set(['pinned', 'recent'])

function readExpandedSections(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.AI_HOME_EXPANDED_SECTIONS)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is string => typeof item === 'string' && VALID_ACCORDION_SECTIONS.has(item)
    )
  } catch {
    return []
  }
}

function writeExpandedSections(keys: string[]) {
  try {
    window.localStorage.setItem(STORAGE_KEYS.AI_HOME_EXPANDED_SECTIONS, JSON.stringify(keys))
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

/** Section spacing and header recipe shared by every home grid section. */
const HOME_SECTION_CLASS = 'flex flex-col gap-3'
const HOME_SECTION_HEADER_CLASS = 'flex items-center gap-2 px-0.5'
const HOME_SECTION_TITLE_CLASS = 'text-ql-13 text-foreground font-semibold'
const HOME_SECTION_ICON_CLASS =
  'border-border bg-surface text-muted flex size-6 items-center justify-center rounded-md border'
const HOME_SECTION_COUNT_CLASS =
  'text-ql-11 border-border/80 bg-surface text-muted rounded-full border px-2 py-0.25 font-medium tabular-nums'
/** Search results reuse the layout but keep the quieter list heading. */
const SEARCH_SECTION_TITLE_CLASS = 'text-ql-12 text-muted px-0.5 font-semibold'

interface AiHomePageProps {
  onOpenModel: (modelId: string) => void
  onOpenRecent?: (modelId: string, url: string) => void
  onOpenPinned?: (modelId: string, url: string) => void
  onOpenSettings?: (tab?: string) => void
}

type AiHomeCardGridProps = ComponentProps<typeof AiHomeCardGrid>
/** Grid props every section shares; only the drag owner and ids differ. */
type SharedCardGridProps = Omit<AiHomeCardGridProps, 'dragState' | 'ids'>

/** Card section with the standard icon/title/count header (other & all platforms). */
function PlatformGridSection({
  title,
  count,
  ids,
  dragState,
  gridProps
}: {
  title: string
  count: number
  ids: string[]
  dragState: AiHomeCardGridProps['dragState']
  gridProps: SharedCardGridProps
}) {
  return (
    <section className={HOME_SECTION_CLASS}>
      <div className={HOME_SECTION_HEADER_CLASS}>
        <span className={HOME_SECTION_ICON_CLASS}>{OTHER_SECTION_ICON}</span>
        <h2 className={HOME_SECTION_TITLE_CLASS}>{title}</h2>
        <span className={HOME_SECTION_COUNT_CLASS}>{count}</span>
      </div>
      <AiHomeCardGrid {...gridProps} dragState={dragState} ids={ids} />
    </section>
  )
}

function AiHomePage({ onOpenModel, onOpenRecent, onOpenPinned, onOpenSettings }: AiHomePageProps) {
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = useState('')
  const [shouldShowAllPlatforms, setShouldShowAllPlatforms] = useState(false)
  const [expandedSections, setExpandedSections] = useState<string[]>(readExpandedSections)
  const handleExpandedSectionsChange = useCallback((keys: Set<Key>) => {
    const next = [...keys].map(String).filter((key) => VALID_ACCORDION_SECTIONS.has(key))
    setExpandedSections(next)
    writeExpandedSections(next)
  }, [])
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
  const sharedGridProps: SharedCardGridProps = {
    activeModelIds,
    aiSites,
    cardColumns,
    favoriteModelIds,
    onOpenModel: handleOpenModel,
    onToggleFavorite: handleToggleFavorite
  }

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
                    <section className={HOME_SECTION_CLASS}>
                      <h2 className={SEARCH_SECTION_TITLE_CLASS}>{t('ai_home.models_title')}</h2>
                      <AiHomeCardGrid
                        {...sharedGridProps}
                        dragState={modelDrag}
                        ids={filteredResults.models}
                      />
                    </section>
                  )}

                  {filteredResults.recent.length > 0 && (
                    <section className={HOME_SECTION_CLASS}>
                      <h2 className={SEARCH_SECTION_TITLE_CLASS}>{t('ai_home.recent_title')}</h2>
                      <AiHomeRecentWork
                        aiSites={aiSites}
                        entries={filteredResults.recent}
                        onOpen={handleOpenRecent}
                        onRemove={removeRecentWork}
                      />
                    </section>
                  )}

                  {filteredResults.pinned.length > 0 && (
                    <section className={HOME_SECTION_CLASS}>
                      <h2 className={SEARCH_SECTION_TITLE_CLASS}>{t('ai_home.pinned_title')}</h2>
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
              <section className={HOME_SECTION_CLASS}>
                <div className={HOME_SECTION_HEADER_CLASS}>
                  <span className="flex size-6 items-center justify-center rounded-md border border-amber-500/25 bg-amber-500/10 text-amber-500">
                    {FAVORITES_SECTION_ICON}
                  </span>
                  <h2 className={HOME_SECTION_TITLE_CLASS}>{t('ai_home.favorites_title')}</h2>
                  {favoriteOrder.length > 0 && (
                    <span className={HOME_SECTION_COUNT_CLASS}>{favoriteOrder.length}</span>
                  )}
                </div>
                {favoriteOrder.length > 0 ? (
                  <AiHomeCardGrid
                    {...sharedGridProps}
                    dragState={favoriteDrag}
                    ids={favoriteOrder}
                  />
                ) : (
                  <p className="border-border/70 bg-surface/50 text-ql-12 text-muted rounded-xl border border-dashed px-4 py-3.5">
                    {t('ai_home.favorites_empty')}
                  </p>
                )}
              </section>

              <Accordion
                allowsMultipleExpanded
                hideSeparator
                className="flex flex-col gap-3"
                expandedKeys={expandedSections}
                onExpandedChange={handleExpandedSectionsChange}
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

              {otherEnabledIds.length > 0 && (
                <PlatformGridSection
                  title={t('ai_home.other_platforms_title')}
                  count={otherEnabledIds.length}
                  ids={otherEnabledIds}
                  dragState={modelDrag}
                  gridProps={sharedGridProps}
                />
              )}

              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={shouldShowAllPlatforms}
                  onClick={() =>
                    setShouldShowAllPlatforms((isShowingAllPlatforms) => !isShowingAllPlatforms)
                  }
                  className="border-border/80 bg-surface text-muted hover:border-border-secondary hover:bg-surface-secondary hover:text-foreground rounded-full px-4"
                >
                  {shouldShowAllPlatforms ? (
                    <ChevronUp aria-hidden className="size-3.5" />
                  ) : (
                    <ChevronDown aria-hidden className="size-3.5" />
                  )}
                  <span>
                    {shouldShowAllPlatforms
                      ? t('ai_home.hide_all_platforms')
                      : t('ai_home.show_all_platforms')}
                  </span>
                </Button>
              </div>

              {shouldShowAllPlatforms && disabledOtherIds.length > 0 && (
                <PlatformGridSection
                  title={t('ai_home.all_platforms_title')}
                  count={disabledOtherIds.length}
                  ids={disabledOtherIds}
                  dragState={modelDrag}
                  gridProps={sharedGridProps}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default memo(AiHomePage)
