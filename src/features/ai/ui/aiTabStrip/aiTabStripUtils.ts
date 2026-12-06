import type { Tab } from '@app/providers/ai-context'
import {
  desiredTabWidth,
  resolveVisibleTabCount,
  selectVisibleTabIds
} from '@shared/lib/tabStripUtils'

/** Smallest comfortable AI tab pill; used to derive how many fit. */
export const AI_TAB_MIN_WIDTH = 132
/** The pill's own max width; a long label is ellipsized, never widened past this. */
export const AI_TAB_MAX_WIDTH = 240
const AI_TAB_GAP = 6
/**
 * Every fixed AI-strip control renders at the compact 28px contract. Keeping
 * the numbers here in sync with `ToolbarButton` is what lets the capacity pass
 * reserve the real rows; a mismatch used to let the controls overflow before
 * a single pill had been hidden.
 */
const HOME_BUTTON_WIDTH = 28
const REFRESH_BUTTON_WIDTH = 28
const PIN_BUTTON_WIDTH = 28
const SETTINGS_BUTTON_WIDTH = 28
const FOCUS_BUTTON_WIDTH = 28
const DIVIDER_WIDTH = 1
const OVERFLOW_BUTTON_WIDTH = 28
const ROW_GAP = 6

interface AiTabStripCapacity {
  hasHome?: boolean
  hasRefresh?: boolean
  hasPin?: boolean
  /** The settings action is always rendered, so it is always reserved. */
  hasSettings?: boolean
  /** Focus entry is hidden inside the AI focus overlay. */
  hasFocus?: boolean
  /** The overflow button only exists while at least one tab is hidden. */
  hasOverflow?: boolean
}

/** Width the strip spends on controls and gaps before any tab pill. */
export function getAiTabStripChromeWidth({
  hasHome = false,
  hasRefresh = false,
  hasPin = false,
  hasSettings = false,
  hasFocus = false,
  hasOverflow = true
}: AiTabStripCapacity = {}): number {
  return (
    (hasHome ? HOME_BUTTON_WIDTH : 0) +
    (hasRefresh ? REFRESH_BUTTON_WIDTH : 0) +
    (hasPin ? PIN_BUTTON_WIDTH : 0) +
    (hasSettings ? SETTINGS_BUTTON_WIDTH : 0) +
    (hasFocus ? FOCUS_BUTTON_WIDTH : 0) +
    DIVIDER_WIDTH +
    (hasOverflow ? OVERFLOW_BUTTON_WIDTH : 0) +
    // Home/refresh/pin/divider before the pills; overflow, settings and focus
    // after them. Every rendered control needs one gap.
    (4 + (hasPin ? 1 : 0) + (hasSettings ? 1 : 0) + (hasFocus ? 1 : 0)) * ROW_GAP
  )
}

/**
 * Initial number of tab pills that fit, based on the smallest comfortable
 * pill. The hook refines this downwards with the real rendered widths, so a
 * long label never relies on this estimate alone.
 *
 * The strip used to always show three tabs, which left dead space on wide
 * windows and clipped pills in a narrow split pane. The count now follows the
 * measured container width, mirroring the PDF strip.
 */
export function getMaxVisibleAiTabs(
  containerWidth: number,
  capacity: AiTabStripCapacity = {}
): number {
  if (containerWidth <= 0) return 3

  const available = containerWidth - getAiTabStripChromeWidth(capacity)
  return Math.max(0, Math.floor(available / AI_TAB_MIN_WIDTH))
}

/**
 * Width-based estimate that reserves the overflow button only when the tab
 * list actually exceeds the roomier no-overflow estimate.
 */
export function getInitialVisibleAiTabs(
  containerWidth: number,
  tabCount: number,
  capacity: Omit<AiTabStripCapacity, 'hasOverflow'> = {}
): number {
  const withoutOverflow = getMaxVisibleAiTabs(containerWidth, { ...capacity, hasOverflow: false })
  return tabCount > withoutOverflow
    ? getMaxVisibleAiTabs(containerWidth, { ...capacity, hasOverflow: true })
    : withoutOverflow
}

/**
 * Width one pill wants after layout, capped at the pill's own max width.
 * A truncated label reports its full text width, but the pill never grows past
 * `AI_TAB_MAX_WIDTH`; without this cap a single long title could be treated as
 * wider than the whole strip and hide itself.
 */
export function getDesiredAiTabWidth(renderedWidth: number, clippedText: number): number {
  return desiredTabWidth(renderedWidth, clippedText, AI_TAB_MAX_WIDTH)
}

interface AiTabCapacityInput {
  current: number
  tabWidths: readonly number[]
  availableWidth: number
  hasOverflow: boolean
  /**
   * Expected width of the tab that would return from overflow. Defaults to the
   * pill maximum; the hook passes the widest measured pill so short tabs are
   * not kept hidden by the 240px worst case.
   */
  incrementReserveWidth?: number
}

/**
 * Decides whether the measured pills need one fewer slot, or whether there is
 * room to bring one back from the overflow menu.
 *
 * Increases use the widest currently measured pill as a reserve, so short tabs
 * are not kept hidden by the 240px worst case. The hook blocks an immediate
 * re-increase after a failed attempt to prevent oscillation.
 */
export function resolveVisibleAiTabCount({
  current,
  tabWidths,
  availableWidth,
  hasOverflow,
  incrementReserveWidth = AI_TAB_MAX_WIDTH
}: AiTabCapacityInput): number {
  return resolveVisibleTabCount({
    current,
    tabWidths,
    availableWidth,
    hasOverflow,
    gap: AI_TAB_GAP,
    incrementReserveWidth,
    minReserveWidth: AI_TAB_MIN_WIDTH,
    maxReserveWidth: AI_TAB_MAX_WIDTH
  })
}

/**
 * Returns the set of tab ids that should be rendered in the tab strip.
 * The active tab is kept visible together with its neighbours; when the active
 * tab sits at either end the window is shifted so it still fills the capacity.
 */
export function getVisibleTabIds(
  tabs: Tab[] = [],
  activeTabId: string,
  maxVisibleTabs = 3
): Set<string> {
  return selectVisibleTabIds(tabs, activeTabId, maxVisibleTabs)
}
