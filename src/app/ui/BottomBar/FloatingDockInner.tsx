import { Dock } from '@app/components/ui/dock'
import { useAppearance } from '@app/providers'
import { APP_CONSTANTS } from '@shared/constants/appConstants'

import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { type DockTooltipAlign, DockTooltipAlignProvider } from './DockTooltipPlacement'
import {
  AiFocusToolButton,
  GeminiToolButton,
  ModelIconsList,
  PdfFocusToolButton,
  SettingsToolButton,
  SwapToolButton
} from './FloatingDockToolButtons'

interface FloatingDockInnerProps {
  onOpenSettings: (tab?: string) => void
  /** Rail slot height the workspace leaves for the dock, in pixels. */
  maxVisualHeight?: number
}

const DEFAULT_DOCK_HEIGHT = 'calc(100dvh - 4rem)'

const FloatingDockInner = memo(function FloatingDockInner({
  onOpenSettings,
  maxVisualHeight = 0
}: FloatingDockInnerProps) {
  const {
    visibleTools: rawVisibleTools,
    visibleModels: rawVisibleModels,
    isLayoutSwapped
  } = useAppearance(
    useShallow((s) => ({
      visibleTools: s.visibleTools,
      visibleModels: s.visibleModels,
      isLayoutSwapped: s.isLayoutSwapped
    }))
  )
  const visibleTools = useMemo(() => rawVisibleTools ?? {}, [rawVisibleTools])
  const visibleModels = useMemo(() => rawVisibleModels ?? {}, [rawVisibleModels])

  const fixedRef = useRef<HTMLDivElement>(null)
  const [fixedHeight, setFixedHeight] = useState(0)

  // The tool block changes height when a tool is hidden or the site-session
  // button appears. Measure it instead of hardcoding a tool-count formula, then
  // hand the remaining rail height to the scrollable model list.
  useLayoutEffect(() => {
    const fixed = fixedRef.current
    if (!fixed) return

    const measure = () => {
      const dock = fixed.parentElement
      const dockStyles = dock ? getComputedStyle(dock) : null
      const paddingTop = parseFloat(dockStyles?.paddingTop ?? '')
      const paddingBottom = parseFloat(dockStyles?.paddingBottom ?? '')
      const gap = parseFloat(dockStyles?.rowGap ?? '')
      const verticalChrome =
        (Number.isFinite(paddingTop) ? paddingTop : 8) +
        (Number.isFinite(paddingBottom) ? paddingBottom : 8) +
        (Number.isFinite(gap) ? gap : 2)
      const next = verticalChrome + fixed.offsetHeight
      setFixedHeight((previous) => (previous === next ? previous : next))
    }

    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(fixed)

    return () => observer?.disconnect()
  }, [])

  const modelListHeight = Math.max(0, maxVisualHeight - fixedHeight)

  // The AI panel always sits on the dock's trailing side (a swapped layout is a
  // `row-reverse`, which puts it back on the leading one), and it is a native
  // view that paints over the DOM. Tooltips spill the opposite way so their
  // overflowing half lands on the PDF panel, where it is actually visible.
  const tooltipAlign: DockTooltipAlign = isLayoutSwapped ? 'start' : 'end'

  return (
    <DockTooltipAlignProvider value={tooltipAlign}>
      <Dock
        orientation="vertical"
        style={{
          maxHeight: maxVisualHeight > 0 ? `${maxVisualHeight}px` : DEFAULT_DOCK_HEIGHT
        }}
        className="dock-surface mt-0 h-auto w-full flex-col gap-0.5 overflow-hidden rounded-xl border p-1 py-2"
      >
        <div ref={fixedRef} className="flex w-full flex-col items-center gap-0.5">
          <div className="flex w-full flex-col items-center gap-1">
            {visibleTools[APP_CONSTANTS.TOUR_TARGETS.TOOL_SETTINGS] !== false && (
              <SettingsToolButton onOpenSettings={onOpenSettings} />
            )}

            {visibleTools[APP_CONSTANTS.TOUR_TARGETS.TOOL_SWAP] !== false && <SwapToolButton />}

            {visibleTools[APP_CONSTANTS.TOUR_TARGETS.TOOL_PDF_FOCUS] !== false && (
              <PdfFocusToolButton />
            )}

            {visibleTools[APP_CONSTANTS.TOUR_TARGETS.TOOL_AI_FOCUS] !== false && (
              <AiFocusToolButton />
            )}

            {visibleTools['tool-gemini-web'] !== false && (
              <GeminiToolButton onOpenSettings={onOpenSettings} />
            )}
          </div>

          <div className="bg-default my-1 h-px w-5" role="separator" />
        </div>

        <ModelIconsList
          visibleModels={visibleModels}
          availableHeight={maxVisualHeight > 0 ? modelListHeight : undefined}
        />
      </Dock>
    </DockTooltipAlignProvider>
  )
})

/* ── Sub-components extracted to FloatingDockToolButtons.tsx ── */

export default FloatingDockInner
