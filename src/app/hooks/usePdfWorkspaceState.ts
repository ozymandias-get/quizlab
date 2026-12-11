import { isSamePdfPath, usePdfSelection } from '@features/pdf'

import { getElectronApi } from '@shared/lib/electronApi'
import { Logger } from '@shared/lib/logger'

import { type DragEvent, useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

interface UsePdfWorkspaceStateParams {
  isInteractionBlocked: boolean
  isPanelResizing: boolean
  /**
   * Asks the user whether a relink target with a different name should open.
   *
   * Injected rather than called directly: the app owns one themed confirm
   * dialog, and a native `window.confirm` would block the renderer thread and
   * ignore the theme.
   */
  confirmFileMismatch: (message: string) => Promise<boolean>
}

export function usePdfWorkspaceState({
  isInteractionBlocked,
  isPanelResizing,
  confirmFileMismatch
}: UsePdfWorkspaceStateParams) {
  const { t } = useTranslation()
  const {
    pdfFile,
    pdfTabs,
    activePdfTab,
    activePdfTabId,
    setActivePdfTab,
    closePdfTab,
    movePdfTab,
    handleSelectPdf,
    handlePdfDrop,
    updateReadingProgress,
    resumeLastPdf,
    recentReadingInfo,
    clearLastReading,
    restoreRecentReading,
    addEmptyPdfTab,
    activeTabInitialPage,
    goToPdfHome,
    openPdfInTab,
    upsertLastReadingInfo
  } = usePdfSelection()

  const lastReadingInfoRef = useRef(recentReadingInfo)
  lastReadingInfoRef.current = recentReadingInfo

  const handleRelinkPdf = useCallback(
    async (oldPath: string): Promise<boolean> => {
      const current = lastReadingInfoRef.current
      const target = current.find((entry) => isSamePdfPath(entry.path, oldPath))
      if (!target) return false

      try {
        const api = getElectronApi()
        if (!api) return false
        const result = await api.selectPdf({ filterName: 'PDF Documents' })
        if (!result) return false

        const stats = await api.getPdfStreamUrl(result.path).catch(() => null)
        if (!stats) {
          const registerResult = await api.registerPdfPath(result.path)
          if (!registerResult) return false
        }

        const hasNameMatch =
          result.name.toLowerCase().includes(target.name.toLowerCase().replace('.pdf', '')) ||
          target.name.toLowerCase().includes(result.name.toLowerCase().replace('.pdf', ''))

        if (!hasNameMatch) {
          const isConfirmed = await confirmFileMismatch(
            t('relink_file_mismatch')
              .replace('{original}', target.name)
              .replace('{new}', result.name)
          )
          if (!isConfirmed) return false
        }

        upsertLastReadingInfo({
          ...target,
          path: result.path,
          name: result.name || target.name,
          lastOpenedAt: Date.now()
        })
        // The history dedupes by path, so the old-path entry would remain
        // as a ghost next to the relinked one — drop it explicitly.
        if (!isSamePdfPath(target.path, result.path)) clearLastReading(target.path)

        openPdfInTab({
          ...result,
          name: result.name || target.name
        })

        return true
      } catch (error) {
        Logger.error('[usePdfWorkspaceState] Relink Error:', error)
        return false
      }
    },
    [upsertLastReadingInfo, clearLastReading, openPdfInTab, t, confirmFileMismatch]
  )

  const leftPanelProps = useMemo(
    () => ({
      onPdfDrop: handlePdfDrop,
      pdfFile,
      onSelectPdf: handleSelectPdf,
      activePdfTab,
      pdfTabs,
      activePdfTabId,
      onSetActivePdfTab: setActivePdfTab,
      onClosePdfTab: closePdfTab,
      onMovePdfTab: movePdfTab,
      onAddEmptyPdfTab: addEmptyPdfTab,
      onPdfHome: goToPdfHome
    }),
    [
      handlePdfDrop,
      pdfFile,
      handleSelectPdf,
      activePdfTab,
      pdfTabs,
      activePdfTabId,
      setActivePdfTab,
      closePdfTab,
      movePdfTab,
      addEmptyPdfTab,
      goToPdfHome
    ]
  )

  const readingProps = useMemo(
    () => ({
      onReadingProgressChange: updateReadingProgress,
      onResumePdf: resumeLastPdf,
      onClearResumePdf: clearLastReading,
      onRestoreResumePdf: restoreRecentReading,
      onRelinkPdf: handleRelinkPdf,
      initialPage: activeTabInitialPage
    }),
    [
      updateReadingProgress,
      resumeLastPdf,
      clearLastReading,
      restoreRecentReading,
      handleRelinkPdf,
      activeTabInitialPage
    ]
  )

  const handleRootDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
  }, [])

  const handleRootDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
        void handlePdfDrop(event.dataTransfer.files[0])
      }
    },
    [handlePdfDrop]
  )

  const rootDragHandlers = useMemo(
    () => ({
      onDragOver: handleRootDragOver,
      onDrop: handleRootDrop
    }),
    [handleRootDragOver, handleRootDrop]
  )

  return useMemo(
    () => ({
      t,
      leftPanelProps,
      readingProps,
      rootDragHandlers,
      isInteractionBlocked,
      isPanelResizing
    }),
    [t, leftPanelProps, readingProps, rootDragHandlers, isInteractionBlocked, isPanelResizing]
  )
}
