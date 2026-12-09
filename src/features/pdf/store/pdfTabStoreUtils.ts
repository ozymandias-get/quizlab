import type { PdfFile } from '@shared-core/types'

import { revokeObjectUrl } from '@platform/electron/browserApiUtils'

import type { PdfTab } from '../hooks/types'
import { isSamePdfPath } from '../lib/pdfPathIdentity'

export function createViewerSessionKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `vs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function toPdfFile(file: PdfFile): PdfFile {
  return {
    name: file.name,
    path: file.path,
    streamUrl: file.streamUrl,
    size: file.size
  }
}

/**
 * Whether two registrations describe the same document.
 *
 * A re-registration of the same file gets a new stream URL; that is not a new
 * document and must not reset its viewer session (page, scroll, search).
 */
export function isSamePdfDocument(prev: PdfFile | null | undefined, next: PdfFile): boolean {
  if (!prev) return false
  return isSamePdfPath(prev.path, next.path) && (prev.size ?? null) === (next.size ?? null)
}

/**
 * Revoke a tab's blob stream URL once no remaining tab streams it.
 *
 * Replacement and closing share the rule: a `blob:` URL still referenced by
 * another tab (optionally excluding the tab being replaced) stays alive for
 * that tab; anything else is released immediately.
 */
export function revokePdfBlobUrlIfUnreferenced(
  streamUrl: string | null | undefined,
  tabs: readonly PdfTab[],
  exceptTabId?: string
): void {
  if (!streamUrl?.startsWith('blob:')) return
  const isStillReferenced = tabs.some(
    (tab) => tab.id !== exceptTabId && tab.file?.streamUrl === streamUrl
  )
  if (!isStillReferenced) revokeObjectUrl(streamUrl)
}

export function isSamePdfFull(a: PdfFile | null | undefined, b: PdfFile): boolean {
  if (!a) return false
  return (
    (a.path ?? '') === (b.path ?? '') &&
    (a.streamUrl ?? '') === (b.streamUrl ?? '') &&
    (a.name ?? '') === (b.name ?? '') &&
    (a.size ?? null) === (b.size ?? null)
  )
}

interface PdfTabState {
  pdfTabs: PdfTab[]
  activePdfTabId: string
}

interface PdfTabActions {
  openPdfInTab: (file: PdfFile) => PdfTab
  setActivePdfTab: (tabId: string) => void
  closePdfTab: (tabId: string) => void
  addEmptyPdfTab: () => void
  goToPdfHome: () => void
  openGoogleDriveTab: () => void
  movePdfTab: (tabId: string, targetId: string, placeAfter: boolean) => void
}

export type PdfTabStore = PdfTabState & PdfTabActions
