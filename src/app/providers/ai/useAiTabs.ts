import { moveItemWithinList } from '@shared/lib/reorderList'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { isStoredTabsEqual, sanitizeStoredTabs } from './tabUtils'
import type { SetStoredValue, StoredAiTab, Tab } from './types'

interface UseAiTabsParams {
  isRegistryLoaded: boolean
  allAiIds: string[]
  defaultAiId: string
  defaultAiModel: string
  lastSelectedAI: string
  setLastSelectedAI: SetStoredValue<string>
  storedTabs: StoredAiTab[]
  setStoredTabs: SetStoredValue<StoredAiTab[]>
}

export function useAiTabs({
  isRegistryLoaded,
  allAiIds,
  defaultAiId,
  defaultAiModel,
  lastSelectedAI,
  setLastSelectedAI,
  storedTabs,
  setStoredTabs
}: UseAiTabsParams) {
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeTabId, setActiveTabId] = useState('')
  const [isTabsInitialized, setIsTabsInitialized] = useState(false)
  const hasInitializedTabsRef = useRef(false)
  const tabsRef = useRef<Tab[]>(tabs)
  const activeTabIdRef = useRef(activeTabId)
  tabsRef.current = tabs
  activeTabIdRef.current = activeTabId

  useEffect(() => {
    if (!isRegistryLoaded || hasInitializedTabsRef.current) return

    const fallbackModelId = allAiIds.includes(defaultAiModel)
      ? defaultAiModel
      : allAiIds.includes(lastSelectedAI)
        ? lastSelectedAI
        : allAiIds.includes(defaultAiId)
          ? defaultAiId
          : allAiIds[0] || defaultAiId

    if (fallbackModelId !== lastSelectedAI) {
      setLastSelectedAI(fallbackModelId)
    }

    const sanitizedStored = sanitizeStoredTabs(storedTabs, allAiIds)
    if (!isStoredTabsEqual(sanitizedStored, storedTabs)) {
      setStoredTabs(sanitizedStored)
    }

    const nextTabs: Tab[] = sanitizedStored.map(({ id, modelId }) => ({ id, modelId }))
    const nextActiveTabId = nextTabs.length > 0 ? nextTabs[0].id : ''
    tabsRef.current = nextTabs
    activeTabIdRef.current = nextActiveTabId
    setTabs(nextTabs)
    setActiveTabId(nextActiveTabId)
    setIsTabsInitialized(true)
    hasInitializedTabsRef.current = true
  }, [
    isRegistryLoaded,
    allAiIds,
    defaultAiId,
    lastSelectedAI,
    defaultAiModel,
    storedTabs,
    setStoredTabs,
    setLastSelectedAI
  ])

  /**
   * The strip is the source of truth while the app runs; the stored list is a
   * mirror of it, kept in the same order. Writing here (instead of in every
   * add/close/move action) means the persisted order can never drift from the
   * pills the user sees.
   */
  useEffect(() => {
    if (!hasInitializedTabsRef.current) return
    const nextStored: StoredAiTab[] = tabs.map(({ id, modelId }) => ({ id, modelId }))
    setStoredTabs((current) => (isStoredTabsEqual(current, nextStored) ? current : nextStored))
  }, [tabs, setStoredTabs])

  const setActiveTab = useCallback(
    (tabId: string) => {
      const targetTab = tabsRef.current.find((tab) => tab.id === tabId)
      if (!targetTab) return

      activeTabIdRef.current = tabId
      setActiveTabId((currentTabId) => (currentTabId === tabId ? currentTabId : tabId))
      setLastSelectedAI(targetTab.modelId)
    },
    [setLastSelectedAI]
  )

  const lastSelectedAIRef = useRef(lastSelectedAI)
  lastSelectedAIRef.current = lastSelectedAI

  const addTab = useCallback(
    (modelId: string) => {
      const selectedModel = allAiIds.includes(modelId)
        ? modelId
        : allAiIds.includes(defaultAiModel)
          ? defaultAiModel
          : lastSelectedAIRef.current
      const newTabId = crypto.randomUUID()
      const nextTab = { id: newTabId, modelId: selectedModel }
      tabsRef.current = [...tabsRef.current, nextTab]
      activeTabIdRef.current = newTabId
      setTabs((prev) => [...prev, nextTab])
      setActiveTabId(newTabId)
      setLastSelectedAI(selectedModel)
      return newTabId
    },
    [allAiIds, defaultAiModel, setLastSelectedAI]
  )

  const closeTab = useCallback(
    (tabId: string) => {
      const currentTabs = tabsRef.current
      const tabToClose = currentTabs.find((tab) => tab.id === tabId)
      if (!tabToClose) return

      const nextTabs = currentTabs.filter((tab) => tab.id !== tabId)
      tabsRef.current = nextTabs
      setTabs(nextTabs)

      if (activeTabIdRef.current === tabId) {
        const nextActiveTab = nextTabs[nextTabs.length - 1]
        if (nextActiveTab) {
          activeTabIdRef.current = nextActiveTab.id
          setActiveTabId(nextActiveTab.id)
          setLastSelectedAI(nextActiveTab.modelId)
        } else {
          activeTabIdRef.current = ''
          setActiveTabId('')
        }
      }
    },
    [setLastSelectedAI]
  )

  const moveTab = useCallback((tabId: string, targetId: string, placeAfter: boolean) => {
    setTabs((prev) => {
      const next = moveItemWithinList(prev, tabId, targetId, placeAfter)
      return next === prev ? prev : next
    })
  }, [])

  useEffect(() => {
    if (!isRegistryLoaded || allAiIds.length === 0) return

    const currentTabs = tabsRef.current
    if (currentTabs.length === 0) return

    const validIds = new Set(allAiIds)
    const fallbackModelId = validIds.has(defaultAiModel)
      ? defaultAiModel
      : allAiIds[0] || defaultAiId

    let hasTabsChanged = false
    const normalizedTabs = currentTabs.map((tab) => {
      if (validIds.has(tab.modelId)) return tab
      hasTabsChanged = true
      return { ...tab, modelId: fallbackModelId }
    })

    if (!hasTabsChanged) return

    setTabs(normalizedTabs)

    const activeTab = normalizedTabs.find((tab) => tab.id === activeTabIdRef.current)
    if (activeTab) {
      setLastSelectedAI(activeTab.modelId)
    }
  }, [isRegistryLoaded, allAiIds, defaultAiId, defaultAiModel, setLastSelectedAI])

  const currentAI = useMemo(() => {
    const activeTab = tabs.find((tab) => tab.id === activeTabId)
    return activeTab?.modelId || lastSelectedAI
  }, [tabs, activeTabId, lastSelectedAI])

  return {
    tabs,
    activeTabId,
    currentAI,
    isTabsInitialized,
    addTab,
    closeTab,
    setActiveTab,
    moveTab
  }
}
