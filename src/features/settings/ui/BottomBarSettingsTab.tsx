import { isAiDockVisible } from '@shared-core/constants/aiChatCatalog'

import {
  hasEnabledSiteSession,
  useSiteSessionListQuery
} from '@platform/electron/api/useSiteSessionApi'

import { useAppearance } from '@app/providers'
import { useAiModelActions, useAiModelsCatalog } from '@app/providers/ai-context'
import { APP_CONSTANTS } from '@shared/constants/appConstants'
import { useGridDragReorder } from '@shared/hooks/useGridDragReorder'
import { cn } from '@shared/lib/uiUtils'
import {
  IconButton,
  SettingsSection,
  SettingsTabIcon,
  SettingsTabIntro
} from '@shared/ui/components/primitives'
import Slider from '@ui/components/Slider'

import { ArrowDown, ArrowUp, SlidersHorizontal, SquaresFour } from '@phosphor-icons/react'
import { memo, type ReactNode, useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'

import BottomBarModelRow from './BottomBarModelRow'
import SettingsToggleSwitch from './shared/SettingsToggleSwitch'

interface ToolItem {
  id: string
  nameKey: string
}

/**
 * Same top-to-bottom order as `FloatingDockInner` renders the dock. Keeping the
 * settings list in visual order is what lets a schedule read "turn this off and
 * that slot empties" without mentally mapping two different orders.
 */
const TOOL_LIST: ToolItem[] = [
  { id: APP_CONSTANTS.TOUR_TARGETS.TOOL_SETTINGS, nameKey: 'tool_settings' },
  { id: APP_CONSTANTS.TOUR_TARGETS.TOOL_SWAP, nameKey: 'tool_swap' },
  { id: APP_CONSTANTS.TOUR_TARGETS.TOOL_PDF_FOCUS, nameKey: 'tool_pdf_focus' },
  { id: APP_CONSTANTS.TOUR_TARGETS.TOOL_AI_FOCUS, nameKey: 'tool_ai_focus' },
  { id: 'tool-gemini-web', nameKey: 'tool_site_sessions' }
]

/** Shared row shell: dense toggle row, motion-safe, colour transitions only. */
const ROW_BASE =
  'motion-normal ease-standard flex cursor-pointer items-center justify-between rounded-xl border p-3 transition-colors'

/** Enabled row lifts off the flat section card; idle rows keep only a hairline. */
const ROW_ACTIVE = 'border-border-secondary bg-surface-secondary'
const ROW_IDLE =
  'border-border bg-transparent hover:bg-surface-secondary hover:border-border-secondary'

const BOTTOM_BAR_ICON = (
  <SettingsTabIcon>
    <SlidersHorizontal className="h-5 w-5" />
  </SettingsTabIcon>
)

/** Uppercase micro label + hairline rule, used as the section's closing caption. */
function SectionCaption({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted flex items-center gap-2">
      <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
        {children}
      </span>
      <span aria-hidden className="bg-border h-px flex-1" />
    </div>
  )
}

const BottomBarSettingsTab = memo(() => {
  const { t } = useTranslation()
  const { data: siteSessionData } = useSiteSessionListQuery()
  const isSiteSessionEnabled = hasEnabledSiteSession(siteSessionData?.views ?? [])
  const { enabledModels, aiSites, favoriteModels = [] } = useAiModelsCatalog()
  const { setEnabledModels } = useAiModelActions()

  const {
    visibleTools,
    setVisibleTool,
    visibleModels,
    setVisibleModel,
    bottomBarMaxIcons,
    setBottomBarMaxIcons
  } = useAppearance(
    useShallow((s) => ({
      visibleTools: s.visibleTools,
      setVisibleTool: s.setVisibleTool,
      visibleModels: s.visibleModels,
      setVisibleModel: s.setVisibleModel,
      bottomBarMaxIcons: s.bottomBarMaxIcons ?? 5,
      setBottomBarMaxIcons: s.setBottomBarMaxIcons
    }))
  )

  const visibleToolsFiltered = useMemo(
    () => TOOL_LIST.filter((tool) => tool.id !== 'tool-gemini-web' || isSiteSessionEnabled),
    [isSiteSessionEnabled]
  )

  const handleToggleTool = useCallback(
    (toolId: string) => setVisibleTool(toolId, visibleTools[toolId] === false),
    [visibleTools, setVisibleTool]
  )

  // Model rows get a stable toggle so memo(BottomBarModelRow) survives a
  // visibility change; the latest maps are read from the ref at click time.
  const modelToggleStateRef = useRef({
    visibleModels,
    aiSites,
    favoriteModels,
    setVisibleModel
  })
  modelToggleStateRef.current = {
    visibleModels,
    aiSites,
    favoriteModels,
    setVisibleModel
  }

  const handleToggleModel = useCallback((modelId: string) => {
    const {
      visibleModels: visible,
      aiSites: sites,
      favoriteModels: favorites,
      setVisibleModel: set
    } = modelToggleStateRef.current
    set(modelId, !isAiDockVisible(modelId, visible, sites[modelId], favorites))
  }, [])

  const moveModel = useCallback(
    (index: number, direction: -1 | 1) => {
      const target = index + direction
      if (target < 0 || target >= enabledModels.length) return
      const next = [...enabledModels]
      ;[next[index], next[target]] = [next[target], next[index]]
      setEnabledModels(next)
    },
    [enabledModels, setEnabledModels]
  )

  // Pointer reorder is the master behaviour the design refactor dropped; the
  // arrow buttons stay as the keyboard/assistive alternative over the same
  // `enabledModels` order and the same persisted setter.
  const {
    draggingId,
    dragOverId,
    handleDragStart,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDragEnd
  } = useGridDragReorder(enabledModels, setEnabledModels)

  const visibleToolCount = useMemo(
    () => visibleToolsFiltered.filter((tool) => visibleTools[tool.id] !== false).length,
    [visibleToolsFiltered, visibleTools]
  )

  const visibleModelCount = useMemo(
    () =>
      enabledModels.filter(
        (modelId) =>
          aiSites[modelId] &&
          isAiDockVisible(modelId, visibleModels, aiSites[modelId], favoriteModels)
      ).length,
    [enabledModels, visibleModels, aiSites, favoriteModels]
  )

  return (
    <div className="space-y-4">
      <SettingsTabIntro icon={BOTTOM_BAR_ICON} description={t('bottom_bar_description')} />

      <SettingsSection
        icon={<SlidersHorizontal className="h-4 w-4" />}
        title={t('tools_visibility')}
        detail={t('tools_visibility_desc')}
      >
        <div className="flex flex-col gap-1.5">
          {visibleToolsFiltered.map((tool, index) => {
            const isVisible = visibleTools[tool.id] !== false
            const isFirst = index === 0
            const isLast = index === visibleToolsFiltered.length - 1
            return (
              <div
                key={tool.id}
                role="group"
                aria-label={t(tool.nameKey, { defaultValue: tool.id })}
                className={`group ${ROW_BASE} ${isVisible ? ROW_ACTIVE : ROW_IDLE}`}
              >
                <div className="flex min-w-0 items-center gap-3 self-stretch">
                  {/* Schematic dock rail: one dot per physical slot, joined by
                        a vertical guide so a hidden row maps to an empty slot. */}
                  <span
                    aria-hidden
                    className="relative flex w-3 shrink-0 items-center justify-center self-stretch"
                  >
                    {!isFirst && <span className="bg-border/70 absolute top-0 h-1/2 w-px" />}
                    {!isLast && <span className="bg-border/70 absolute bottom-0 h-1/2 w-px" />}
                    <span
                      className={`ring-surface relative z-10 size-2 rounded-full ring-2 transition-colors ${
                        isVisible ? 'bg-emerald-500' : 'bg-default-hover'
                      }`}
                    />
                  </span>
                  <span className="text-foreground text-ql-12 min-w-0 truncate font-medium">
                    {t(tool.nameKey, { defaultValue: tool.id })}
                  </span>
                </div>
                <div>
                  <SettingsToggleSwitch
                    checked={isVisible}
                    onChange={() => handleToggleTool(tool.id)}
                    size="sm"
                    aria-label={t(tool.nameKey, { defaultValue: tool.id })}
                  />
                </div>
              </div>
            )
          })}
        </div>

        <SectionCaption>
          {t('tools_visible_count', {
            visible: visibleToolCount,
            total: visibleToolsFiltered.length
          })}
        </SectionCaption>
      </SettingsSection>

      <SettingsSection
        icon={<SlidersHorizontal className="h-4 w-4" />}
        title={t('bottom_bar_max_icons')}
        detail={t('bottom_bar_max_icons_desc')}
      >
        <div className="border-border bg-surface flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center justify-between">
            <span className="text-foreground text-ql-12 font-medium">
              {t('bottom_bar_max_icons_label')}
            </span>
            <span className="text-foreground text-ql-11 border-border bg-default shrink-0 rounded-md border px-2 py-0.5 font-semibold tabular-nums">
              {bottomBarMaxIcons} {t('bottom_bar_max_icons_unit')}
            </span>
          </div>
          <Slider
            min={1}
            max={50}
            step={1}
            value={[bottomBarMaxIcons]}
            onValueChange={(value) => setBottomBarMaxIcons(value[0] ?? 5)}
            aria-label={t('bottom_bar_max_icons')}
          />
          <p className="text-muted text-ql-11">
            {t('bottom_bar_max_icons_hint', { count: bottomBarMaxIcons })}
          </p>
        </div>
      </SettingsSection>

      <SettingsSection
        icon={<SquaresFour className="h-4 w-4" />}
        title={t('model_visibility')}
        detail={t('model_visibility_desc')}
      >
        <div className="flex flex-col gap-1.5" role="list">
          {enabledModels.map((modelId, index) => {
            const site = aiSites[modelId]
            if (!site) return null
            const isVisible = isAiDockVisible(modelId, visibleModels, site, favoriteModels)
            const displayName = site.displayName || site.name || modelId

            return (
              <div
                key={modelId}
                role="listitem"
                draggable
                onDragStart={() => handleDragStart(modelId)}
                onDragOver={(event) => handleDragOver(event, modelId)}
                onDragLeave={(event) => handleDragLeave(event, modelId)}
                onDrop={handleDrop}
                onDragEnd={handleDragEnd}
                aria-roledescription="sortable"
                className={cn(
                  'group flex cursor-grab items-center gap-1 active:cursor-grabbing',
                  draggingId === modelId && 'opacity-45',
                  dragOverId === modelId && 'ring-focus/60 rounded-xl ring-2'
                )}
                aria-label={t('model_sort_label', { name: displayName })}
              >
                <BottomBarModelRow
                  modelId={modelId}
                  site={site}
                  displayName={displayName}
                  isVisible={isVisible}
                  onToggle={handleToggleModel}
                />
                <div className="flex shrink-0 flex-col">
                  <IconButton
                    type="button"
                    size="compact"
                    variant="ghost"
                    aria-label={t('move_up', { defaultValue: 'Move up' })}
                    disabled={index === 0}
                    onClick={() => moveModel(index, -1)}
                    className="size-5"
                  >
                    <ArrowUp className="size-3" />
                  </IconButton>
                  <IconButton
                    type="button"
                    size="compact"
                    variant="ghost"
                    aria-label={t('move_down', { defaultValue: 'Move down' })}
                    disabled={index === enabledModels.length - 1}
                    onClick={() => moveModel(index, 1)}
                    className="size-5"
                  >
                    <ArrowDown className="size-3" />
                  </IconButton>
                </div>
              </div>
            )
          })}
        </div>

        <SectionCaption>
          {visibleModelCount > bottomBarMaxIcons
            ? t('bottom_bar_showing_limited', {
                visible: visibleModelCount,
                total: enabledModels.length,
                limit: bottomBarMaxIcons
              })
            : t('models_visible_count', {
                visible: visibleModelCount,
                total: enabledModels.length
              })}
        </SectionCaption>
      </SettingsSection>
    </div>
  )
})

BottomBarSettingsTab.displayName = 'BottomBarSettingsTab'
export default BottomBarSettingsTab
