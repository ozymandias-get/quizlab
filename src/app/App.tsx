import ToastContainer from '@app/components/Toast/ToastContainer'
import { ConfirmDialog } from '@app/components/ui/confirm-dialog'
import MainWorkspace from '@app/ui/MainWorkspace'
import SettingsModalHost from '@app/ui/SettingsModalHost'
import { useLanguage } from '@shared/stores/languageStore'

import type { RefObject } from 'react'
import { lazy, memo, Suspense, useCallback, useMemo, useState } from 'react'

const FocusOverlay = lazy(() => import('@app/ui/FocusOverlay'))
const ScreenshotTool = lazy(() =>
  import('@features/screenshot/tool').then((m) => ({ default: m.ScreenshotTool }))
)
const CaptureChoiceMenu = lazy(() => import('@app/ui/CaptureChoiceMenu'))
const AiSendComposer = lazy(() => import('@app/ui/AiSendComposer'))
const AiDraftLayer = lazy(() => import('@app/ui/AiDraftLayer'))
const LanguageSelectionDialog = lazy(() =>
  import('@features/onboarding').then((m) => ({
    default: m.LanguageSelectionDialog
  }))
)
import { useAiViewSurfaceState } from '@features/ai/viewState'
import { useDriveViewRetirement, useShellOpenPdf } from '@features/pdf'

import { useAppShellState } from '@app/hooks/useAppShellState'
import { useCacheThresholdWarning } from '@app/hooks/useCacheThresholdWarning'
import { useChromeSelectorSync } from '@app/hooks/useChromeSelectorSync'
import { usePdfWorkspaceState } from '@app/hooks/usePdfWorkspaceState'
import { useUpdateNoticeToast } from '@app/hooks/useUpdateNoticeToast'
import { useAppToolActions, useAppToolQueueState, useAppToolScreenshotState } from '@app/providers'
import { useAiTabsSliceState, useAiViewRequestNonce } from '@app/providers/ai-context'
import { resolveSendOutcome } from '@app/ui/aiSendComposer/sendOutcome'
import { useManagedViewRetirement } from '@shared/hooks/aiContent/managedViewLifecycle'
import { useConfirmDialog } from '@shared/hooks/useConfirmDialog'

