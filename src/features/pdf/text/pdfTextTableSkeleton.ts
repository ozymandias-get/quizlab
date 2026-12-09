/**
 * Column skeleton and logical rows for PDF table detection.
 *
 * This module owns the geometry half of table detection: clustering fragment
 * starts into columns, deciding which columns recur across a run, and mapping
 * the physical lines of a run onto logical rows and their cells.
 * `pdfTextTableDetection` owns the rest — collecting candidate runs and
 * deciding whether one is a table (header evidence, width profile) — and
 * drives this module with the runs it collects.
 *
 * The mapping is deliberately conservative: anything that cannot be placed on
 * the skeleton rejects the run instead of guessing, so no cell is silently
 * moved or dropped.
 */
import { median } from './pdfTextGeometry'
import type { PdfTextFragment } from './types'

const MAX_TABLE_COLUMNS = 8
export const MIN_TABLE_ROWS = 3
/** A column must occur in at least this share of the run's complete rows. */
const MIN_COLUMN_SUPPORT_RATIO = 0.6
/** A line must sit this far inside a row's vertical band to continue it. */
const CONTINUATION_ROW_BAND_FACTOR = 0.65
/** A wrapped cell line advances by leading, not by the table's row pitch. */
const CONTINUATION_ADVANCE_FACTOR = 1.5

export interface MeasuredLine {
  fragments: PdfTextFragment[]
  top: number
  bottom: number
  fontSize: number
}

export interface LogicalRow {
  cells: string[]
  widths: number[]
  top: number
  fontSizes: number[]
}

export interface ColumnSkeleton {
  centres: number[]
  tolerance: number
}

export function clusterColumnStarts(fragments: PdfTextFragment[]): ColumnSkeleton {
  const tolerance = Math.max(6, median(fragments.map((fragment) => fragment.fontSize)) * 0.9)
  const sorted = [...fragments.map((fragment) => fragment.left)].sort((a, b) => a - b)
  const clusters: number[][] = []

  for (const left of sorted) {
    const cluster = clusters.at(-1)
    if (cluster) {
      const average = cluster.reduce((sum, value) => sum + value, 0) / cluster.length
      if (Math.abs(left - average) <= tolerance) {
        cluster.push(left)
        continue
      }
    }
    clusters.push([left])
  }

  return {
    centres: clusters.map(
      (cluster) => cluster.reduce((sum, value) => sum + value, 0) / cluster.length
    ),
    tolerance
  }
}

export function fragmentColumnIndex(
  fragment: PdfTextFragment,
  centres: number[],
  tolerance: number
): number | null {
  let best = -1
  let bestDistance = Number.POSITIVE_INFINITY
  for (const [index, centre] of centres.entries()) {
    const distance = Math.abs(fragment.left - centre)
    if (distance < bestDistance) {
      bestDistance = distance
      best = index
    }
  }
  return best >= 0 && bestDistance <= tolerance ? best : null
}

function spansAnotherColumn(
  fragment: PdfTextFragment,
  centres: number[],
  tolerance: number
): boolean {
  const columnIndex = fragmentColumnIndex(fragment, centres, tolerance)
  if (columnIndex === null) return false

  const nextCentre = centres[columnIndex + 1]
  const previousCentre = centres[columnIndex - 1]
  return nextCentre !== undefined
    ? fragment.right >= nextCentre - tolerance
    : previousCentre !== undefined && fragment.left <= previousCentre + tolerance
}

/** New column starts in a row, clustered so two adjacent starts count once. */
export function newColumnStarts(
  row: PdfTextFragment[],
  centres: number[],
  tolerance: number
): number[] {
  const starts: number[] = []
  for (const fragment of [...row].sort((a, b) => a.left - b.left)) {
    if (fragmentColumnIndex(fragment, centres, tolerance) !== null) continue
    const existing = starts.at(-1)
    if (existing === undefined || Math.abs(fragment.left - existing) > tolerance) {
      starts.push(fragment.left)
    }
  }
  return starts
}

export function maxContinuationAdvance(fontSize: number): number {
  return Math.max(5, fontSize * CONTINUATION_ADVANCE_FACTOR + 1)
}

