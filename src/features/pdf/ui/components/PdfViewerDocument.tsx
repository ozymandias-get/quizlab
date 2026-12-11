import { cn } from '@shared/lib/uiUtils'

import { Hand } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { PdfViewerDocumentProps } from '../../hooks/pdfViewerStateTypes'
import { usePdfViewerState } from '../../hooks/usePdfViewerState'
import { registerPdfPageJump } from '../../lib/pdfPageJumpRegistry'
import { useDismissLayer } from '../hooks/useDismissLayer'
import ContextMenu from './ContextMenu'
import NativePdfViewer from './NativePdfViewer'
import PdfDraftSlot from './PdfDraftSlot'
import PdfSelectionMenu from './PdfSelectionMenu'
import PdfThumbnailRail from './PdfThumbnailRail'
import PdfToolbar from './PdfToolbar'

/**
 * The PDF viewer shell: one container, one renderer, one toolbar.
 *
 * Pure JSX over `usePdfViewerState`, which owns the live page, the renderer and
 * the renderer-agnostic consumers (capture, pan, text actions, context menu).
 *
 * What survives from the era when this chose between `@react-pdf-viewer` and the
 * native viewer is the *seam*: the shared container, the toolbar and the context
 * menu were always renderer-agnostic and are still mounted exactly once. Only the
 * renderer branch collapsed, which is why there is no `import.meta.env` read here
 * and no second viewer to keep in step.
 */
