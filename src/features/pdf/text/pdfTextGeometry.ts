import type { PdfTextFragment } from './types'

/** The one geometry tolerance (px) shared by column, layout and table rules. */
export const EPSILON = 0.5

/** The axis-aligned box a set of positioned runs/fragment/lines occupies. */
export interface PdfTextBounds {
  left: number
  right: number
  top: number
  bottom: number
}

export function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

/** Fragments that share the row index measured in `buildTextFragments`. */
function groupByRow(fragments: PdfTextFragment[]): Map<number, PdfTextFragment[]> {
  const rows = new Map<number, PdfTextFragment[]>()
  for (const fragment of fragments) {
    const row = rows.get(fragment.row)
    if (row) row.push(fragment)
    else rows.set(fragment.row, [fragment])
  }
  return rows
}

/** `groupByRow` entries in reading (row-index) order — the order every consumer wants. */
export function sortedRowEntries(fragments: PdfTextFragment[]): [number, PdfTextFragment[]][] {
  return [...groupByRow(fragments).entries()].sort((a, b) => a[0] - b[0])
}

/** The union box of positioned boxes. Callers only pass non-empty sets. */
export function boundsOf(
  boxes: readonly Pick<PdfTextBounds, 'left' | 'right' | 'top' | 'bottom'>[]
): PdfTextBounds {
  return {
    left: Math.min(...boxes.map((box) => box.left)),
    right: Math.max(...boxes.map((box) => box.right)),
    top: Math.min(...boxes.map((box) => box.top)),
    bottom: Math.max(...boxes.map((box) => box.bottom))
  }
}

/** How much two vertical spans overlap; negative when they are disjoint. */
export function verticalOverlapLength(
  firstTop: number,
  firstBottom: number,
  secondTop: number,
  secondBottom: number
): number {
  return Math.min(firstBottom, secondBottom) - Math.max(firstTop, secondTop)
}
