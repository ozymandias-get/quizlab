/**
 * Column and region segmentation for PDF text layout.
 *
 * `pdfTextLayout` turns fragments into reading order; this module decides how
 * a page's fragments are cut up first: which vertical whitespace gutters are
 * real columns, and where one layout region ends and the next begins. The
 * split is deliberately conservative (see `findColumnGutter` and
 * `segmentFragmentsByVerticalGaps`): when no gutter with support on both
 * sides exists, the page stays single-column and the original top-to-bottom
 * order is kept.
 *
 * Tables are detected and removed by the caller before segmentation runs, so
 * a table cannot bridge two different column layouts.
 */
import { groupByRow, median } from './pdfTextGeometry'
import type { PdfTextFragment } from './types'

export const EPSILON = 0.5
/** A fragment wider than this share of the content is a full-width spanner. */
export const SPANNER_WIDTH_RATIO = 0.7

interface Bounds {
  left: number
  right: number
  top: number
  bottom: number
}

interface FragmentGroup {
  fragments: PdfTextFragment[]
  bounds: Bounds
}

export function boundsOf(fragments: PdfTextFragment[]): Bounds {
  return {
    left: Math.min(...fragments.map((fragment) => fragment.left)),
    right: Math.max(...fragments.map((fragment) => fragment.right)),
    top: Math.min(...fragments.map((fragment) => fragment.top)),
    bottom: Math.max(...fragments.map((fragment) => fragment.bottom))
  }
}

/**
 * Finds a vertical whitespace gutter and returns its centre, or `null`.
 *
 * A candidate only counts when no narrow fragment crosses it and there is
 * content on both sides with overlapping vertical extent. That last condition is
 * what stops a tall first paragraph followed by an indented second paragraph
 * from looking like two columns.
 */
function findColumnGutter(fragments: PdfTextFragment[]): number | null {
  if (fragments.length < 2) return null

  const bounds = boundsOf(fragments)
  const width = bounds.right - bounds.left
  if (width <= 0) return null

  const narrow = fragments.filter(
    (fragment) => fragment.right - fragment.left < width * SPANNER_WIDTH_RATIO
  )
  if (narrow.length < 2) return null

  const fontSize = median(narrow.map((fragment) => fragment.fontSize))
  const minGutterWidth = Math.max(10, fontSize * 1.1)
  const start = bounds.left + width * 0.12
  const end = bounds.right - width * 0.12
  if (end <= start) return null

  const step = Math.max(1, Math.min(4, width / 200))
  let runStart: number | null = null
  let best: { start: number; end: number } | null = null

  const closeRun = (runEnd: number) => {
    if (runStart === null) return
    const runWidth = runEnd - runStart
    if (runWidth >= minGutterWidth && (!best || runWidth > best.end - best.start)) {
      best = { start: runStart, end: runEnd }
    }
    runStart = null
  }

  for (let x = start; x <= end; x += step) {
    const crossing = narrow.some(
      (fragment) => fragment.left + EPSILON < x && fragment.right - EPSILON > x
    )
    const leftCount = narrow.some((fragment) => fragment.right <= x + EPSILON)
    const rightCount = narrow.some((fragment) => fragment.left >= x - EPSILON)
    const free = !crossing && leftCount && rightCount

    if (free) {
      runStart ??= x
    } else {
      closeRun(x)
    }
  }
  closeRun(end + step)

  if (!best) return null

  const gutter = best as { start: number; end: number }
  const centre = (gutter.start + gutter.end) / 2
  const left = fragments.filter((fragment) => fragment.right <= centre + EPSILON)
  const right = fragments.filter((fragment) => fragment.left >= centre - EPSILON)
  if (left.length === 0 || right.length === 0) return null

  const leftBounds = boundsOf(left)
  const rightBounds = boundsOf(right)
  const verticalOverlap =
    Math.min(leftBounds.bottom, rightBounds.bottom) - Math.max(leftBounds.top, rightBounds.top)
  const minHeight = Math.min(
    leftBounds.bottom - leftBounds.top,
    rightBounds.bottom - rightBounds.top
  )
  if (minHeight > 0 && verticalOverlap < minHeight * 0.2) return null

  return centre
}

/**
 * Recursively splits fragments into columns. Three or more columns are handled
 * by splitting the left/right group again; the recursion is bounded so a
 * pathological page cannot loop.
 */
