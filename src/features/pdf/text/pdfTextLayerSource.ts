/**
 * Where the text extractors find a page's text.
 *
 * `extractPageTextFromDom` and `extractSelectedText` both read the DOM, and both
 * need the same two answers: which element holds the text, and which selector
 * picks out one text run inside it. That pairing lives here so neither extractor
 * has to know it. It is not obvious:
 *
 *  - PDF.js 6 nests its text runs inside `span.markedContent` wrappers on a
 *    tagged PDF, so a blanket `span` query would count every word twice — once on
 *    its own run, once on the union rect of a wrapper. `role="presentation"` is
 *    set on the runs and not on the wrappers, so that is the correct selector.
 *  - The page box and its text layer are addressed separately, because a page can
 *    legitimately have no text layer at all (an image-only page, or one whose
 *    layer is still being built).
 *
 * The markup this reads is the native viewer's own vocabulary, owned by
 * `native/nativePdfDom.ts`.
 */
import {
  findNativePageElement,
  findNativeTextLayerForPage,
  findNativeTextLayers,
  NATIVE_TEXT_PAGE_ATTRIBUTE,
  NATIVE_TEXT_SPAN_SELECTOR
} from '../native/nativePdfDom'
import type { PdfTextItem } from './types'

/** A resolved text-layer element plus how to read its individual text runs. */
export interface TextLayerSource {
  /** The layer element itself. */
  layer: HTMLElement
  /** Selector matching one positioned text run inside `layer`. */
  spanSelector: string
}

/**
 * The font height PDF.js assigned to one text run, or `undefined`.
 *
 * `TextLayer` writes `--font-height` inline from the run's own transform, which
 * makes this a layout-free read — no `getComputedStyle`, no style recalculation.
 * Both extractors use it so heading detection sees the same size signal on the
 * page and selection paths. A layer that is not PDF.js's (or a fixture) simply
 * has no value; callers must not substitute a default size.
 */
function readTextRunFontSize(span: HTMLElement): number | undefined {
  const raw = span.style.getPropertyValue('--font-height')
  if (!raw) return undefined
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

/**
 * One measured run as a layout item.
 *
 * The two extractors differ only in which box they measure (the span's own for
 * a whole page, the selection's intersection for a drag) and in whether the
 * page is known. The item shape and the "a missing font size stays unknown"
 * rule are shared: PDF.js writes `--font-height` on every run it renders, but a
 * fixture or a foreign layer may not, and substituting a default size would
 * turn an ordinary line into a heading.
 *
 * Whether a box is usable is the caller's decision, not this function's: each
 * extractor validates the box it measured, and some push a zero-area item on
 * purpose so the layout pipeline still sees the run.
 */
export function createPdfTextItem(
  span: HTMLElement,
  text: string,
  rect: { left: number; top: number; width: number; height: number },
  page?: number
): PdfTextItem {
  const item: PdfTextItem = {
    text,
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  }
  if (page !== undefined) item.page = page
  const fontSize = readTextRunFontSize(span)
  if (fontSize !== undefined) item.fontSize = fontSize
  return item
}

/**
 * The 1-based page a text layer belongs to, or `undefined` when the marker is
 * absent. PDF.js does not write this attribute — the native viewer does — so a
 * fixture or a foreign layer without it is treated as a single anonymous page
 * rather than being assigned a guessed page number.
 */
export function readTextLayerPage(layer: HTMLElement): number | undefined {
  const raw = layer.getAttribute(NATIVE_TEXT_PAGE_ATTRIBUTE)
  if (!raw) return undefined
  const page = Number.parseInt(raw, 10)
  return Number.isFinite(page) && page >= 1 ? page : undefined
}

/**
 * Every mounted text layer inside `root`, in document order.
 *
 * Selection is a browser range, so it can cross page boxes even though the
 * current viewer normally mounts one page. Reading all layers keeps that
 * selection complete instead of silently returning only the first page.
 */
export function findTextLayerSources(root: ParentNode): TextLayerSource[] {
  return findNativeTextLayers(root).map((layer) => ({
    layer,
    spanSelector: NATIVE_TEXT_SPAN_SELECTOR
  }))
}

/**
 * The text layer of `pageNumber` (1-based), or `null` when that page is on screen
 * but carries no text layer.
 */
export function findTextLayerSourceForPage(
  root: ParentNode,
  pageNumber: number
): TextLayerSource | null {
  const layer = findNativeTextLayerForPage(root, pageNumber)
  return layer ? { layer, spanSelector: NATIVE_TEXT_SPAN_SELECTOR } : null
}

/**
 * The page box that stands for `pageNumber` (1-based).
 *
 * Used as the page-layer fallback when a page box has no text layer at all — an
 * image-only page, or a page whose text layer is still being built.
 */
export function findPageElementForPage(root: ParentNode, pageNumber: number): HTMLElement | null {
  return findNativePageElement(root, pageNumber)
}
