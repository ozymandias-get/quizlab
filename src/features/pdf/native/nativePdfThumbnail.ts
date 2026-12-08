/**
 * One page painted into a thumbnail canvas.
 *
 * The thumbnail rail lives outside the main render path on purpose: it uses the
 * viewer's document but its own canvas, so a thumbnail render can never cancel
 * the reader's page render. It also bypasses the viewer's small page cache:
 * walking a long rail through it would evict the page the reader is actually
 * looking at.
 *
 * The rail aborts every thumbnail it owns when it unmounts or the document is
 * replaced. A page that arrives after that must not size the canvas or start a
 * render: the canvas is detached, and cancelling a task whose promise nobody
 * awaits leaves PDF.js's `RenderingCancelledException` unhandled. Nothing
 * between the abort check and `render()` awaits, so no abort can slip into the
 * gap; the abort listener covers the render itself.
 */
import type { NativePdfEngineHandle } from '@features/pdf/native/useNativePdfEngine'

export async function renderNativePdfPageThumbnail(
  engine: NativePdfEngineHandle,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  maxWidth: number,
  signal?: AbortSignal
): Promise<void> {
  const instance = engine()
  if (!instance) throw new Error('thumbnail render requested with no engine')
  const pdfDocument = instance.manager.getDocument()
  const page = pdfDocument
    ? await pdfDocument.getPage(pageNumber)
    : await instance.manager.getPage(pageNumber)
  if (signal?.aborted) return

  const baseViewport = page.getViewport({ scale: 1 })
  const scale = Math.min(1, Math.max(0.02, maxWidth / Math.max(1, baseViewport.width)))
  const viewport = page.getViewport({ scale })
  canvas.width = Math.max(1, Math.floor(viewport.width))
  canvas.height = Math.max(1, Math.floor(viewport.height))

  let canvasContext: CanvasRenderingContext2D | null = null
  try {
    canvasContext = canvas.getContext('2d', { alpha: false })
  } catch {
    // Non-standard canvas environments render without a context hint.
  }

  const task = page.render({
    canvas,
    ...(canvasContext ? { canvasContext } : {}),
    viewport
  })
  const cancel = () => task.cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    await task.promise
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
