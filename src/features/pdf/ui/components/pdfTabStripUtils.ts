import type { PdfTab } from '@features/pdf/hooks/types'

import {
  desiredTabWidth,
  partitionTabsByVisibility,
  resolveVisibleTabCount,
  selectVisibleTabIds
} from '@shared/lib/tabStripUtils'

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'

/** Label/icon/handler bundle `PdfTabStrip` passes unchanged to a tab pill and its overflow row. */
export interface PdfTabActions {
  getTabLabel: (tab: PdfTab) => string
  getTabIcon: (tab: PdfTab) => ReactNode
  tr: (key: string, fallback: string) => string
  onSetActiveTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onOpenContextMenu: (event: ReactMouseEvent, tabId: string) => void
}

export interface ContextMenuState {
  tabId: string
  x: number
  y: number
}

const MIN_TAB_WIDTH = 140
/** The PDF pill's own max width; long file names are ellipsized at this size. */
export const PDF_TAB_MAX_WIDTH = 240
/** Must match `gap-1.5` on TAB_STRIP_ROW_CLASS (6px). */
export const PDF_TAB_GAP = 6
const HOME_BUTTON_WIDTH = 32
const ADD_BUTTON_WIDTH = 32
const FOCUS_BUTTON_WIDTH = 32
const OVERFLOW_BUTTON_WIDTH = 44

interface PdfTabStripCapacity {
  /** The overflow button only exists while at least one tab is hidden. */
  hasOverflow?: boolean
}

/** Width spent on controls and gaps before any tab pill. */
export function getPdfTabStripChromeWidth(hasHome: boolean, hasOverflow = true): number {
  return (
    (hasHome ? HOME_BUTTON_WIDTH : 0) +
    ADD_BUTTON_WIDTH +
    FOCUS_BUTTON_WIDTH +
    (hasOverflow ? OVERFLOW_BUTTON_WIDTH : 0) +
    // Home/tabs/overflow/focus/add sit in one row; keep the same gap as CSS.
    (hasHome ? 4 : 3) * PDF_TAB_GAP
  )
}

export function getMaxVisibleTabs(
  containerWidth: number,
  hasHome: boolean,
  { hasOverflow = true }: PdfTabStripCapacity = {}
): number {
  const available = containerWidth - getPdfTabStripChromeWidth(hasHome, hasOverflow)
  // Below one pill's minimum width, showing a pill would push the add/overflow
  // controls out of the row. Return 0 so every tab moves into the overflow
  // menu instead.
  return Math.max(0, Math.floor(available / MIN_TAB_WIDTH))
}

/** Width one pill wants after layout, capped at the pill's own max width. */
export function getDesiredPdfTabWidth(renderedWidth: number, clippedText: number): number {
  return desiredTabWidth(renderedWidth, clippedText, PDF_TAB_MAX_WIDTH)
}

interface PdfTabCapacityInput {
  current: number
  tabWidths: readonly number[]
  availableWidth: number
  hasOverflow: boolean
}

/** Same measured correction rules as the AI strip. */
export function resolveVisiblePdfTabCount({
  current,
  tabWidths,
  availableWidth,
  hasOverflow
}: PdfTabCapacityInput): number {
  return resolveVisibleTabCount({
    current,
    tabWidths,
    availableWidth,
    hasOverflow,
    gap: PDF_TAB_GAP,
    incrementReserveWidth: PDF_TAB_MAX_WIDTH,
    minReserveWidth: PDF_TAB_MAX_WIDTH,
    maxReserveWidth: PDF_TAB_MAX_WIDTH
  })
}

interface TabVisibilityResult {
  visibleTabs: PdfTab[]
  overflowTabs: PdfTab[]
}

export function computeTabVisibility(
  tabs: PdfTab[],
  activeTabId: string,
  maxVisibleTabs: number
): TabVisibilityResult {
  return partitionTabsByVisibility(tabs, selectVisibleTabIds(tabs, activeTabId, maxVisibleTabs))
}
