import type { PdfFile } from '@shared-core/types'

import {
  getDroppedFilePath,
  useRegisterPdfPath,
  useSelectPdf
} from '@platform/electron/api/usePdfApi'

import { useToastActions } from '@app/providers'
import { Logger } from '@shared/lib/logger'

import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { isSamePdfPath } from '../lib/pdfPathIdentity'
import type { PdfTabStore } from '../store/pdfTabStoreUtils'
import type { LastReadingInfo, ResumePdfResult, UseReadingProgressPersistenceReturn } from './types'

interface UsePdfOpenActionsProps extends Pick<
  UseReadingProgressPersistenceReturn,
  | 'upsertLastReadingInfo'
  | 'recordPdfOpened'
  | 'flushPendingReadingProgress'
  | 'recentReadingInfoRef'
> {
  openPdfInTab: PdfTabStore['openPdfInTab']
}

export function usePdfOpenActions({
  openPdfInTab,
  upsertLastReadingInfo,
  recordPdfOpened,
  flushPendingReadingProgress,
  recentReadingInfoRef
}: UsePdfOpenActionsProps) {
  const { showError } = useToastActions()
  const { t } = useTranslation()

  const { mutateAsync: selectPdf } = useSelectPdf()
  const { mutateAsync: registerPdfPath } = useRegisterPdfPath()

  const lastLoadRequestId = useRef<number>(0)

  const handleOpenPdfWithInfo = useCallback(
    (file: PdfFile, initialReadInfo?: Partial<LastReadingInfo>) => {
      openPdfInTab(file)
      if (file.path && file.name) {
        if (initialReadInfo) {
          // Resume: the caller already carries the stored position.
          upsertLastReadingInfo({
            name: file.name,
            path: file.path,
            page: 1,
            totalPages: 0,
            lastOpenedAt: Date.now(),
            ...initialReadInfo
          })
        } else {
          // A plain open must not overwrite a page the user left behind.
          recordPdfOpened({
            name: file.name,
            path: file.path,
            lastOpenedAt: Date.now()
          })
        }
      }
    },
    [openPdfInTab, upsertLastReadingInfo, recordPdfOpened]
  )

  /**
   * Runs one open request under the shared supersession guard: a newer
   * request (or a null result) makes this one drop its result instead of
   * stealing tab focus, and a still-current failure reports `error_pdf_load`.
   * A cancelled picker returns null, not a rejection; reaching the catch
   * means the file could not be read or the IPC call failed.
   */
  const openLatestPdf = useCallback(
    async (load: () => Promise<PdfFile | null>, logLabel: string) => {
      const currentRequestId = ++lastLoadRequestId.current

      try {
        const result = await load()

        if (currentRequestId !== lastLoadRequestId.current || !result) return

        handleOpenPdfWithInfo(result)
      } catch (error) {
        if (currentRequestId === lastLoadRequestId.current) {
          Logger.error(logLabel, error)
          showError('error_pdf_load')
        }
      }
    },
    [handleOpenPdfWithInfo, showError]
  )

  const handleSelectPdf = useCallback(
    () =>
      openLatestPdf(
        () => selectPdf({ filterName: t('pdf_documents') }),
        '[usePdfOpenActions] PDF Selection Error:'
      ),
    [openLatestPdf, selectPdf, t]
  )

  const handlePdfDrop = useCallback(
    async (file: File) => {
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        showError('error_invalid_pdf')
        return
      }

      const filePath = getDroppedFilePath(file)
      if (!filePath) {
        // The drop passed the extension check but Electron could not resolve
        // a path. Silently doing nothing looks like a broken drop handler.
        Logger.warn('[usePdfOpenActions] A dropped PDF has no resolvable path')
        showError('error_pdf_load')
        return
      }

      // The user may have navigated elsewhere while the file registers —
      // `openLatestPdf` drops the result rather than stealing tab focus.
      await openLatestPdf(() => registerPdfPath(filePath), '[usePdfOpenActions] Drop Error:')
    },
    [registerPdfPath, showError, openLatestPdf]
  )

  const resumeLastPdf = useCallback(
    async (path?: string): Promise<ResumePdfResult> => {
      flushPendingReadingProgress()
      const history = recentReadingInfoRef.current
      const target = path ? history.find((entry) => isSamePdfPath(entry.path, path)) : history[0]

      if (!target) {
        return 'missing'
      }

      const currentRequestId = ++lastLoadRequestId.current
      try {
        const result = await registerPdfPath(target.path)
        if (currentRequestId !== lastLoadRequestId.current) {
          // The user switched tabs while the file was being registered; do
          // not yank focus back to the resumed document.
          return 'error'
        }
        if (result) {
          handleOpenPdfWithInfo(result, {
            ...target,
            name: result.name || target.name,
            path: result.path || target.path,
            page: target.page || 1,
            lastOpenedAt: Date.now()
          })
          return 'success'
        } else {
          showError('error_pdf_moved', undefined, { fileName: target.name })
          return 'not_found'
        }
      } catch (error) {
        Logger.error('[usePdfOpenActions] Resume Error:', error)
        const code = (error as { code?: string }).code
        if (code === 'not_found') {
          showError('error_pdf_moved', undefined, { fileName: target.name })
          return 'not_found'
        }
        if (code === 'invalid_input') {
          showError('error_invalid_pdf', undefined, { fileName: target.name })
          return 'error'
        }
        // Unauthorized, unreadable and transport failures are not proof that
        // the file moved: tell the user the load failed instead.
        showError('error_pdf_load', undefined, { fileName: target.name })
        return 'error'
      }
    },
    [
      registerPdfPath,
      showError,
      handleOpenPdfWithInfo,
      flushPendingReadingProgress,
      recentReadingInfoRef
    ]
  )

  return {
    handleSelectPdf,
    handlePdfDrop,
    resumeLastPdf
  }
}
