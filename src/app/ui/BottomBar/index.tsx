import { setDockHovered } from '@shared/stores/dockHoverStore'

import { GripVertical } from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'

import FloatingDockInner from './FloatingDockInner'
import SettingsModalPortal from './SettingsModalPortal'
import type { BottomBarProps } from './types'
import { useBottomBarStyles } from './useBottomBarStyles'

/** Fixed pixel step for keyboard-driven resizing (ArrowLeft/ArrowRight). */
const RESIZE_KEY_STEP_PX = 32

/**
 * Hoisted JSX for the resize handlebar pill. Defined outside the component so
 * both resizer-drag-area instances share the same element reference — avoids
 * re-creating DOM on every render.
 *
 * The pill's surface is owned by `.resizer-handle` in `_resizer.css`, which is
 * also what carries its hover/focus states. The vertical track is drawn
 * separately by `.resizer-drag-area::after` — the two never overlap.
 *
 * One pill flanks the top of the dock, one the bottom. Anchoring them to the
 * dock's edges (instead of the middle of each empty rail segment) keeps the
 * pair reading as a single affordance that frames the dock, rather than two
 * lozenges stranded far from the thing they resize.
 */
const HANDLE_CLASS =
  'resizer-handle pointer-events-none absolute left-1/2 flex h-10 w-5 -translate-x-1/2 items-center justify-center'

/**
 * The dock no longer scales as a whole, so its visual box matches the flex
 * slot it occupies. The handles still sit in the drag strips around that slot.
 */
const handlebarAboveDock = (
  <div className={`${HANDLE_CLASS} resizer-handle--above`}>
    <GripVertical className="text-muted h-3.5 w-3.5" />
  </div>
)

const handlebarBelowDock = (
  <div className={`${HANDLE_CLASS} resizer-handle--below`}>
    <GripVertical className="text-muted h-3.5 w-3.5" />
  </div>
)

/** Vertical room a handle needs outside the visual dock: 40px pill + 6px gap + padding. */
const DOCK_HANDLE_CLEARANCE = 48

interface ResizerDragAreaProps {
  panelWidthPercent: number
  label: string
  handlebar: ReactNode
  onPointerDown?: (event: ReactPointerEvent) => void
  onPointerMove?: (event: ReactPointerEvent) => void
  onPointerUp?: (event: ReactPointerEvent) => void
  onLostPointerCapture?: (event: ReactPointerEvent) => void
  onDoubleClick?: () => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
}

/** One of the two drag strips around the dock; both carry identical semantics. */
function ResizerDragArea({
  panelWidthPercent,
  label,
  handlebar,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onLostPointerCapture,
  onDoubleClick,
  onKeyDown
}: ResizerDragAreaProps) {
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(panelWidthPercent)}
      aria-keyshortcuts="ArrowLeft ArrowRight Home"
      tabIndex={0}
      className="resizer-drag-area"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    >
      {handlebar}
    </div>
  )
}

function BottomBar({
  onHoverChange,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onLostPointerCapture,
  onDoubleClick,
  onKeyboardResize,
  panelWidthPercent = 50,
  isResizeReversed = false
}: BottomBarProps) {
  const { t } = useTranslation()
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<string | undefined>()

  const { shellStyle, stackStyle } = useBottomBarStyles()
  const shellRef = useRef<HTMLDivElement>(null)
  const [maxVisualHeight, setMaxVisualHeight] = useState(0)

  // Measure the actual rail slot instead of assuming a fixed viewport inset.
  // The main workspace padding changes at the md/lg breakpoints, so the model
  // list needs the real height the shell leaves for it.
  useLayoutEffect(() => {
    const shell = shellRef.current
    if (!shell) return

    const measure = () => {
      const next =
        shell.clientHeight > 0 ? Math.max(120, shell.clientHeight - DOCK_HANDLE_CLEARANCE * 2) : 0
      setMaxVisualHeight((previous) => (previous === next ? previous : next))
    }

    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(shell)

    return () => observer?.disconnect()
  }, [])

  const handleResizerKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home') return
      e.preventDefault()
      if (e.key === 'Home') {
        onDoubleClick?.()
        return
      }
      const direction = isResizeReversed ? -1 : 1
      onKeyboardResize?.(
        e.key === 'ArrowLeft' ? -RESIZE_KEY_STEP_PX * direction : RESIZE_KEY_STEP_PX * direction
      )
    },
    [onKeyboardResize, onDoubleClick, isResizeReversed]
  )

  const handleMouseEnter = useCallback(() => {
    setDockHovered(true)
    onHoverChange?.(true)
  }, [onHoverChange])
  const handleMouseLeave = useCallback(() => {
    setDockHovered(false)
    onHoverChange?.(false)
  }, [onHoverChange])

  const openSettings = useCallback((tab?: string) => {
    setSettingsInitialTab(tab)
    setIsSettingsOpen(true)
  }, [])

  const closeSettings = useCallback(() => {
    setIsSettingsOpen(false)
    setSettingsInitialTab(undefined)
  }, [])

  return (
    <>
      <div
        ref={shellRef}
        role="presentation"
        className="resizer-hub-container relative"
        style={shellStyle}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <ResizerDragArea
          panelWidthPercent={panelWidthPercent}
          label={t('resize')}
          handlebar={handlebarAboveDock}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onLostPointerCapture={onLostPointerCapture}
          onDoubleClick={onDoubleClick}
          onKeyDown={handleResizerKeyDown}
        />

        <div
          className="bottom-bar-stack relative flex w-full flex-col items-center"
          style={stackStyle}
        >
          <FloatingDockInner onOpenSettings={openSettings} maxVisualHeight={maxVisualHeight} />
        </div>

        <ResizerDragArea
          panelWidthPercent={panelWidthPercent}
          label={t('resize')}
          handlebar={handlebarBelowDock}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onLostPointerCapture={onLostPointerCapture}
          onDoubleClick={onDoubleClick}
          onKeyDown={handleResizerKeyDown}
        />
      </div>

      <SettingsModalPortal
        isOpen={isSettingsOpen}
        onClose={closeSettings}
        initialTab={settingsInitialTab}
      />
    </>
  )
}

export default memo(BottomBar)
