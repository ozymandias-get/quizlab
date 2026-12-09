import { useMemo } from 'react'

import type {
  AiContentHostActions,
  AiContentPresenceState,
  AiContentState,
  AiMessagingActions,
  AiModelActions,
  AiModelsCatalogSliceState,
  AiRegistryMetaSliceState,
  AiSessionActions,
  AiSessionUiPrefsSliceState,
  AiTabActions,
  AiTabFocusSliceState,
  AiTabsListSliceState,
  AiViewRequestNonceState
} from '../ai/types'

/**
 * The hook's inputs are exactly the context slices it publishes, read from the
 * provider above it plus the two values that have no slice of their own: the
 * registry (published as `aiSites`) and the close handler that wraps the raw
 * `closeTab` with the managed-view teardown.
 *
 * Composed from the exported slice/action types instead of restating their
 * fields, so a slice that gains a member cannot drift from what the provider
 * passes in.
 */
type UseAiProviderContextsParams = AiTabsListSliceState &
  AiTabFocusSliceState &
  AiViewRequestNonceState &
  AiRegistryMetaSliceState &
  AiModelsCatalogSliceState &
  AiSessionUiPrefsSliceState &
  AiContentState &
  AiContentPresenceState &
  Pick<AiTabActions, 'addTab' | 'setActiveTab' | 'openAiWorkspace' | 'moveTab'> &
  Pick<
    AiModelActions,
    'setEnabledModels' | 'setFavoriteModels' | 'toggleFavoriteModel' | 'setDefaultAiModel'
  > &
  Pick<AiSessionActions, 'setAutoSend' | 'toggleAutoSend'> &
  Pick<AiContentHostActions, 'registerContent' | 'reloadActiveContent'> &
  Pick<AiMessagingActions, 'sendTextToAI' | 'sendImageToAI' | 'sendBulkToAI' | 'cancelOngoing'> & {
    handleCloseTab: AiTabActions['closeTab']
  }

export function useAiProviderContexts(params: UseAiProviderContextsParams) {
  const {
    tabs,
    activeTabId,
    currentAI,
    aiViewRequestNonce,
    isRegistryLoaded,
    chromeUserAgent,
    aiSites,
    enabledModels,
    favoriteModels,
    defaultAiModel,
    autoSend: isAutoSend,
    getContentController,
    hasActiveContent,
    addTab,
    handleCloseTab,
    setActiveTab,
    openAiWorkspace,
    moveTab,
    setEnabledModels,
    setFavoriteModels,
    toggleFavoriteModel,
    setDefaultAiModel,
    setAutoSend,
    toggleAutoSend,
    registerContent,
    reloadActiveContent,
    sendTextToAI,
    sendImageToAI,
    sendBulkToAI,
    cancelOngoing
  } = params

  const tabsListValue = useMemo<AiTabsListSliceState>(() => ({ tabs }), [tabs])

  const tabFocusValue = useMemo<AiTabFocusSliceState>(
    () => ({ activeTabId, currentAI }),
    [activeTabId, currentAI]
  )

  const viewRequestNonceValue = useMemo<AiViewRequestNonceState>(
    () => ({ aiViewRequestNonce }),
    [aiViewRequestNonce]
  )

  const registryMetaValue = useMemo<AiRegistryMetaSliceState>(
    () => ({ isRegistryLoaded, chromeUserAgent }),
    [isRegistryLoaded, chromeUserAgent]
  )

  const modelsCatalogValue = useMemo<AiModelsCatalogSliceState>(
    () => ({ enabledModels, favoriteModels, defaultAiModel, aiSites }),
    [enabledModels, favoriteModels, defaultAiModel, aiSites]
  )

  const sessionUiPrefsSliceValue = useMemo<AiSessionUiPrefsSliceState>(
    () => ({ autoSend: isAutoSend }),
    [isAutoSend]
  )

  const contentValue = useMemo<AiContentState>(
    () => ({ getContentController }),
    [getContentController]
  )

  const contentPresenceValue = useMemo<AiContentPresenceState>(
    () => ({ hasActiveContent }),
    [hasActiveContent]
  )

  const tabActionsValue = useMemo<AiTabActions>(
    () => ({
      addTab,
      closeTab: handleCloseTab,
      setActiveTab,
      openAiWorkspace,
      moveTab
    }),
    [addTab, handleCloseTab, setActiveTab, openAiWorkspace, moveTab]
  )

  const modelActionsValue = useMemo<AiModelActions>(
    () => ({
      setEnabledModels,
      setDefaultAiModel,
      setFavoriteModels,
      toggleFavoriteModel
    }),
    [setEnabledModels, setDefaultAiModel, setFavoriteModels, toggleFavoriteModel]
  )

  const sessionActionsValue = useMemo<AiSessionActions>(
    () => ({ setAutoSend, toggleAutoSend }),
    [setAutoSend, toggleAutoSend]
  )

  const contentHostActionsValue = useMemo<AiContentHostActions>(
    () => ({ registerContent, reloadActiveContent }),
    [registerContent, reloadActiveContent]
  )

  const messagingActionsValue = useMemo<AiMessagingActions>(
    () => ({ sendTextToAI, sendImageToAI, sendBulkToAI, cancelOngoing }),
    [sendTextToAI, sendImageToAI, sendBulkToAI, cancelOngoing]
  )

  return {
    tabsListValue,
    tabFocusValue,
    viewRequestNonceValue,
    registryMetaValue,
    modelsCatalogValue,
    sessionUiPrefsSliceValue,
    contentValue,
    contentPresenceValue,
    tabActionsValue,
    modelActionsValue,
    sessionActionsValue,
    contentHostActionsValue,
    messagingActionsValue
  }
}
