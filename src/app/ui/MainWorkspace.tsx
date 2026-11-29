import type { AiViewSurfaceState } from '@features/ai/viewState'

import BottomBar from '@app/ui/BottomBar'
import PanelLoadingPlaceholder from '@ui/components/PanelLoadingPlaceholder'
import LeftPanel from '@ui/layout/LeftPanel'

import {
  type ComponentProps,
  lazy,
  memo,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  Suspense
} from 'react'

const AiViewSurface = lazy(() =>
  import('@features/ai/aiViewSurface').then((m) => ({ default: m.AiViewSurface }))
)

interface MainWorkspaceProps {
  isLayoutSwapped: boolean
  leftPanelWidth: number
  leftPanelRef: RefObject<HTMLDivElement>
  resizerRef: RefObject<HTMLDivElement>
  handlePointerDown: (e: ReactPointerEvent) => void
  handlePointerMove: (e: ReactPointerEvent) => void
  handlePointerUp: (e: ReactPointerEvent) => void
  handleLostPointerCapture: (e: ReactPointerEvent) => void
  handleResizerDoubleClick?: () => void
  onKeyboardResize?: (deltaPx: number) => void
  isResizeReversed?: boolean
  isAiSurfaceMounted: boolean
  isResizing: boolean
  leftPanelProps: ComponentProps<typeof LeftPanel>
  isInteractionBlocked?: boolean
  isPanelResizing?: boolean
  /** Which AI surface this workspace represents; only the active one positions native views. */
  isAiSurfaceActive: boolean
  /** True while a focus shell is above this workspace. */
  isBehindFocusShell?: boolean
  aiViewSurfaceState: AiViewSurfaceState
}

/**
 * Two-pane reading workspace.
 *
 * The panels are plain DOM; the native `WebContentsView` children are positioned
 * by the AI surface, not by a CSS transform here. Keeping the shell free of
 * transforms is what lets the native bounds stay in sync with the DOM boxes
 * (see `_animations.css`, `appEnter`).
 */
function MainWorkspace({
  isLayoutSwapped,
  leftPanelWidth,
  leftPanelRef,
  resizerRef,
  handlePointerDown,
  handlePointerMove,
  handlePointerUp,
  handleLostPointerCapture,
  handleResizerDoubleClick,
  onKeyboardResize,
  isResizeReversed,
  isAiSurfaceMounted,
  isResizing,
  leftPanelProps,
  isInteractionBlocked,
  isPanelResizing,
  isAiSurfaceActive,
  isBehindFocusShell = false,
  aiViewSurfaceState
}: MainWorkspaceProps) {
  return (
    <main
      key="main-panels"
      className={`relative flex h-screen w-screen gap-0 px-2 pt-2 pb-2 sm:px-3 sm:pt-3 md:px-4 md:pt-4 ${
        isLayoutSwapped ? 'flex-row-reverse' : 'flex-row'
      }`}
    >
      <div
        ref={leftPanelRef}
        className={`h-full min-w-0 ${isPanelResizing ? '' : 'motion-normal transition-[width] ease-out'}`}
        style={{
          width: `${leftPanelWidth}%`,
          flexShrink: 0
        }}
      >
        <LeftPanel
          {...leftPanelProps}
          isInteractionBlocked={isInteractionBlocked}
          isPanelResizing={isPanelResizing}
          isBehindFocusShell={isBehindFocusShell}
        />
      </div>

      <div ref={resizerRef} className="z-resizer-hub relative h-full shrink-0">
        <BottomBar
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onLostPointerCapture={handleLostPointerCapture}
          onDoubleClick={handleResizerDoubleClick}
          onKeyboardResize={onKeyboardResize}
          panelWidthPercent={leftPanelWidth}
          isResizeReversed={isResizeReversed}
          isResizing={isResizing}
        />
      </div>

      <div className="relative flex min-w-[280px] flex-1 flex-col sm:min-w-[320px] lg:min-w-[350px]">
        <Suspense fallback={<PanelLoadingPlaceholder withPanelChrome />}>
          {isAiSurfaceMounted ? (
            <AiViewSurface
              isResizing={isResizing}
              isSurfaceActive={isAiSurfaceActive}
              isBehindFocusShell={isBehindFocusShell}
              surfaceState={aiViewSurfaceState}
            />
          ) : (
            <PanelLoadingPlaceholder withPanelChrome />
          )}
        </Suspense>
      </div>
    </main>
  )
}

export default memo(MainWorkspace)
