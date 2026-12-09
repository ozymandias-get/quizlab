import { extractStructuredPdfText } from '@features/pdf/text/pdfTextPipeline'
import type { PdfTextItem } from '@features/pdf/text/types'

/** One measured text run: a PDF.js text item with an explicit box. */
export function run(
  text: string,
  left: number,
  top: number,
  width: number,
  fontSize = 12,
  height = fontSize
): PdfTextItem {
  return { text, left, top, width, height, fontSize }
}

export function page(items: PdfTextItem[]): string {
  return extractStructuredPdfText(items, { mode: 'page' })
}

export function selection(items: PdfTextItem[]): string {
  return extractStructuredPdfText(items, { mode: 'selection' })
}