/** Drops columns that do not recur; any fragment left outside means "not a table". */
export function stableSkeleton(lines: MeasuredLine[]): ColumnSkeleton | null {
  const complete = lines.filter((line) => line.fragments.length >= 2)
  if (complete.length < MIN_TABLE_ROWS) return null

  const skeleton = clusterColumnStarts(lines.flatMap((line) => line.fragments))
  const minimumHits = Math.max(2, Math.ceil(complete.length * MIN_COLUMN_SUPPORT_RATIO))

  const kept: number[] = []
  for (const centre of skeleton.centres) {
    let hits = 0
    for (const line of complete) {
      if (
        line.fragments.some(
          (fragment) => fragmentColumnIndex(fragment, [centre], skeleton.tolerance) !== null
        )
      ) {
        hits += 1
      }
    }
    if (hits >= minimumHits) kept.push(centre)
  }

  if (kept.length < 2 || kept.length > MAX_TABLE_COLUMNS) return null

  for (const line of lines) {
    for (const fragment of line.fragments) {
      if (fragmentColumnIndex(fragment, kept, skeleton.tolerance) === null) return null
    }
  }

  return { centres: kept, tolerance: skeleton.tolerance }
}

function appendCellText(previous: string, next: string): string {
  if (!previous) return next.trim()
  if (!next) return previous
  return `${previous} ${next.trim()}`
}

/**
 * Maps the physical lines onto logical rows and their cells.
 *
 * A physical line with several fragments is not automatically a new row: two
 * cells can wrap on the same line. It is appended to the current row when it
 * advances by leading, every fragment lands in an already filled column, and
 * (if it includes the first column) it still sits inside the current row's
 * vertical band. A line at the table's row pitch starts a new row even when the
 * pitch is tight. Anything ambiguous becomes a separate row, which keeps the
 * source text and lets serialization mark the table as not confident.
 */
export function buildLogicalRows(
  lines: MeasuredLine[],
  skeleton: ColumnSkeleton
): LogicalRow[] | null {
  const rows: LogicalRow[] = []
  let current: LogicalRow | null = null
  let previous: MeasuredLine | null = null

  for (const line of lines) {
    const ordered = [...line.fragments].sort((a, b) => a.left - b.left)
    const columns: number[] = []
    for (const fragment of ordered) {
      const column = fragmentColumnIndex(fragment, skeleton.centres, skeleton.tolerance)
      if (column === null) return null
      columns.push(column)
    }

    const advance = previous ? line.top - previous.top : Number.POSITIVE_INFINITY
    const isTight = advance <= maxContinuationAdvance(line.fontSize)
    const rowPitch = current && rows.length >= 2 ? current.top - rows[rows.length - 2].top : null
    const isOccupied = current !== null && columns.every((column) => current?.cells[column] !== '')
    const firstOccupied = current ? current.cells.findIndex((cell) => cell.length > 0) : -1
    const isIncludingFirstOccupied = firstOccupied >= 0 && columns.includes(firstOccupied)
    const isWithinRowBand =
      rowPitch === null
        ? rows.length >= 2
        : current !== null && line.top - current.top <= rowPitch * CONTINUATION_ROW_BAND_FACTOR
    const isSpanningAnotherColumn =
      line.fragments.length === 1 &&
      spansAnotherColumn(line.fragments[0], skeleton.centres, skeleton.tolerance)
    const canContinue =
      current !== null &&
      isTight &&
      !isSpanningAnotherColumn &&
      isOccupied &&
      (!isIncludingFirstOccupied || isWithinRowBand)

    if (canContinue && current) {
      for (const [index, column] of columns.entries()) {
        const fragment = ordered[index]
        current.cells[column] = appendCellText(current.cells[column], fragment.text)
        current.widths[column] = Math.max(current.widths[column], fragment.right - fragment.left)
        current.fontSizes.push(fragment.fontSize)
      }
      previous = line
      continue
    }

    const cells = new Array<string>(skeleton.centres.length).fill('')
    const widths = new Array<number>(skeleton.centres.length).fill(0)
    for (const [index, column] of columns.entries()) {
      const fragment = ordered[index]
      cells[column] = appendCellText(cells[column], fragment.text)
      widths[column] = Math.max(widths[column], fragment.right - fragment.left)
    }
    current = {
      cells,
      widths,
      top: line.top,
      fontSizes: ordered.map((fragment) => fragment.fontSize)
    }
    rows.push(current)
    previous = line
  }

  return rows
}
