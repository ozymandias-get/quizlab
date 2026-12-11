/**
 * Active PDF page-jump registry.
 *
 * Lets the AI draft composer (owned by the app layer) jump the currently active
 * PDF viewer to a source page without importing PDF.js or scanning the DOM.
 *
 * Mirrors the `domSlot` stack: `LeftPanel` and `FocusOverlay` can overlap, so
 * registration is token-scoped and the most recently mounted viewer wins until
 * it unmounts.
 */
type PageJumpHandler = (page: number) => void

const handlers: Array<{ token: symbol; jumpToPage: PageJumpHandler }> = []

export function registerPdfPageJump(jumpToPage: PageJumpHandler): () => void {
  const token = Symbol()
  handlers.push({ token, jumpToPage })
  return () => {
    const index = handlers.findIndex((entry) => entry.token === token)
    if (index !== -1) handlers.splice(index, 1)
  }
}

export function jumpToActivePdfPage(page: number): void {
  if (!Number.isFinite(page) || page < 1) return
  const active = handlers.at(-1)
  if (active) active.jumpToPage(Math.floor(page))
}