export function groupByColumns(fragments: PdfTextFragment[], depth = 0): FragmentGroup[] {
  if (fragments.length === 0) return []
  if (depth >= 4 || fragments.length < 2) {
    return [{ fragments: [...fragments], bounds: boundsOf(fragments) }]
  }

  const gutter = findColumnGutter(fragments)
  if (gutter === null) {
    return [{ fragments: [...fragments], bounds: boundsOf(fragments) }]
  }

  const left = fragments.filter(
    (fragment) => fragment.left + (fragment.right - fragment.left) / 2 < gutter
  )
  const right = fragments.filter((fragment) => !left.includes(fragment))
  if (left.length === 0 || right.length === 0) {
    return [{ fragments: [...fragments], bounds: boundsOf(fragments) }]
  }

  return [...groupByColumns(left, depth + 1), ...groupByColumns(right, depth + 1)]
}

/**
 * A stable description of which column starts a row uses. Small x differences
 * are clustered; wide/spanner rows are marked separately. The signature is used
 * to notice a layout change even when the regions touch with normal leading.
 */
function rowLayoutSignature(
  rowFragments: PdfTextFragment[],
  overallWidth: number,
  tolerance: number
): string {
  const narrow = rowFragments.filter(
    (fragment) => fragment.right - fragment.left < overallWidth * SPANNER_WIDTH_RATIO
  )
  if (narrow.length === 0) return 'span'

  const lefts = [...narrow.map((fragment) => fragment.left)].sort((a, b) => a - b)
  const starts: number[] = []
  for (const left of lefts) {
    const previous = starts.at(-1)
    if (previous !== undefined && Math.abs(left - previous) <= tolerance) continue
    starts.push(left)
  }

  return starts.map((left) => Math.round(left / tolerance)).join(',')
}

interface MeasuredRow {
  fragments: PdfTextFragment[]
  top: number
  bottom: number
  signature: string
}

/**
 * Splits fragments into horizontal regions.
 *
 * Two independent signals are used:
 *  - a vertical gap larger than normal line/paragraph spacing, and
 *  - a persistent change in the row's column-start signature (e.g. two columns
 *    becoming three without a large gap).
 *
 * A one-row signature change is ignored: a missing line in one column or a
 * single indented line must not split a paragraph.
 *
 * Tables are detected and removed before this runs, so a table can no longer
 * bridge two different column layouts. The old "both rows look table-like"
 * exemption is gone for that reason: once long cells stopped being rejected by
 * length, prose rows looked table-like too and a real layout change was missed.
 */
export function segmentFragmentsByVerticalGaps(fragments: PdfTextFragment[]): PdfTextFragment[][] {
  const rows = [...groupByRow(fragments).entries()].sort((a, b) => a[0] - b[0])
  if (rows.length <= 1) return [fragments]

  const fontSize = median(fragments.map((fragment) => fragment.fontSize))
  const cutGap = Math.max(18, fontSize * 2.2)
  const bounds = boundsOf(fragments)
  const overallWidth = Math.max(bounds.right - bounds.left, 1)
  const tolerance = Math.max(4, fontSize * 1.2)

  const measured: MeasuredRow[] = rows.map(([, rowFragments]) => ({
    fragments: rowFragments,
    top: Math.min(...rowFragments.map((fragment) => fragment.top)),
    bottom: Math.max(...rowFragments.map((fragment) => fragment.bottom)),
    signature: rowLayoutSignature(rowFragments, overallWidth, tolerance)
  }))

  const segments: PdfTextFragment[][] = []
  let current: PdfTextFragment[] = []
  let previousBottom = Number.NEGATIVE_INFINITY

  for (let index = 0; index < measured.length; index += 1) {
    const row = measured[index]
    let cut = false

    if (current.length > 0) {
      const gap = row.top - previousBottom
      if (gap > cutGap) {
        cut = true
      } else if (index > 0) {
        const previous = measured[index - 1]
        const next = measured[index + 1]
        const changed = row.signature !== previous.signature
        // A layout change must be confirmed by the following row. Otherwise a
        // single missing column line, an indented list continuation or the last
        // row of a region would be treated as a new region.
        const persists = next !== undefined && next.signature === row.signature
        cut = changed && persists
      }
    }

    if (cut) {
      segments.push(current)
      current = []
      previousBottom = Number.NEGATIVE_INFINITY
    }

    current.push(...row.fragments)
    previousBottom = Math.max(previousBottom, row.bottom)
  }

  if (current.length > 0) segments.push(current)
  return segments.length > 0 ? segments : [fragments]
}