function App() {
  // Önbellek boyutunu izler ve %80 eşiği aşıldığında kullanıcıya uyarı toast'ı gösterir.
  useCacheThresholdWarning()
  // Chrome eklentisinden kaydedilen selektörleri anında devreye alır.
  useChromeSelectorSync()

  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<string | undefined>()

  const handleOpenSettings = useCallback((tab?: string) => {
    setSettingsInitialTab(tab)
    setIsSettingsOpen(true)
  }, [])

  const handleCloseSettings = useCallback(() => {
    setIsSettingsOpen(false)
    setSettingsInitialTab(undefined)
  }, [])

  const {
    hasUpdateAvailable,
    updateInfo,
    isLayoutSwapped,
    isAiSurfaceMounted,
    panelResize,
    updateNotice,
    focus
  } = useAppShellState()

  const { confirm, props: confirmProps } = useConfirmDialog()
  const confirmFileMismatch = useCallback(
    (message: string) => confirm({ title: message }),
    [confirm]
  )

  const { leftPanelProps, readingProps, rootDragHandlers, isInteractionBlocked, isPanelResizing } =
    usePdfWorkspaceState({
      isInteractionBlocked: panelResize.isResizing,
      isPanelResizing: panelResize.isResizing,
      confirmFileMismatch
    })

  // Windows Explorer sağ-tık "QuizLab ile Aç" ile gelen PDF'leri karşıla.
  useShellOpenPdf()

  const combinedLeftPanelProps = useMemo(
    () => ({ ...(leftPanelProps ?? {}), ...(readingProps ?? {}) }),
    [leftPanelProps, readingProps]
  )
  const {
    leftPanelWidth,
    leftPanelRef,
    resizerRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleLostPointerCapture,
    nudgeLeftPanelWidth,
    isResizing,
    setLeftPanelWidth
  } = panelResize
  const handleResizerDoubleClick = useCallback(() => {
    setLeftPanelWidth(50)
  }, [setLeftPanelWidth])

  const isFocusActive = focus.mode !== null
  const isOnboardingDone = useLanguage((s) => s.isOnboardingDone)

  // AI tab liveness lives here, above the workspace / focus-mode split, so a
  // focus switch repositions the managed views instead of rebuilding them.
  const { tabs: aiTabs, activeTabId: activeAiTabId } = useAiTabsSliceState()
  const aiViewRequestNonce = useAiViewRequestNonce()
  const aiTabIds = useMemo(() => aiTabs.map((tab) => tab.id), [aiTabs])
  const aiViewSurfaceState = useAiViewSurfaceState({
    tabIds: aiTabIds,
    activeTabId: activeAiTabId,
    aiViewRequestNonce
  })
  // Lifecycle ownership, deliberately above the two AI surfaces. A tab that
  // leaves the `maxAliveTabs` alive set (LRU eviction, or a close) no longer has
  // a mounted `AiSession` to react to it, so its native view is retired here —
  // otherwise every evicted tab would keep a `WebContents` alive in main.
  useManagedViewRetirement(aiViewSurfaceState.aliveTabIds)
  // Same contract for the Google Drive panel, which is mounted twice (workspace
  // and focus overlay) under one view id.
  useDriveViewRetirement()
  const isAiFocusSurface = isFocusActive && focus.mode === 'ai'
  const shouldShowUpdateNotice =
    hasUpdateAvailable && Boolean(updateInfo) && updateNotice.isVisible && !isFocusActive

  useUpdateNoticeToast({
    shouldShow: shouldShowUpdateNotice,
    version: updateInfo?.version,
    onDismiss: updateNotice.close
  })

  return (
    <div
      className="animate-app-enter bg-background relative flex h-screen w-screen flex-col overflow-hidden"
      {...rootDragHandlers}
    >
      <ToastContainer />

      {/* Dedicated 36px titlebar above the two floating panels so Windows
          caption buttons (- □ ×) and macOS traffic lights never collide with
          the rounded panel borders or tab strips. */}
      <header
        data-window-edge="left"
        className="app-drag-region window-controls-safe flex h-9 shrink-0 items-center select-none"
      >
        <div className="flex min-w-0 flex-1 items-center px-3 sm:px-4">
          <span className="text-ql-12 tracking-ql-tight text-muted/80 font-medium">QuizLab</span>
        </div>
      </header>

      {/* Only one workspace surface exists at a time. Focus mode replaces the
          split view instead of stacking a second full set of native view hosts
          underneath it. */}
      {!isFocusActive && (
        <MainWorkspace
          isLayoutSwapped={isLayoutSwapped}
          leftPanelWidth={leftPanelWidth}
          leftPanelRef={leftPanelRef as RefObject<HTMLDivElement>}
          resizerRef={resizerRef as RefObject<HTMLDivElement>}
          handlePointerDown={handlePointerDown}
          handlePointerMove={handlePointerMove}
          handlePointerUp={handlePointerUp}
          handleLostPointerCapture={handleLostPointerCapture}
          handleResizerDoubleClick={handleResizerDoubleClick}
          onKeyboardResize={nudgeLeftPanelWidth}
          isResizeReversed={isLayoutSwapped}
          isAiSurfaceMounted={isAiSurfaceMounted}
          isResizing={isResizing}
          leftPanelProps={combinedLeftPanelProps}
          isInteractionBlocked={isInteractionBlocked}
          isPanelResizing={isPanelResizing}
          isAiSurfaceActive={!isAiFocusSurface}
          aiViewSurfaceState={aiViewSurfaceState}
          onOpenSettings={handleOpenSettings}
        />
      )}

      {focus.mode !== null && (
        <Suspense fallback={null}>
          <FocusOverlay
            key="focus-overlay"
            mode={focus.mode}
            onClose={focus.close}
            isAiSurfaceMounted={isAiSurfaceMounted}
            isResizing={false}
            isAiSurfaceActive={isAiFocusSurface}
            aiViewSurfaceState={aiViewSurfaceState}
            onOpenSettings={handleOpenSettings}
          />
        </Suspense>
      )}

      <SettingsModalHost
        isOpen={isSettingsOpen}
        onClose={handleCloseSettings}
        initialTab={settingsInitialTab}
      />

      <Suspense fallback={null}>
        <PendingAiSendLayer />
      </Suspense>

      <Suspense fallback={null}>
        <CaptureChoiceMenu />
      </Suspense>

      <ScreenshotToolLayer />

      <ConfirmDialog {...confirmProps} />

      {!isOnboardingDone && (
        <Suspense fallback={null}>
          <LanguageSelectionDialog />
        </Suspense>
      )}
    </div>
  )
}

