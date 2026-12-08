/**
 * Stable identity of a PDF document, shared by the PDF viewer and the AI
 * draft-source metadata.
 *
 * The same path can be re-opened with different contents (a regenerated file,
 * a new stream URL), so the path alone is not enough: page edits and the
 * search query must reset when any of these fields change.
 *
 * `fallback` is returned when there is no identity at all: no file, or every
 * field empty/whitespace. Callers without an identity concept pass nothing and
 * keep the historical behaviour (no file → `null`, empty fields → the joined
 * empty identity `::::::`), which the viewer's change detection relies on.
 * The AI source metadata passes `'unknown-doc'` so a draft always carries a
 * printable, comparable doc id.
 */
interface PdfDocumentIdentityInput {
  path?: string | null
  streamUrl?: string | null
  name?: string | null
  size?: number | null
}

export function pdfDocumentId(file: PdfDocumentIdentityInput | null | undefined): string | null
export function pdfDocumentId(
  file: PdfDocumentIdentityInput | null | undefined,
  fallback: string
): string
export function pdfDocumentId(
  file: PdfDocumentIdentityInput | null | undefined,
  fallback?: string
): string | null {
  if (!file) return fallback ?? null
  const joined = `${file.path ?? ''}::${file.streamUrl ?? ''}::${file.name ?? ''}::${file.size ?? ''}`
  // With a fallback, an identity made only of separators and whitespace is
  // still "no identity" (the check the AI source metadata always applied).
  if (fallback !== undefined && !joined.replaceAll(':', '').trim()) return fallback
  return joined
}
