import { GOOGLE_DRIVE_WEB_APP } from '@shared-core/constants/googleAiWebApps'

import { revokeObjectUrl } from '@platform/electron/browserApiUtils'

import { moveItemWithinList } from '@shared/lib/reorderList'

import { create } from 'zustand'

import type { PdfTab } from '../hooks/types'
import { isSamePdfPath } from '../lib/pdfPathIdentity'
import type { PdfTabStore } from './pdfTabStoreUtils'
import {
  createViewerSessionKey,
  isSamePdfDocument,
  isSamePdfFull,
  toPdfFile
} from './pdfTabStoreUtils'

/**
 * Resets the PDF tab store to its initial empty state. Test-only helper.
 */
export function resetPdfTabStore(): void {
  usePdfTabStore.setState({ pdfTabs: [], activePdfTabId: '' })
}

/**
 * Singleton zustand store for PDF tab state.
 *
 * Why zustand instead of a useState-based hook:
 * The previous implementation lived inside a regular React hook, so every
 * consumer (LeftPanel, ToolsPanel, FocusOverlay, etc.) ended up with its
 * own isolated state. This caused downstream components (notably the
 * PDF tab strip Focus button and the FocusOverlay PDF body) to think no
 * PDF was ever open, even when the LeftPanel had one loaded. Sharing the
 * store across the whole tree fixes that class of bug.
 */
