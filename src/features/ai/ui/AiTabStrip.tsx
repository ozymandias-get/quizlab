import { useAppearance } from '@app/providers'
import {
  useAiContentHostActions,
  useAiContentPresence,
  useAiSites,
  useAiTabActions,
  useAiTabsSliceState
} from '@app/providers/ai-context'
import { useTabStripReorder, useTabStripRoving } from '@shared/hooks'
import { cn } from '@shared/lib/uiUtils'
import { TabStripHomeButton, ToolbarButton } from '@shared/ui/components/primitives'
import {
  TAB_STRIP_BAR_CLASS,
  TAB_STRIP_DIVIDER_CLASS,
  TAB_STRIP_ROW_CLASS
} from '@shared/ui/tabStripChrome'

import { Pin, RefreshCw, Settings, Sparkles } from 'lucide-react'
import { memo, useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { createPinnedAiProject, savePinnedAiProject } from '../lib/pinnedProjects'
import AiOverflowMenu from './aiTabStrip/AiOverflowMenu'
import AiTabContextMenu from './aiTabStrip/AiTabContextMenu'
import AiTabStripIconButton from './aiTabStrip/AiTabStripIconButton'
import AiVisibleTabButton from './aiTabStrip/AiVisibleTabButton'
import PinAiProjectDialog from './aiTabStrip/PinAiProjectDialog'
import { useAiTabStripState } from './aiTabStrip/useAiTabStripState'

interface AiTabStripProps {
  showHome?: boolean
  onShowHome?: () => void
  onHideHome?: () => void
  /** Last known URL per tab; used by the pin dialog when the view is not live. */
  getTabUrl: (tabId: string, modelId: string) => string | undefined
  /** Tabs whose native session has been put to sleep. */
  sleepingTabIds?: ReadonlySet<string>
  onOpenSettings: (tab?: string) => void
}

function AiTabStrip({
  showHome: isShowingHome,
  onShowHome,
  onHideHome,
  getTabUrl,
  sleepingTabIds,
  onOpenSettings
}: AiTabStripProps) {
  const { tabs, activeTabId } = useAiTabsSliceState()
  const isLayoutSwapped = useAppearance((s) => s.isLayoutSwapped)
  const focusMode = useAppearance((s) => s.focusMode)
  const toggleFocusMode = useAppearance((s) => s.toggleFocusMode)
  const aiSites = useAiSites()
  const { hasActiveContent } = useAiContentPresence()
  const { setActiveTab, closeTab, moveTab } = useAiTabActions()
  const { reloadActiveContent } = useAiContentHostActions()
  const { t } = useTranslation()
  const [isPinOpen, setIsPinOpen] = useState(false)
  const [pinTabId, setPinTabId] = useState('')
  const hasFocusControl = focusMode !== 'ai'
  const { refs, state, helpers, actions } = useAiTabStripState({
    tabs,
    activeTabId,
    aiSites,
    t,
    hasPin: true,
    hasSettings: true,
    hasFocus: hasFocusControl
  })
  const { rowRef } = refs
  const { draggedId, dropTarget, rowDragHandlers } = useTabStripReorder({ onReorder: moveTab })

  const handleSelectTab = useCallback(
    (tabId: string) => {
      setActiveTab(tabId)
      onHideHome?.()
    },
    [setActiveTab, onHideHome]
  )

  // The AI pill nests its close control, so a key pressed there must not
  // navigate the strip; the shared roving helper owns the rest of the contract.
  const getTabElement = useCallback(
    (_tabId: string, index: number) =>
      rowRef.current?.querySelectorAll<HTMLElement>('[data-ai-tab]')[index] ?? null,
    [rowRef]
  )
  const { handleRowKeyDown } = useTabStripRoving({
    visibleTabs: state.visibleTabs,
    activeTabId,
    onSetActiveTab: handleSelectTab,
    requireDirectTabTarget: true,
    getTabElement
  })

  const handleOverflowSelectTab = useCallback(
    (tabId: string) => {
      handleSelectTab(tabId)
      actions.setIsOverflowOpen(false)
    },
    [handleSelectTab, actions]
  )

  const handleToggleOverflow = useCallback(() => {
    actions.setIsOverflowOpen((isOverflowOpen: boolean) => !isOverflowOpen)
  }, [actions])

  const handleCloseOverflow = useCallback(() => {
    actions.setIsOverflowOpen(false)
  }, [actions])

  const getIconKey = useCallback(
    (tab: (typeof tabs)[number]) => aiSites[tab.modelId]?.icon || tab.modelId,
    [aiSites]
  )

  const handleDismissContextMenu = useCallback(() => {
    actions.setContextMenu(null)
  }, [actions])

  const handleOpenPin = useCallback(() => {
    setPinTabId(activeTabId || tabs[0]?.id || '')
    setIsPinOpen(true)
  }, [activeTabId, tabs])

  const handleSavePin = useCallback((input: { modelId: string; name: string; url: string }) => {
    const project = createPinnedAiProject(input.modelId, input.name, input.url)
    if (project) savePinnedAiProject(project)
  }, [])

  const handleOpenSettings = useCallback(() => {
    onOpenSettings()
  }, [onOpenSettings])

  const handleToggleFocus = useCallback(() => {
    toggleFocusMode('ai')
  }, [toggleFocusMode])

  return (
    <div
      className={cn(TAB_STRIP_BAR_CLASS, !isLayoutSwapped && 'window-controls-safe')}
      data-window-edge={isLayoutSwapped ? 'left' : undefined}
    >
      <div
        ref={refs.rowRef}
        role="tablist"
        aria-label={helpers.tr('ai_tablist_label', 'AI tabs')}
        className={TAB_STRIP_ROW_CLASS}
        onKeyDown={handleRowKeyDown}
        {...rowDragHandlers}
      >
        <TabStripHomeButton
          isActive={isShowingHome}
          size="compact"
          tooltip={t('ai_home.home')}
          onClick={onShowHome}
        />

        <AiTabStripIconButton
          icon={RefreshCw}
          disabled={Boolean(isShowingHome) || tabs.length === 0 || !hasActiveContent}
          title={t('ai_home.refresh_page')}
          onClick={reloadActiveContent}
        />

        <AiTabStripIconButton
          icon={Pin}
          disabled={tabs.length === 0}
          title={t('ai_home.pin_project')}
          onClick={handleOpenPin}
        />

        <div className={TAB_STRIP_DIVIDER_CLASS} aria-hidden />

        {state.visibleTabs.map((tab) => (
          <AiVisibleTabButton
            key={tab.id}
            tab={tab}
            label={helpers.getTabLabel(tab)}
            isActive={tab.id === activeTabId}
            isDragging={draggedId === tab.id}
            dropSide={
              dropTarget?.tabId === tab.id ? (dropTarget.placeAfter ? 'after' : 'before') : null
            }
            tr={helpers.tr}
            iconKey={aiSites[tab.modelId]?.icon || tab.modelId}
            isSleeping={sleepingTabIds?.has(tab.id) ?? false}
            onSelect={handleSelectTab}
            onContextMenu={actions.handleOpenContextMenu}
            onClose={closeTab}
          />
        ))}

        <AiOverflowMenu
          overflowTabs={state.overflowTabs}
          overflowRef={refs.overflowRef}
          isOverflowOpen={state.isOverflowOpen}
          tr={helpers.tr}
          getTabLabel={helpers.getTabLabel}
          getIconKey={getIconKey}
          onToggleOpen={handleToggleOverflow}
          onCloseMenu={handleCloseOverflow}
          onSelectTab={handleOverflowSelectTab}
          onContextMenu={actions.handleOpenContextMenu}
          onCloseTab={closeTab}
        />

        <div className="flex shrink-0">
          {/* The strip sits on the window's top edge. A top tooltip would be
              clipped there, and flipping it downward would put the bubble under
              the native AI view. Opening to the left keeps it inside the 44px
              DOM strip band, where the managed view never composites. */}
          <ToolbarButton
            icon={Settings}
            tooltip={t('settings')}
            tooltipSide="left"
            tooltipAvoidCollisions={false}
            size="compact"
            onClick={handleOpenSettings}
          />
        </div>

        {hasFocusControl && (
          <div className="flex shrink-0">
            <ToolbarButton
              icon={Sparkles}
              tooltip={t('ai_focus')}
              tooltipSide="left"
              tooltipAvoidCollisions={false}
              size="compact"
              onClick={handleToggleFocus}
            />
          </div>
        )}
      </div>

      <AiTabContextMenu
        contextMenu={state.contextMenu}
        contextMenuTab={state.contextMenuTab}
        tabsCount={tabs.length}
        contextMenuRef={refs.contextMenuRef}
        triggerRef={refs.contextMenuTriggerRef}
        tr={helpers.tr}
        onCloseTab={closeTab}
        onDismiss={handleDismissContextMenu}
      />

      {typeof document !== 'undefined' &&
        createPortal(
          <PinAiProjectDialog
            isOpen={isPinOpen}
            onClose={() => setIsPinOpen(false)}
            tabs={tabs}
            initialTabId={pinTabId}
            aiSites={aiSites}
            getTabUrl={getTabUrl}
            onSave={handleSavePin}
          />,
          document.body
        )}
    </div>
  )
}

export default memo(AiTabStrip)
