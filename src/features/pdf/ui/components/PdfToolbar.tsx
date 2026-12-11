import type { PdfFile } from '@shared-core/types'

import { pdfDocumentId } from '@shared/lib/pdfDocumentIdentity'
import { cn } from '@shared/lib/uiUtils'
import { IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { ToggleButton, Toolbar } from '@heroui/react'
import { Hand, PanelLeft, RefreshCw, Rows3, Square } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { pdfZoomPercent } from '../../constants/pdfZoom'
import { usePdfSearchStore } from '../hooks/usePdfSearchStore'
import PdfPageNav, { type PdfPageNavigationProps } from './PdfPageNav'
import PdfSearchBar from './PdfSearchBar'
import PdfToolbarCompactMenu, { PDF_TOOLBAR_IDLE_CLASS } from './PdfToolbarCompactMenu'
import PdfZoomControls, { type CurrentScaleComponent, type ZoomComponent } from './PdfZoomControls'
import { getResizeObserverInlineSize } from './usePdfViewerLayout'

/**
 * The search store is shared by every mounted toolbar (workspace + focus
 * overlay overlap during the focus transition). Only the last toolbar leaving
 * may reset it, or the exiting copy would close the surviving viewer's search.
 */
let mountedToolbarCount = 0

/** Icon-only toggle shared by the thumbnail and pan buttons. */
const PDF_TOOLBAR_TOGGLE_CLASS =
  'text-muted hover:bg-surface-secondary hover:text-foreground data-[selected=true]:bg-surface-tertiary data-[selected=true]:text-foreground inline-flex size-7 items-center justify-center rounded-md p-0 transition-colors md:size-7 [&>svg]:m-0'

/** Quiet mode-switch toggle (page vs. flow) that avoids a permanent active box in its default state. */
const PDF_TOOLBAR_MODE_CLASS =
  'text-muted hover:bg-surface-secondary hover:text-foreground inline-flex size-7 items-center justify-center rounded-md p-0 transition-colors md:size-7 [&>svg]:m-0'

interface PdfToolbarProps extends PdfPageNavigationProps {
  pdfFile: PdfFile | null
  panMode: boolean
  onTogglePanMode: () => void
  highlight: (keyword: string, options?: { caseSensitive?: boolean; wholeWord?: boolean }) => void
  clearHighlights: () => void
  /** Matches painted by the renderer for the current query; `0` when unknown. */
  matchCount?: number
  ZoomIn: ZoomComponent
  ZoomOut: ZoomComponent
  CurrentScale: CurrentScaleComponent
  onReload?: () => void
  /** Page thumbnail rail visibility (sidebar toggle in the left group). */
  thumbnailRailOpen?: boolean
  onToggleThumbnailRail?: () => void
  /** True = wheel turns pages; false = wheel scrolls the current page. */
  wheelPageTurnEnabled?: boolean
  onToggleWheelPageTurn?: () => void
}

/**
 * Sade alt araç çubuğu: sayfa gezinme + zoom + arama + pan + reload.
 *
 * Yeni ikili seçim menüsü (AI'ye Gönder / Taslağa Ekle) ile işlevi tekrar eden
 * AI gönderme ve alan/görsel seçme kontrolleri kaldırıldı. Bunlar artık seçim
 * akışı ve sağ tık menüsü üzerinden yapılır. İş mantığı silinmedi — yalnızca
 * gereksiz UI girişleri temizlendi; sağ tık menüsü ve bağımsız işlevler korunur.
 * Tam sayfa metin/görsel keşfedilebilirliği sağ tık menüsündedir.
 */
function PdfToolbar({
  pdfFile,
  panMode: isPanMode,
  onTogglePanMode,
  currentPage,
  totalPages,
  onPreviousPage,
  onNextPage,
  onJumpToPage,
  highlight,
  clearHighlights,
  matchCount = 0,
  ZoomIn,
  ZoomOut,
  CurrentScale,
  onReload,
  thumbnailRailOpen: isThumbnailRailOpen = false,
  onToggleThumbnailRail,
  wheelPageTurnEnabled: isWheelPageTurnEnabled = true,
  onToggleWheelPageTurn
}: PdfToolbarProps) {
  const { t } = useTranslation()
  const documentId = pdfDocumentId(pdfFile)
  const isStoreSearchOpen = usePdfSearchStore((s) => s.isOpen)
  const storeSearchKeyword = usePdfSearchStore((s) => s.keyword)
  const isCaseSensitive = usePdfSearchStore((s) => s.caseSensitive)
  const isWholeWord = usePdfSearchStore((s) => s.wholeWord)
  const toggleCaseSensitive = usePdfSearchStore((s) => s.toggleCaseSensitive)
  const toggleWholeWord = usePdfSearchStore((s) => s.toggleWholeWord)
  const searchOwnerId = usePdfSearchStore((s) => s.ownerId)
  const openSearch = usePdfSearchStore((s) => s.open)
  const setSearchKeyword = usePdfSearchStore((s) => s.setKeyword)
  const resetSearch = usePdfSearchStore((s) => s.reset)
  const resetSearchForOwner = usePdfSearchStore((s) => s.resetOwner)
  // A viewer only mirrors the shared query while it belongs to its document.
  // `null` means the bar was opened without a document yet.
  const canMirrorSearch = searchOwnerId === null || searchOwnerId === documentId
  const isSearchOpen = isStoreSearchOpen && canMirrorSearch
  const searchKeyword = canMirrorSearch ? storeSearchKeyword : ''
  const searchKeywordRef = useRef(searchKeyword)
  searchKeywordRef.current = searchKeyword
  const searchOptionsRef = useRef({ caseSensitive: isCaseSensitive, wholeWord: isWholeWord })
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelPendingSearchHighlight = useCallback(() => {
    if (!searchDebounceRef.current) return
    clearTimeout(searchDebounceRef.current)
    searchDebounceRef.current = null
  }, [])
  const [isNarrowToolbar, setIsNarrowToolbar] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = toolbarRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = getResizeObserverInlineSize(entries)
      if (width > 0) setIsNarrowToolbar(width < 420)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // The document identity is the same value the viewer uses for page edits:
  // path alone misses a reopened file whose stream/content changed.
  const documentIdRef = useRef(documentId)
  useEffect(() => {
    if (documentId === documentIdRef.current) return
    const previousDocumentId = documentIdRef.current
    documentIdRef.current = documentId
    cancelPendingSearchHighlight()
    resetSearchForOwner(previousDocumentId)
    clearHighlights()
  }, [documentId, resetSearchForOwner, clearHighlights, cancelPendingSearchHighlight])

  useEffect(() => {
    mountedToolbarCount += 1
    return () => {
      cancelPendingSearchHighlight()
      mountedToolbarCount -= 1
      // Search is document-scoped state in a module store; without this close
      // a reopened viewer inherited the previous document's open search bar.
      // Wait for the last viewer: LeftPanel and FocusOverlay can overlap.
      if (mountedToolbarCount === 0) resetSearch()
    }
  }, [resetSearch, cancelPendingSearchHighlight])

  const scheduleHighlight = useCallback(
    (keyword: string) => {
      cancelPendingSearchHighlight()
      searchDebounceRef.current = setTimeout(() => {
        if (keyword.trim()) {
          highlight(keyword, { caseSensitive: isCaseSensitive, wholeWord: isWholeWord })
        } else {
          clearHighlights()
        }
      }, 300)
    },
    [isCaseSensitive, clearHighlights, highlight, isWholeWord, cancelPendingSearchHighlight]
  )

  const handleSearch = useCallback(() => {
    const keyword = searchKeywordRef.current
    cancelPendingSearchHighlight()
    if (keyword.trim()) {
      highlight(keyword, { caseSensitive: isCaseSensitive, wholeWord: isWholeWord })
    }
  }, [isCaseSensitive, highlight, isWholeWord, cancelPendingSearchHighlight])

  // Toggling Aa / whole-word has to re-measure immediately; waiting for the
  // next keystroke made the button look broken.
  useEffect(() => {
    const previous = searchOptionsRef.current
    if (previous.caseSensitive === isCaseSensitive && previous.wholeWord === isWholeWord) return
    searchOptionsRef.current = { caseSensitive: isCaseSensitive, wholeWord: isWholeWord }
    const currentKeyword = searchKeywordRef.current
    if (!currentKeyword.trim()) return
    cancelPendingSearchHighlight()
    highlight(currentKeyword, { caseSensitive: isCaseSensitive, wholeWord: isWholeWord })
  }, [isCaseSensitive, isWholeWord, highlight, cancelPendingSearchHighlight])

  const handleClearSearch = useCallback(() => {
    cancelPendingSearchHighlight()
    resetSearchForOwner(documentId)
    clearHighlights()
  }, [resetSearchForOwner, documentId, clearHighlights, cancelPendingSearchHighlight])

  const handleOpenSearch = useCallback(() => openSearch(documentId), [openSearch, documentId])

  const handleKeywordChange = useCallback(
    (keyword: string) => {
      setSearchKeyword(keyword, documentId)
      // Emptying the field is an explicit clear, not an edit to debounce: the
      // highlights must disappear with the text (same as the panel's X).
      if (!keyword) {
        cancelPendingSearchHighlight()
        clearHighlights()
        return
      }
      scheduleHighlight(keyword)
    },
    [clearHighlights, documentId, scheduleHighlight, setSearchKeyword, cancelPendingSearchHighlight]
  )

  return (
    <div
      ref={toolbarRef}

      // AI dock artık görüntüleme alanının üzerine binen yüzen bir kart; bu
      // satır onun altında kendi bandı olarak kalır. Yüzey yine de kendi daha
      // açık tonunu (`bg-surface`) korur: iki yüzey bitişik olduğunda bile tek
      // kart gibi okunmamalı, aralarında kalan hava ikisini ayırır. Araç çubuğunun
      // içindeki kontrollerin görünümü değişmemiştir.
      className="border-border/80 bg-surface @container relative flex h-11 w-full shrink-0 items-center justify-between gap-2 border-b px-2.5 select-none sm:gap-3 sm:px-3"
    >
      {/* Secondary controls yield first on narrow toolbars; page navigation,
          zoom and search stay reachable. Container queries follow the viewer
          width, not the app window, so the compact layout also applies when
          the reader sits in a narrow split pane. */}
      <div
        className={cn(
          'relative flex min-w-0 shrink-0 items-center gap-1',
          // While searching in a narrow panel, give the query the row instead
          // of competing with the secondary tool buttons.
          isSearchOpen && isNarrowToolbar && 'hidden'
        )}
      >
        <Toolbar
          aria-label={t('pdf_toolbar_label')}
          className="flex min-w-0 items-center gap-0.5 @max-[560px]:hidden"
        >
          {onToggleThumbnailRail && (
            <WithTooltip label={t('pdf_thumbnails')}>
              <ToggleButton
                isIconOnly
                size="sm"
                variant={isThumbnailRailOpen ? 'default' : 'ghost'}
                isSelected={isThumbnailRailOpen}
                onChange={() => onToggleThumbnailRail()}
                aria-label={t('pdf_thumbnails')}
                className={PDF_TOOLBAR_TOGGLE_CLASS}
                data-testid="pdf-thumbnails-toggle"
              >
                <PanelLeft className="size-3.5" aria-hidden="true" />
              </ToggleButton>
            </WithTooltip>
          )}
          {onToggleWheelPageTurn && (
            <WithTooltip label={isWheelPageTurnEnabled ? t('pdf_page_mode') : t('pdf_flow_mode')}>
              <ToggleButton
                isIconOnly
                size="sm"
                variant="ghost"
                isSelected={isWheelPageTurnEnabled}
                onChange={() => onToggleWheelPageTurn()}
                aria-label={isWheelPageTurnEnabled ? t('pdf_page_mode') : t('pdf_flow_mode')}
                className={PDF_TOOLBAR_MODE_CLASS}
                data-testid="pdf-wheel-mode-toggle"
              >
                {isWheelPageTurnEnabled ? (
                  <Square className="size-3.5" aria-hidden="true" />
                ) : (
                  <Rows3 className="size-3.5" aria-hidden="true" />
                )}
              </ToggleButton>
            </WithTooltip>
          )}
          <WithTooltip label={t('pdf_pan_mode')}>
            <ToggleButton
              isIconOnly
              size="sm"
              variant={isPanMode ? 'default' : 'ghost'}
              isSelected={isPanMode}
              onChange={() => onTogglePanMode()}
              aria-label={t('pdf_pan_mode')}
              className={PDF_TOOLBAR_TOGGLE_CLASS}
              data-testid="pan-mode-button"
            >
              <Hand className="size-3.5" aria-hidden="true" />
            </ToggleButton>
          </WithTooltip>
          {onReload && (
            <WithTooltip label={t('ctx_reload')}>
              <IconButton
                type="button"
                variant="ghost"
                size="compact"
                onClick={onReload}
                aria-label={t('ctx_reload')}
                className={cn(PDF_TOOLBAR_IDLE_CLASS, 'motion-normal transition-colors')}
                data-testid="pdf-toolbar-reload"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
              </IconButton>
            </WithTooltip>
          )}
        </Toolbar>

        {/* Narrow viewers keep the secondary tools in a menu instead of
            dropping them: page navigation, zoom and search remain inline. */}
        <PdfToolbarCompactMenu
          thumbnailRailOpen={isThumbnailRailOpen}
          onToggleThumbnailRail={onToggleThumbnailRail}
          wheelPageTurnEnabled={isWheelPageTurnEnabled}
          onToggleWheelPageTurn={onToggleWheelPageTurn}
          panMode={isPanMode}
          onTogglePanMode={onTogglePanMode}
          onReload={onReload}
          isNarrowToolbar={isNarrowToolbar}
          ZoomIn={ZoomIn}
          ZoomOut={ZoomOut}
          CurrentScale={CurrentScale}
        />
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-center">
        <PdfSearchBar
          isOpen={isSearchOpen}
          onToggle={handleOpenSearch}
          keyword={searchKeyword}
          onKeywordChange={handleKeywordChange}
          onSearch={handleSearch}
          onClear={handleClearSearch}
          matchCount={matchCount}
          caseSensitive={isCaseSensitive}
          wholeWord={isWholeWord}
          onToggleCaseSensitive={toggleCaseSensitive}
          onToggleWholeWord={toggleWholeWord}
        />
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {!(isSearchOpen && isNarrowToolbar) && (
          <PdfPageNav
            currentPage={currentPage}
            totalPages={totalPages}
            documentId={documentId}
            onPreviousPage={onPreviousPage}
            onNextPage={onNextPage}
            onJumpToPage={onJumpToPage}
          />
        )}
        {isNarrowToolbar ? (
          // Keep the current scale visible while the zoom buttons move into
          // the compact menu; losing the readout forced a menu visit just to
          // check the scale.
          <CurrentScale>
            {(props: { scale: number }) => {
              const pct = pdfZoomPercent(props.scale)
              const label = t('zoom_level', { value: pct })
              return (
                <span
                  className="text-ql-11 text-foreground border-border/80 bg-surface-secondary/70 inline-flex h-7 min-w-[40px] items-center justify-center rounded-md border px-1.5 text-center font-medium tabular-nums select-none"
                  aria-label={label}
                >
                  {pct}%
                </span>
              )
            }}
          </CurrentScale>
        ) : (
          <PdfZoomControls ZoomIn={ZoomIn} ZoomOut={ZoomOut} CurrentScale={CurrentScale} />
        )}
      </div>
    </div>
  )
}

export default memo(PdfToolbar)