function PdfViewerDocument(props: PdfViewerDocumentProps) {
  const {
    containerRef,
    canvasRef,
    textLayerRef,
    annotationLayerRef,
    searchLayerRef,
    nativeViewer,
    isPanMode,
    isSpacePanActive,
    isPanDragging,
    tt,
    contextMenu,
    menuItems,
    handleCloseContextMenu,
    handleTogglePanMode,
    isWheelPageTurnEnabled,
    handleToggleWheelPageTurn,
    handleReload,
    selectionMenu
  } = usePdfViewerState(props)

  const { pdfFile } = props
  const selectionMenuRef = useRef<HTMLDivElement | null>(null)
  const [isThumbnailRailOpen, setIsThumbnailRailOpen] = useState(false)
  // Stable so memo(PdfToolbar) bails out when only the viewer state changes.
  const toggleThumbnailRail = useCallback(
    () => setIsThumbnailRailOpen((isPreviousThumbnailRailOpen) => !isPreviousThumbnailRailOpen),
    []
  )

  const { menu: activeSelectionMenu, closeMenu: closeSelectionMenu } = selectionMenu

  /**
   * Dışarı tıklama / odak kaybı = iptal. Balon kapanırken sarı seçim vurgusu
   * da gider; aksi hâlde kullanıcı iptal ettiğini sandığı seçimin sayfayı
   * hâlâ "sahiplendiğini" görür.
   */
  const dismissSelection = useCallback(() => {
    closeSelectionMenu()
    try {
      window.getSelection()?.removeAllRanges()
    } catch {
      // best-effort
    }
  }, [closeSelectionMenu])

  // Menü dışına tıklanınca menü kapansın (taslak silinmez). "İçeride mi"
  // kontrolü **kendi portal sarmalayıcımız** üzerinden yapılır; `data-testid`
  // sorgusu, yakalama menüsüyle aynı anda açıkken ilk eşleşmeyi (yakalama
  // menüsünü) getirir ve metin seçim menüsünün tıklamaları yanlış yüzeye
  // yönlendirilirdi. Menünün kendi `mousedown`'u `preventDefault` yaptığı için
  // burada yalnızca dış basışlar kapatır; dinleyici capture fazındadır, böylece
  // basılan öğenin kendi işleyicileri yayılımı durdurmadan önce dış basış
  // yakalanır.
  useDismissLayer({
    isOpen: activeSelectionMenu !== null,
    getContainer: () => selectionMenuRef.current,
    onDismiss: dismissSelection,
    eventType: 'pointerdown',
    capture: true,
    dismissWhenContainerMissing: true
  })

  useEffect(() => {
    if (!activeSelectionMenu) return

    /**
     * AI sitesi ve Google Drive panelleri ana süreçteki `WebContentsView`'lardır:
     * DOM'un üstüne çizilirler ve oraya yapılan basış bu belgeye hiç ulaşmaz.
     * Bu yüzden "başka yere tıklama" sinyali olarak belgenin odağı kaybetmesi
     * kullanılır; aksi hâlde menü ancak ikinci tıkla kapanıyordu.
     */
    const handleFocusLoss = () => dismissSelection()

    const handleKeyDown = (event: KeyboardEvent) => {
      // Escape yalnızca geçici seçim menüsünü kapatır; seçim panoya kopyalanmak
      // üzere kullanıcıda kalabilir. Bu yüzden `dismissSelection` değil,
      // yalnızca menü kapatılır ve dinleyici document'ta (bubble) kalır:
      // capture + `preventDefault` hook'unun Escape semantiği bu katman için
      // bilinçli olarak farklıdır.
      if (event.key === 'Escape') {
        closeSelectionMenu()
      }
    }
    // `blur` çoğu durumda anında haber verir; native görünüme geçişte
    // güvenilir olmadığı için menü açık kaldığı sürece odak yoklaması da yapılır.
    //
    // Odağın açılışta zaten yok olması (ör. menü klavyeyle açıldı) bir iptal
    // değildir: yalnızca "önce vardı, sonra gitti" geçişi kapatır.
    let hasHadFocus = document.hasFocus()
    const focusPoll = window.setInterval(() => {
      const isFocused = document.hasFocus()
      if (isFocused) {
        hasHadFocus = true
        return
      }
      if (hasHadFocus) dismissSelection()
    }, 150)
    window.addEventListener('blur', handleFocusLoss)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.clearInterval(focusPoll)
      window.removeEventListener('blur', handleFocusLoss)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [activeSelectionMenu, closeSelectionMenu, dismissSelection])

  // Sağ tık açıldığında seçim menüsünü kapat (birbirini engellemesin).
  useEffect(() => {
    if (contextMenu && selectionMenu.menu) {
      selectionMenu.closeMenu()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: only contextMenu transitions close the selection menu
  }, [contextMenu])

  useEffect(() => registerPdfPageJump(nativeViewer.jumpToPage), [nativeViewer.jumpToPage])

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* Toolbar sits under the PDF tab strip, matching the AI panel's
          tab-strip + chat-header row so the two top control bands share one
          horizontal eye line. */}
      <PdfToolbar
        pdfFile={pdfFile}
        panMode={isPanMode}
        onTogglePanMode={handleTogglePanMode}
        currentPage={nativeViewer.currentPage}
        totalPages={nativeViewer.totalPages}
        onPreviousPage={nativeViewer.goToPreviousPage}
        onNextPage={nativeViewer.goToNextPage}
        onJumpToPage={nativeViewer.jumpToPage}
        highlight={nativeViewer.highlight}
        clearHighlights={nativeViewer.clearHighlights}
        matchCount={nativeViewer.matchCount}
        ZoomIn={nativeViewer.zoomControls.ZoomIn}
        ZoomOut={nativeViewer.zoomControls.ZoomOut}
        CurrentScale={nativeViewer.zoomControls.CurrentScale}
        onReload={handleReload}
        thumbnailRailOpen={isThumbnailRailOpen}
        onToggleThumbnailRail={toggleThumbnailRail}
        wheelPageTurnEnabled={isWheelPageTurnEnabled}
        onToggleWheelPageTurn={handleToggleWheelPageTurn}
      />

      {/* Sahne: PDF yüzeyi + yüzen AI draft dock'u aynı `relative` kutuyu paylaşır.
          Dock bu sahnenin *içinde* mutlak konumlanır, bu yüzden görüntüleme
          alanının yüksekliği hiç değişmez — dock açılıp kapandığında sayfa
          yeniden akmaz, zoom ve kaydırma konumu korunur. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          {isThumbnailRailOpen &&
            nativeViewer.status === 'ready' &&
            nativeViewer.totalPages > 0 && <PdfThumbnailRail controller={nativeViewer} t={tt} />}
          <div
            ref={containerRef}
            className={cn(
              'pdf-viewer-container relative flex h-full min-h-0 flex-1 scrollbar-gutter-stable flex-col overflow-hidden',
              isPanMode && 'pdf-pan-mode-active',
              isSpacePanActive && 'pdf-space-pan-active',
              isPanDragging && 'pdf-pan-mode-dragging'
            )}
          >
            <NativePdfViewer
              controller={nativeViewer}
              canvasRef={canvasRef}
              textLayerRef={textLayerRef}
              annotationLayerRef={annotationLayerRef}
              searchLayerRef={searchLayerRef}
              t={props.t}
              tt={tt}
            />

            {/* The hand tool is invisible in the page itself: the pointer is the
              only thing that changes, and it changes too late (after the drag
              starts). This badge names the active mode in place, next to the
              page, and says how to leave it. Space gets its own wording because
              releasing the key, not Escape, is the way back to text selection.

              Positioning is inline on purpose: `_pdf-viewer.css` gives every
              direct child of `.pdf-viewer-container` `position: relative` to
              make the native page layers stack, and that unlayered rule beats
              a Tailwind `absolute` utility on specificity. */}
            {(isPanMode || isSpacePanActive) && (
              <div
                role="status"
                data-testid="pdf-pan-mode-badge"
                data-pan-mode={isPanMode ? 'persistent' : 'temporary'}
                style={{ position: 'absolute', right: '0.75rem', bottom: '0.75rem', zIndex: 6 }}
                className="text-foreground text-ql-11 border-border bg-surface pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium shadow-[var(--surface-shadow)]"
              >
                <Hand className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{tt(isPanMode ? 'pdf_pan_mode_active' : 'pdf_space_pan_active')}</span>
                <span className="text-muted">
                  ({tt(isPanMode ? 'pdf_pan_mode_exit_hint' : 'pdf_space_pan_hint')})
                </span>
              </div>
            )}

            {contextMenu && (
              <ContextMenu
                x={contextMenu.x}
                y={contextMenu.y}
                items={menuItems}
                onClose={handleCloseContextMenu}
              />
            )}
          </div>
        </div>

        {/* AI Draft Dock yuvası: sahnenin üzerine binen, akış dışı bir katman.
            Açılıp kapanması PDF'in ölçüsünü değiştirmez. */}
        <PdfDraftSlot />
      </div>

      {selectionMenu.menu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div ref={selectionMenuRef}>
            <PdfSelectionMenu
              top={selectionMenu.menu.position.top}
              left={selectionMenu.menu.position.left}
              feedback={selectionMenu.feedback}
              isScrolling={selectionMenu.isScrolling}
              onSendToAi={selectionMenu.handleSendDirect}
              onAddToDraft={selectionMenu.handleAddToDraft}
            />
          </div>,
          document.body
        )}
    </div>
  )
}

export default memo(PdfViewerDocument)