const PendingAiSendLayer = memo(function PendingAiSendLayer() {
  const { pendingAiItems, autoSend: isAutoSend, unsafeSendIdsRef } = useAppToolQueueState()
  const {
    clearPendingAiItems,
    removePendingAiItem,
    sendPendingAiItems,
    toggleAutoSend,
    markUnsafeSendIds
  } = useAppToolActions()

  const handleSend = useCallback(
    async ({ noteText, autoSend: isAutoSend }: { noteText?: string; autoSend?: boolean }) => {
      // Gönderime giren kimlikler, sonuç gelmeden **önce** sabitlenir. Sonuç
      // kısmi/belirsizse bu kimlikler kuyruğun güvenlik kaydına yazılır.
      // Kayıt composer'da değil burada tutulduğu için panel unmount olsa bile
      // "geri al" ile dönen içerik yeniden gönderilebilir hâle gelmez.
      const sentIds = pendingAiItems.map((item) => item.id)
      try {
        const result = await sendPendingAiItems({ promptText: noteText, autoSend: isAutoSend })
        if (resolveSendOutcome(result).kind === 'incomplete') markUnsafeSendIds(sentIds)
        return result
      } catch (error) {
        // İstisna, hedefe dokunulmadığının kanıtı değildir: composer da aynı
        // sonucu "incomplete" sayar, kayıt burada da güvenli tarafta kalır.
        markUnsafeSendIds(sentIds)
        throw error
      }
    },
    [markUnsafeSendIds, pendingAiItems, sendPendingAiItems]
  )

  // PDF panelindeki yuvaya portal ile yerleşir (bkz. AiDraftLayer).
  // PDF açık değilken ve taslak boşken hiç render edilmez — PDF ekleme
  // ekranında yüzen bir kontrol anlamsız. Taslak doluysa erişim korunur.
  return (
    <AiDraftLayer hasContent={(pendingAiItems?.length ?? 0) > 0}>
      {(placement) => (
        <AiSendComposer
          items={pendingAiItems ?? []}
          onClearAll={clearPendingAiItems}
          onRemoveItem={removePendingAiItem}
          onSend={handleSend}
          autoSend={isAutoSend}
          onToggleAutoSend={toggleAutoSend}
          placement={placement}
          unsafeSendIdsRef={unsafeSendIdsRef}
        />
      )}
    </AiDraftLayer>
  )
})

const ScreenshotToolLayer = memo(function ScreenshotToolLayer() {
  const { isScreenshotMode } = useAppToolScreenshotState()
  const { handleCapture, closeScreenshot } = useAppToolActions()

  if (!isScreenshotMode) return null

  return (
    <Suspense fallback={null}>
      <ScreenshotTool
        isActive={isScreenshotMode}
        onCapture={handleCapture}
        onClose={closeScreenshot}
      />
    </Suspense>
  )
})

export default memo(App)
