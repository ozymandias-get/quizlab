import type { PdfFile } from '@shared-core/types'

import { PDF_ZOOM_MAX_SCALE, PDF_ZOOM_MIN_SCALE } from '@features/pdf/constants/pdfZoom'

import { MenuItem, MenuSurface } from '@app/components/ui/menu'
import { cn } from '@shared/lib/uiUtils'
import { IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { ToggleButton, Toolbar } from '@heroui/react'
import {
  ArrowsClockwise,
  DotsThree,
  Hand,
  MagnifyingGlassMinus as ZoomOutIcon,
  MagnifyingGlassPlus as ZoomInIcon,
  Rows,
  SidebarSimple,
  Square
} from '@phosphor-icons/react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'

import { pdfDocumentId } from '../hooks/pdfDocumentIdentity'
import { usePdfSearchStore } from '../hooks/usePdfSearchStore'
import PdfPageNav from './PdfPageNav'
import PdfSearchBar from './PdfSearchBar'
import PdfZoomControls, { type CurrentScaleComponent, type ZoomComponent } from './PdfZoomControls'

/* Idle treatment for one-shot viewer actions (reload, more tools). */
const TOGGLE_IDLE =
  'border border-transparent text-muted hover:border-focus/30 hover:bg-default-hover hover:text-foreground'

type MenuVertical = 'top' | 'bottom'
type MenuHorizontal = 'left' | 'right'

/** Gap between the compact menu and its trigger, in pixels. */
const MENU_GAP = 8

/**
 * The search store is shared by every mounted toolbar (workspace + focus
 * overlay overlap during the focus transition). Only the last toolbar leaving
 * may reset it, or the exiting copy would close the surviving viewer's search.
 */
let mountedToolbarCount = 0

interface PdfToolbarProps {
  pdfFile: PdfFile | null
  panMode: boolean
  onTogglePanMode: () => void
  currentPage: number
  totalPages: number
  onPreviousPage: () => void
  onNextPage: () => void
  onJumpToPage: (page: number) => void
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
  panMode,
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
  thumbnailRailOpen = false,
  onToggleThumbnailRail,
  wheelPageTurnEnabled = true,
  onToggleWheelPageTurn
}: PdfToolbarProps) {
  const { t } = useTranslation()
  const documentId = pdfDocumentId(pdfFile)
  const storeSearchOpen = usePdfSearchStore((s) => s.isOpen)
  const storeSearchKeyword = usePdfSearchStore((s) => s.keyword)
  const caseSensitive = usePdfSearchStore((s) => s.caseSensitive)
  const wholeWord = usePdfSearchStore((s) => s.wholeWord)
  const toggleCaseSensitive = usePdfSearchStore((s) => s.toggleCaseSensitive)
  const toggleWholeWord = usePdfSearchStore((s) => s.toggleWholeWord)
  const searchOwnerId = usePdfSearchStore((s) => s.ownerId)
  const openSearch = usePdfSearchStore((s) => s.open)
  const setSearchKeyword = usePdfSearchStore((s) => s.setKeyword)
  const resetSearch = usePdfSearchStore((s) => s.reset)
  const resetSearchForOwner = usePdfSearchStore((s) => s.resetOwner)
  // A viewer only mirrors the shared query while it belongs to its document.
  // `null` means the bar was opened without a document yet.
  const ownsSearch = searchOwnerId === null || searchOwnerId === documentId
  const isSearchOpen = storeSearchOpen && ownsSearch
  const searchKeyword = ownsSearch ? storeSearchKeyword : ''
  const searchKeywordRef = useRef(searchKeyword)
  searchKeywordRef.current = searchKeyword
  const searchOptionsRef = useRef({ caseSensitive, wholeWord })
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [isCompactMenuOpen, setIsCompactMenuOpen] = useState(false)
  const [compactMenuVertical, setCompactMenuVertical] = useState<MenuVertical>('top')
  const [compactMenuHorizontal, setCompactMenuHorizontal] = useState<MenuHorizontal>('left')
  const [isNarrowToolbar, setIsNarrowToolbar] = useState(false)
  const compactMenuRef = useRef<HTMLDivElement>(null)
  const compactMenuTriggerRef = useRef<HTMLButtonElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = toolbarRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width =
        entries[0]?.contentBoxSize?.[0]?.inlineSize ?? entries[0]?.contentRect?.width ?? 0
      if (width > 0) setIsNarrowToolbar(width < 420)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const closeCompactMenu = useCallback((returnFocus = false) => {
    setIsCompactMenuOpen(false)
    if (returnFocus) compactMenuTriggerRef.current?.focus()
  }, [])

  // WAI-ARIA menu button: focus moves to the first item on open and returns to
  // the trigger on Escape/selection; outside clicks just dismiss.
  useEffect(() => {
    if (!isCompactMenuOpen) return
    const menu = compactMenuRef.current?.querySelector<HTMLElement>('[role="menu"]')
    menu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()

    // Keep the menu inside the visible toolbar band: prefer opening upward,
    // but flip below the trigger (and to the other edge horizontally) when the
    // available space is too small. jsdom reports zero sizes, in which case the
    // defaults stay in place.
    const trigger = compactMenuTriggerRef.current
    if (trigger && menu) {
      const triggerRect = trigger.getBoundingClientRect()
      const menuRect = menu.getBoundingClientRect()
      const spaceAbove = triggerRect.top
      const spaceBelow = window.innerHeight - triggerRect.bottom
      const nextVertical: MenuVertical =
        spaceAbove >= menuRect.height + MENU_GAP || spaceAbove > spaceBelow ? 'top' : 'bottom'

      // The menu is left-aligned by default. Flip it to the right edge of the
      // trigger only when the left-aligned box would cross the right edge of the
      // window: the trigger sits near the *left* edge in this toolbar, so a
      // right-aligned menu would hang off-screen instead of fixing anything.
      const spaceToRight = window.innerWidth - triggerRect.left
      const overflowsRight = menuRect.width > 0 && spaceToRight < menuRect.width + MENU_GAP
      const canFlipLeft = triggerRect.right - menuRect.width - MENU_GAP >= 0
      setCompactMenuVertical(nextVertical)
      setCompactMenuHorizontal(overflowsRight && canFlipLeft ? 'right' : 'left')
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!compactMenuRef.current?.contains(event.target as Node)) {
        closeCompactMenu()
      }
    }
    // Escape is handled only by the menu's React handler. A second document
    // listener would let the same key also close the surrounding layer.
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [closeCompactMenu, isCompactMenuOpen])

  const handleCompactMenuKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeCompactMenu(true)
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const items = [
        ...(compactMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
      ]
      if (items.length === 0) return
      event.preventDefault()
      const currentIndex = items.indexOf(document.activeElement as HTMLElement)
      if (event.key === 'Home') {
        items[0].focus()
      } else if (event.key === 'End') {
        items[items.length - 1].focus()
      } else {
        const delta = event.key === 'ArrowDown' ? 1 : -1
        const nextIndex = (currentIndex + delta + items.length) % items.length
        items[nextIndex].focus()
      }
    },
    [closeCompactMenu]
  )

  // The document identity is the same value the viewer uses for page edits:
  // path alone misses a reopened file whose stream/content changed.
  const documentIdRef = useRef(documentId)
  useEffect(() => {
    if (documentId === documentIdRef.current) return
    const previousDocumentId = documentIdRef.current
    documentIdRef.current = documentId
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current)
      searchDebounceRef.current = null
    }
    resetSearchForOwner(previousDocumentId)
    clearHighlights()
  }, [documentId, resetSearchForOwner, clearHighlights])

  useEffect(() => {
    mountedToolbarCount += 1
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current)
      }
      mountedToolbarCount -= 1
      // Search is document-scoped state in a module store; without this close
      // a reopened viewer inherited the previous document's open search bar.
      // Wait for the last viewer: LeftPanel and FocusOverlay can overlap.
      if (mountedToolbarCount === 0) resetSearch()
    }
  }, [resetSearch])

  const scheduleHighlight = useCallback(
    (keyword: string) => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current)
      }
      searchDebounceRef.current = setTimeout(() => {
        if (keyword.trim()) {
          highlight(keyword, { caseSensitive, wholeWord })
        } else {
          clearHighlights()
        }
      }, 300)
    },
    [caseSensitive, clearHighlights, highlight, wholeWord]
  )

  const handleSearch = useCallback(() => {
    const keyword = searchKeywordRef.current
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current)
      searchDebounceRef.current = null
    }
    if (keyword.trim()) {
      highlight(keyword, { caseSensitive, wholeWord })
    }
  }, [caseSensitive, highlight, wholeWord])

  // Toggling Aa / whole-word has to re-measure immediately; waiting for the
  // next keystroke made the button look broken.
  useEffect(() => {
    const previous = searchOptionsRef.current
    if (previous.caseSensitive === caseSensitive && previous.wholeWord === wholeWord) return
    searchOptionsRef.current = { caseSensitive, wholeWord }
    const currentKeyword = searchKeywordRef.current
    if (!currentKeyword.trim()) return
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current)
      searchDebounceRef.current = null
    }
    highlight(currentKeyword, { caseSensitive, wholeWord })
  }, [caseSensitive, wholeWord, highlight])

  const handleClearSearch = useCallback(() => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current)
      searchDebounceRef.current = null
    }
    resetSearchForOwner(documentId)
    clearHighlights()
  }, [resetSearchForOwner, documentId, clearHighlights])

  const handleOpenSearch = useCallback(() => openSearch(documentId), [openSearch, documentId])

  const handleKeywordChange = useCallback(
    (keyword: string) => {
      setSearchKeyword(keyword, documentId)
      // Emptying the field is an explicit clear, not an edit to debounce: the
      // highlights must disappear with the text (same as the panel's X).
      if (!keyword) {
        if (searchDebounceRef.current) {
          clearTimeout(searchDebounceRef.current)
          searchDebounceRef.current = null
        }
        clearHighlights()
        return
      }
      scheduleHighlight(keyword)
    },
    [clearHighlights, documentId, scheduleHighlight, setSearchKeyword]
  )

  return (
    <div
      ref={toolbarRef}

      // AI dock artık görüntüleme alanının üzerine binen yüzen bir kart; bu
      // satır onun altında kendi bandı olarak kalır. Yüzey yine de kendi daha
      // açık tonunu (`bg-surface`) korur: iki yüzey bitişik olduğunda bile tek
      // kart gibi okunmamalı, aralarında kalan hava ikisini ayırır. Araç çubuğunun
      // içindeki kontrollerin görünümü değişmemiştir.
      className="border-border bg-surface @container relative flex w-full shrink-0 items-center justify-between gap-2 border-b px-2 py-2 select-none sm:gap-3 sm:px-4"
    >
      {/* Secondary controls yield first on narrow toolbars; page navigation,
          zoom and search stay reachable. Container queries follow the viewer
          width, not the app window, so the compact layout also applies when
          the reader sits in a narrow split pane. */}
      <div
        className={cn(
          'relative flex min-w-0 shrink-0 items-center gap-2',
          // While searching in a narrow panel, give the query the row instead
          // of competing with the secondary tool buttons.
          isSearchOpen && isNarrowToolbar && 'hidden'
        )}
      >
        <Toolbar
          aria-label={t('pdf_toolbar_label')}
          className="border-border bg-surface-secondary flex min-w-0 items-center gap-0.5 rounded-lg border p-0.5 @max-[560px]:hidden"
        >
          {onToggleThumbnailRail && (
            <WithTooltip label={t('pdf_thumbnails')}>
              <ToggleButton
                isIconOnly
                size="sm"
                variant={thumbnailRailOpen ? 'default' : 'ghost'}
                isSelected={thumbnailRailOpen}
                onChange={() => onToggleThumbnailRail()}
                aria-label={t('pdf_thumbnails')}
                className="text-muted hover:text-foreground data-[selected=true]:bg-surface-tertiary data-[selected=true]:text-foreground inline-flex size-7 items-center justify-center rounded-md p-0 md:size-7 [&>svg]:m-0"
                data-testid="pdf-thumbnails-toggle"
              >
                <SidebarSimple className="size-3.5" aria-hidden="true" />
              </ToggleButton>
            </WithTooltip>
          )}
          {onToggleWheelPageTurn && (
            <WithTooltip label={wheelPageTurnEnabled ? t('pdf_page_mode') : t('pdf_flow_mode')}>
              <ToggleButton
                isIconOnly
                size="sm"
                variant="ghost"
                isSelected={wheelPageTurnEnabled}
                onChange={() => onToggleWheelPageTurn()}
                aria-label={wheelPageTurnEnabled ? t('pdf_page_mode') : t('pdf_flow_mode')}
                className="text-muted hover:text-foreground data-[selected=true]:bg-surface-tertiary data-[selected=true]:text-foreground inline-flex size-7 items-center justify-center rounded-md p-0 md:size-7 [&>svg]:m-0"
                data-testid="pdf-wheel-mode-toggle"
              >
                {wheelPageTurnEnabled ? (
                  <Square className="size-3.5" aria-hidden="true" />
                ) : (
                  <Rows className="size-3.5" aria-hidden="true" />
                )}
              </ToggleButton>
            </WithTooltip>
          )}
          <WithTooltip label={t('pdf_pan_mode')}>
            <ToggleButton
              isIconOnly
              size="sm"
              variant={panMode ? 'default' : 'ghost'}
              isSelected={panMode}
              onChange={() => onTogglePanMode()}
              aria-label={t('pdf_pan_mode')}
              className="text-muted hover:text-foreground data-[selected=true]:bg-surface-tertiary data-[selected=true]:text-foreground inline-flex size-7 items-center justify-center rounded-md p-0 md:size-7 [&>svg]:m-0"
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
                className={cn(TOGGLE_IDLE, 'motion-normal transition-colors')}
                data-testid="pdf-toolbar-reload"
              >
                <ArrowsClockwise className="size-3.5" aria-hidden="true" />
              </IconButton>
            </WithTooltip>
          )}
        </Toolbar>

        {/* Narrow viewers keep the secondary tools in a menu instead of
            dropping them: page navigation, zoom and search remain inline. */}
        <div ref={compactMenuRef} className="relative @min-[560px]:hidden">
          <WithTooltip label={t('pdf_more_tools')}>
            <IconButton
              ref={compactMenuTriggerRef}
              type="button"
              variant="ghost"
              size="compact"
              onClick={() => setIsCompactMenuOpen((open) => !open)}
              aria-label={t('pdf_more_tools')}
              aria-haspopup="menu"
              aria-expanded={isCompactMenuOpen}
              className={cn(TOGGLE_IDLE, 'motion-normal transition-colors')}
              data-testid="pdf-toolbar-more"
            >
              <DotsThree className="size-3.5" aria-hidden="true" />
            </IconButton>
          </WithTooltip>
          {isCompactMenuOpen && (
            <MenuSurface
              className={cn(
                'z-dropdown absolute w-48',
                compactMenuVertical === 'top' ? 'bottom-full mb-2' : 'top-full mt-2',
                compactMenuHorizontal === 'left' ? 'left-0' : 'right-0'
              )}
              onKeyDown={handleCompactMenuKeyDown}
            >
              {onToggleThumbnailRail && (
                <MenuItem
                  icon={<SidebarSimple />}
                  aria-pressed={thumbnailRailOpen}
                  onClick={() => {
                    onToggleThumbnailRail()
                    closeCompactMenu(true)
                  }}
                >
                  {t('pdf_thumbnails')}
                </MenuItem>
              )}
              {onToggleWheelPageTurn && (
                <MenuItem
                  icon={wheelPageTurnEnabled ? <Square /> : <Rows />}
                  aria-pressed={wheelPageTurnEnabled}
                  onClick={() => {
                    onToggleWheelPageTurn()
                    closeCompactMenu(true)
                  }}
                >
                  {wheelPageTurnEnabled ? t('pdf_page_mode') : t('pdf_flow_mode')}
                </MenuItem>
              )}
              <MenuItem
                icon={<Hand />}
                aria-pressed={panMode}
                onClick={() => {
                  onTogglePanMode()
                  closeCompactMenu(true)
                }}
              >
                {t('pdf_pan_mode')}
              </MenuItem>
              {onReload && (
                <MenuItem
                  icon={<ArrowsClockwise />}
                  onClick={() => {
                    onReload()
                    closeCompactMenu(true)
                  }}
                >
                  {t('ctx_reload')}
                </MenuItem>
              )}
              {/* Below 420px the inline zoom group is hidden so search keeps
                  usable width; the same actions stay reachable here. */}
              {isNarrowToolbar && (
                <ZoomOut>
                  {(zoomProps) => {
                    const atMin =
                      typeof zoomProps.scale === 'number' &&
                      zoomProps.scale <= PDF_ZOOM_MIN_SCALE + 1e-6
                    return (
                      <MenuItem
                        icon={<ZoomOutIcon />}
                        disabled={atMin}
                        onClick={() => {
                          if (atMin) return
                          zoomProps.onClick()
                          closeCompactMenu(true)
                        }}
                      >
                        {atMin ? t('zoom_min_reached') : t('zoom_out')}
                      </MenuItem>
                    )
                  }}
                </ZoomOut>
              )}
              {isNarrowToolbar && (
                <ZoomIn>
                  {(zoomProps) => {
                    const atMax =
                      typeof zoomProps.scale === 'number' &&
                      zoomProps.scale >= PDF_ZOOM_MAX_SCALE - 1e-6
                    return (
                      <MenuItem
                        icon={<ZoomInIcon />}
                        disabled={atMax}
                        onClick={() => {
                          if (atMax) return
                          zoomProps.onClick()
                          closeCompactMenu(true)
                        }}
                      >
                        {atMax ? t('zoom_max_reached') : t('zoom_in')}
                      </MenuItem>
                    )
                  }}
                </ZoomIn>
              )}
              {isNarrowToolbar && (
                <CurrentScale>
                  {(scaleProps) => (
                    <>
                      <div role="separator" className="bg-default mx-1.5 my-1 h-px" />
                      {[50, 100, 150].map((preset) => (
                        <MenuItem
                          key={preset}
                          onClick={() => {
                            scaleProps.zoomTo?.(preset / 100)
                            closeCompactMenu(true)
                          }}
                        >
                          {preset}%
                        </MenuItem>
                      ))}
                      <MenuItem
                        onClick={() => {
                          scaleProps.fitWidth?.()
                          closeCompactMenu(true)
                        }}
                      >
                        {t('fit_width')}
                      </MenuItem>
                      <MenuItem
                        onClick={() => {
                          scaleProps.fitPage?.()
                          closeCompactMenu(true)
                        }}
                      >
                        {t('fit_page')}
                      </MenuItem>
                    </>
                  )}
                </CurrentScale>
              )}
            </MenuSurface>
          )}
        </div>
      </div>

      <div aria-hidden className="bg-default mx-0.5 hidden h-5 w-px shrink-0 sm:block" />

      <div className="mx-1 flex min-w-0 flex-1 items-center justify-center sm:mx-2">
        <PdfSearchBar
          isOpen={isSearchOpen}
          onToggle={handleOpenSearch}
          keyword={searchKeyword}
          onKeywordChange={handleKeywordChange}
          onSearch={handleSearch}
          onClear={handleClearSearch}
          matchCount={matchCount}
          fileName={pdfFile?.name}
          caseSensitive={caseSensitive}
          wholeWord={wholeWord}
          onToggleCaseSensitive={toggleCaseSensitive}
          onToggleWholeWord={toggleWholeWord}
        />
      </div>

      <div aria-hidden className="bg-default mx-0.5 hidden h-5 w-px shrink-0 sm:block" />

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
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
              const pct = Math.round(props.scale * 100)
              const label = t('zoom_level', { value: pct }) || `${pct}%`
              return (
                <span
                  className="text-ql-10 text-foreground border-border bg-surface min-w-[36px] rounded-full border px-1.5 py-0.5 text-center font-medium tabular-nums select-none"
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