export const usePdfTabStore = create<PdfTabStore>((set, get) => ({
  pdfTabs: [],
  activePdfTabId: '',

  openPdfInTab: (file) => {
    const normalizedFile = toPdfFile(file)
    const normalizedPath = normalizedFile.path || null
    const { pdfTabs: currentTabs, activePdfTabId: currentActiveId } = get()

    const existingTab = normalizedPath
      ? currentTabs.find((tab) => isSamePdfPath(tab.file?.path, normalizedPath))
      : undefined

    if (existingTab) {
      if (
        existingTab.file &&
        isSamePdfFull(existingTab.file, normalizedFile) &&
        currentActiveId === existingTab.id
      ) {
        return existingTab
      }

      // The replaced document is dropped: revoke its blob URL unless another
      // tab still references the same stream.
      if (
        existingTab.file?.streamUrl?.startsWith('blob:') &&
        existingTab.file.streamUrl !== normalizedFile.streamUrl
      ) {
        const stillReferenced = currentTabs.some(
          (tab) => tab.id !== existingTab.id && tab.file?.streamUrl === existingTab.file?.streamUrl
        )
        if (!stillReferenced) {
          revokeObjectUrl(existingTab.file.streamUrl)
        }
      }

      const isIdentityUnchanged = isSamePdfDocument(existingTab.file, normalizedFile)
      const nextViewerSessionKey = isIdentityUnchanged
        ? (existingTab.viewerSessionKey ?? createViewerSessionKey())
        : createViewerSessionKey()

      const updatedTab: PdfTab = {
        ...existingTab,
        file: normalizedFile,
        kind: 'pdf',
        webviewUrl: undefined,
        viewerSessionKey: nextViewerSessionKey
      }

      set({
        pdfTabs: currentTabs.map((tab) => (tab.id === existingTab.id ? updatedTab : tab)),
        activePdfTabId: existingTab.id
      })
      return updatedTab
    }

    const activeTab = currentTabs.find((tab) => tab.id === currentActiveId)
    if (activeTab && activeTab.file === null && activeTab.kind !== 'drive') {
      const viewerSessionKey = createViewerSessionKey()
      const updatedTab: PdfTab = {
        ...activeTab,
        file: normalizedFile,
        kind: 'pdf',
        webviewUrl: undefined,
        viewerSessionKey
      }
      set({
        pdfTabs: currentTabs.map((tab) => (tab.id === activeTab.id ? updatedTab : tab)),
        activePdfTabId: activeTab.id
      })
      return updatedTab
    }

    const newTabId = createViewerSessionKey()
    const viewerSessionKey = createViewerSessionKey()
    const newTab: PdfTab = { id: newTabId, file: normalizedFile, kind: 'pdf', viewerSessionKey }
    set({
      pdfTabs: [...currentTabs, newTab],
      activePdfTabId: newTabId
    })
    return newTab
  },

  setActivePdfTab: (tabId) => {
    if (get().activePdfTabId === tabId) return
    if (!get().pdfTabs.some((tab) => tab.id === tabId)) return
    set({ activePdfTabId: tabId })
  },

  closePdfTab: (tabId) => {
    const { pdfTabs } = get()
    const tabIndex = pdfTabs.findIndex((tab) => tab.id === tabId)
    if (tabIndex < 0) return

    const closedTab = pdfTabs[tabIndex]
    if (!closedTab) return
    const nextTabs = pdfTabs.filter((tab) => tab.id !== tabId)
    const { activePdfTabId: currentActiveId } = get()
    const wasActive = currentActiveId === tabId
    const nextActiveId = !wasActive
      ? currentActiveId
      : (nextTabs[Math.max(0, tabIndex - 1)] || nextTabs[0])?.id || ''

    set({ pdfTabs: nextTabs, activePdfTabId: nextActiveId })

    // Closing a tab is immediate and final: the document is released right away
    // unless another tab still streams the same blob. There is no undo window
    // and no notification to keep the source alive for.
    const closedUrl = closedTab.file?.streamUrl
    const holdsBlob = !!closedUrl?.startsWith('blob:')
    const stillReferenced = holdsBlob && nextTabs.some((tab) => tab.file?.streamUrl === closedUrl)
    if (holdsBlob && closedUrl && !stillReferenced) revokeObjectUrl(closedUrl)
  },

  addEmptyPdfTab: () => {
    const newTabId = createViewerSessionKey()
    set((state) => ({
      pdfTabs: [...state.pdfTabs, { id: newTabId, file: null, kind: 'pdf' }],
      activePdfTabId: newTabId
    }))
  },

  goToPdfHome: () => {
    const { pdfTabs } = get()
    if (pdfTabs.length === 0) {
      get().addEmptyPdfTab()
      return
    }

    const pdfLanding = pdfTabs.find((tab) => !tab.file && tab.kind === 'pdf')
    if (pdfLanding) {
      set({ activePdfTabId: pdfLanding.id })
      return
    }

    get().addEmptyPdfTab()
  },

  openGoogleDriveTab: () => {
    const { pdfTabs: currentTabs, activePdfTabId: currentActiveId } = get()

    const existingTab = currentTabs.find((tab) => tab.kind === 'drive')
    if (existingTab) {
      if (currentActiveId !== existingTab.id) {
        set({ activePdfTabId: existingTab.id })
      }
      return
    }

    const activeTab = currentTabs.find((tab) => tab.id === currentActiveId)
    const driveTabId =
      activeTab && activeTab.file === null ? activeTab.id : createViewerSessionKey()

    const driveTab: PdfTab = {
      id: driveTabId,
      file: null,
      kind: 'drive',
      title: GOOGLE_DRIVE_WEB_APP.name,
      webviewUrl: GOOGLE_DRIVE_WEB_APP.url
    }

    if (activeTab && activeTab.file === null) {
      set({
        pdfTabs: currentTabs.map((tab) => (tab.id === activeTab.id ? driveTab : tab)),
        activePdfTabId: activeTab.id
      })
    } else {
      set({
        pdfTabs: [...currentTabs, driveTab],
        activePdfTabId: driveTab.id
      })
    }
  },

  movePdfTab: (tabId, targetId, placeAfter) => {
    const currentTabs = get().pdfTabs
    // The shared helper keeps drag order in the tab strip and in the AI tab
    // strip on the same rule.
    const nextTabs = moveItemWithinList(currentTabs, tabId, targetId, placeAfter)
    // No-op moves keep the array reference, so subscribers (FocusPdfBody ->
    // App -> MainWorkspace -> LeftPanel -> PdfTabStrip -> OverflowMenu) are not
    // re-rendered for a drop that changed nothing.
    if (nextTabs === currentTabs) return
    set({ pdfTabs: nextTabs })
  }
}))
