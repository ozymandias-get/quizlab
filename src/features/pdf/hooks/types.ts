import type { PdfFile } from '@shared-core/types'

export type LastReadingInfo = {
  name: string
  page: number
  totalPages: number
  path: string
  lastOpenedAt?: number
}

export type ResumePdfResult = 'success' | 'not_found' | 'missing' | 'error'

export interface ReadingProgressUpdate {
  path: string
  page?: number
  totalPages?: number
  lastOpenedAt?: number
}

export interface PdfTab {
  id: string
  file: PdfFile | null
  title?: string
  kind?: 'pdf' | 'drive'
  webviewUrl?: string
  viewerSessionKey?: string
}

/**
 * The exact surface `useReadingProgressPersistence` hands its callers.
 *
 * `recentReadingInfo` is the reading-history list the workspace derives its
 * relink target from; naming the entry type here keeps that derivation typed
 * at the barrel boundary instead of inferred through two hook layers.
 */
export interface UseReadingProgressPersistenceReturn {
  recentReadingInfo: LastReadingInfo[]
  recentReadingInfoRef: { current: LastReadingInfo[] }
  getLastReadingInfo: () => LastReadingInfo | null
  getRecentReadingInfo: () => LastReadingInfo[]
  updateReadingProgress: (update: ReadingProgressUpdate) => void
  upsertLastReadingInfo: (info: LastReadingInfo) => void
  recordPdfOpened: (info: { name: string; path: string; lastOpenedAt?: number }) => void
  flushPendingReadingProgress: () => void
  clearLastReading: (path?: string) => void
  restoreRecentReading: (info: LastReadingInfo, index?: number) => void
}

/**
 * The exact surface `usePdfSelection` hands the workspace shell.
 *
 * The persistence fields are inherited rather than redeclared, so
 * `recentReadingInfo` keeps the one `LastReadingInfo[]` definition above at
 * every consumer of the barrel.
 */
export interface UsePdfSelectionReturn extends Pick<
  UseReadingProgressPersistenceReturn,
  | 'recentReadingInfo'
  | 'getLastReadingInfo'
  | 'getRecentReadingInfo'
  | 'updateReadingProgress'
  | 'upsertLastReadingInfo'
  | 'recordPdfOpened'
  | 'clearLastReading'
  | 'restoreRecentReading'
> {
  pdfFile: PdfFile | null
  pdfTabs: PdfTab[]
  activePdfTab: PdfTab | null
  activePdfTabId: string
  setActivePdfTab: (tabId: string) => void
  closePdfTab: (tabId: string) => void
  movePdfTab: (tabId: string, targetId: string, placeAfter: boolean) => void
  handleSelectPdf: () => Promise<void>
  handlePdfDrop: (file: File) => Promise<void>
  resumeLastPdf: (path?: string) => Promise<ResumePdfResult>
  addEmptyPdfTab: () => void
  openGoogleDriveTab: () => void
  activeTabInitialPage: number | undefined
  openPdfInTab: (file: PdfFile) => PdfTab
  goToPdfHome: () => void
}
