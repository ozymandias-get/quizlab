import { PDF_ZOOM_MAX_SCALE, PDF_ZOOM_MIN_SCALE } from '@features/pdf/constants/pdfZoom'

import { MenuItem, MenuSurface } from '@app/components/ui/menu'
import { cn } from '@shared/lib/uiUtils'
import { IconButton, WithTooltip } from '@shared/ui/components/primitives'

import {
  Hand,
  MoreHorizontal,
  PanelLeft,
  RefreshCw,
  Rows3,
  Square,
  ZoomIn as ZoomInIcon,
  ZoomOut as ZoomOutIcon
} from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'

import type { CurrentScaleComponent, ZoomComponent } from './PdfZoomControls'

export const PDF_TOOLBAR_IDLE_CLASS =
  'border border-transparent text-muted hover:border-focus/30 hover:bg-default-hover hover:text-foreground'

type MenuVertical = 'top' | 'bottom'
type MenuHorizontal = 'left' | 'right'

/** Gap between the compact menu and its trigger, in pixels. */
const MENU_GAP = 8

interface PdfToolbarCompactMenuProps {
  thumbnailRailOpen: boolean
  onToggleThumbnailRail?: () => void
  wheelPageTurnEnabled: boolean
  onToggleWheelPageTurn?: () => void
  panMode: boolean
  onTogglePanMode: () => void
  onReload?: () => void
  isNarrowToolbar: boolean
  ZoomIn: ZoomComponent
  ZoomOut: ZoomComponent
  CurrentScale: CurrentScaleComponent
}

/**
 * The narrow-toolbar overflow menu.
 *
 * Below ~560 px the secondary controls move here instead of disappearing:
 * page navigation, zoom and search stay inline. The trigger, positioning and
 * keyboard behaviour live together so the parent toolbar is only a layout.
 */
function PdfToolbarCompactMenu({
  thumbnailRailOpen,
  onToggleThumbnailRail,
  wheelPageTurnEnabled,
  onToggleWheelPageTurn,
  panMode,
  onTogglePanMode,
  onReload,
  isNarrowToolbar,
  ZoomIn,
  ZoomOut,
  CurrentScale
}: PdfToolbarCompactMenuProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [vertical, setVertical] = useState<MenuVertical>('top')
  const [horizontal, setHorizontal] = useState<MenuHorizontal>('left')
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const close = useCallback((returnFocus = false) => {
    setIsOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }, [])

  // WAI-ARIA menu button: focus moves to the first item on open and returns to
  // the trigger on Escape/selection; outside clicks just dismiss.
  useEffect(() => {
    if (!isOpen) return
    const menu = menuRef.current?.querySelector<HTMLElement>('[role="menu"]')
    menu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()

    // Keep the menu inside the visible toolbar band: prefer opening upward,
    // but flip below the trigger (and to the other edge horizontally) when the
    // available space is too small. jsdom reports zero sizes, in which case the
    // defaults stay in place.
    const trigger = triggerRef.current
    if (trigger && menu) {
      const triggerRect = trigger.getBoundingClientRect()
      const menuRect = menu.getBoundingClientRect()
      const spaceAbove = triggerRect.top
      const spaceBelow = window.innerHeight - triggerRect.bottom
      const nextVertical: MenuVertical =
        spaceAbove >= menuRect.height + MENU_GAP || spaceAbove > spaceBelow ? 'top' : 'bottom'

      // The menu is left-aligned by default. Flip it to the right edge of the
      // trigger only when the left-aligned box would cross the right edge of
      // the window: the trigger sits near the *left* edge in this toolbar, so
      // a right-aligned menu would hang off-screen instead of fixing anything.
      const spaceToRight = window.innerWidth - triggerRect.left
      const overflowsRight = menuRect.width > 0 && spaceToRight < menuRect.width + MENU_GAP
      const canFlipLeft = triggerRect.right - menuRect.width - MENU_GAP >= 0
      setVertical(nextVertical)
      setHorizontal(overflowsRight && canFlipLeft ? 'right' : 'left')
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close()
    }
    // Escape is handled only by the menu's React handler. A second document
    // listener would let the same key also close the surrounding layer.
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [close, isOpen])

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close(true)
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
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
    [close]
  )

  return (
    <div ref={menuRef} className="relative @min-[560px]:hidden">
      <WithTooltip label={t('pdf_more_tools')}>
        <IconButton
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="compact"
          onClick={() => setIsOpen((open) => !open)}
          aria-label={t('pdf_more_tools')}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          className={cn(PDF_TOOLBAR_IDLE_CLASS, 'motion-normal transition-colors')}
          data-testid="pdf-toolbar-more"
        >
          <MoreHorizontal className="size-3.5" aria-hidden="true" />
        </IconButton>
      </WithTooltip>
      {isOpen && (
        <MenuSurface
          className={cn(
            'z-dropdown absolute w-48',
            vertical === 'top' ? 'bottom-full mb-2' : 'top-full mt-2',
            horizontal === 'left' ? 'left-0' : 'right-0'
          )}
          onKeyDown={handleKeyDown}
        >
          {onToggleThumbnailRail && (
            <MenuItem
              icon={<PanelLeft />}
              aria-pressed={thumbnailRailOpen}
              onClick={() => {
                onToggleThumbnailRail()
                close(true)
              }}
            >
              {t('pdf_thumbnails')}
            </MenuItem>
          )}
          {onToggleWheelPageTurn && (
            <MenuItem
              icon={wheelPageTurnEnabled ? <Square /> : <Rows3 />}
              aria-pressed={wheelPageTurnEnabled}
              onClick={() => {
                onToggleWheelPageTurn()
                close(true)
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
              close(true)
            }}
          >
            {t('pdf_pan_mode')}
          </MenuItem>
          {onReload && (
            <MenuItem
              icon={<RefreshCw />}
              onClick={() => {
                onReload()
                close(true)
              }}
            >
              {t('ctx_reload')}
            </MenuItem>
          )}
          {/* Below 420px the inline zoom group is hidden so search keeps usable
              width; the same actions stay reachable here. */}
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
                      close(true)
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
                      close(true)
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
                        close(true)
                      }}
                    >
                      {preset}%
                    </MenuItem>
                  ))}
                  <MenuItem
                    onClick={() => {
                      scaleProps.fitWidth?.()
                      close(true)
                    }}
                  >
                    {t('fit_width')}
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      scaleProps.fitPage?.()
                      close(true)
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
  )
}

export default PdfToolbarCompactMenu
