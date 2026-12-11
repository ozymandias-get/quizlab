import { Input } from '@app/components/ui/input'
import {
  Button,
  IconButton,
  ToolbarGroup,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'

import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import { memo, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** Page position + navigation the toolbar and the page-nav control share identically. */
export interface PdfPageNavigationProps {
  currentPage: number
  totalPages: number
  onPreviousPage: () => void
  onNextPage: () => void
  onJumpToPage: (page: number) => void
}

interface PdfPageNavProps extends PdfPageNavigationProps {
  /** Stable identity of the open document, used to cancel a pending page edit. */
  documentId?: string | null
}

/** Only digits, so `12abc` is rejected instead of being read as page 12. */
const PAGE_INPUT_PATTERN = /^\d+$/

function PdfPageNav({
  currentPage,
  totalPages,
  documentId,
  onPreviousPage,
  onNextPage,
  onJumpToPage
}: PdfPageNavProps) {
  const { t } = useTranslation()
  const [isEditingPage, setIsEditingPage] = useState(false)
  const [pageInputValue, setPageInputValue] = useState('')
  const [isPageInvalid, setIsPageInvalid] = useState(false)
  const [shouldShowRevertNotice, setShouldShowRevertNotice] = useState(false)
  const isPageEditActiveRef = useRef(false)
  const pageInputRef = useRef<HTMLInputElement>(null)
  const pageButtonRef = useRef<HTMLButtonElement>(null)
  // Escape dismisses the editor and must not drop keyboard focus on <body>.
  const restoreFocusRef = useRef(false)
  const pageErrorId = useId()
  const revertNoticeId = useId()
  const documentIdRef = useRef(documentId)
  const revertNoticeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!isEditingPage) return
    pageInputRef.current?.focus()
    pageInputRef.current?.select()
  }, [isEditingPage])

  // The display button replaces the input after Escape; focus it once it is
  // actually mounted.
  useEffect(() => {
    if (isEditingPage || !restoreFocusRef.current) return
    restoreFocusRef.current = false
    pageButtonRef.current?.focus()
  }, [isEditingPage])

  const clearRevertNotice = useCallback(() => {
    if (revertNoticeTimeoutRef.current) {
      clearTimeout(revertNoticeTimeoutRef.current)
      revertNoticeTimeoutRef.current = null
    }
    setShouldShowRevertNotice(false)
  }, [])

  const announceRevert = useCallback(() => {
    clearRevertNotice()
    setShouldShowRevertNotice(true)
    revertNoticeTimeoutRef.current = setTimeout(() => {
      revertNoticeTimeoutRef.current = null
      setShouldShowRevertNotice(false)
    }, 4000)
  }, [clearRevertNotice])

  useEffect(
    () => () => {
      if (revertNoticeTimeoutRef.current) clearTimeout(revertNoticeTimeoutRef.current)
    },
    []
  )

  const startPageInput = useCallback(() => {
    clearRevertNotice()
    setPageInputValue(String(currentPage))
    setIsPageInvalid(false)
    isPageEditActiveRef.current = true
    setIsEditingPage(true)
  }, [clearRevertNotice, currentPage])

  const cancelPageInput = useCallback(() => {
    isPageEditActiveRef.current = false
    setIsPageInvalid(false)
    setIsEditingPage(false)
    setPageInputValue('')
  }, [])

  // A different document must never inherit the previous document's open page
  // editor or draft value. `currentPage` is deliberately not a dependency: a
  // page change inside the same document should not close the editor.
  useEffect(() => {
    if (documentIdRef.current === documentId) return
    documentIdRef.current = documentId
    cancelPageInput()
    clearRevertNotice()
  }, [cancelPageInput, clearRevertNotice, documentId])

  const readPageInput = useCallback((): number | null => {
    const trimmed = pageInputValue.trim()
    const page = PAGE_INPUT_PATTERN.test(trimmed) ? Number(trimmed) : Number.NaN
    return isNaN(page) || page < 1 || page > totalPages ? null : page
  }, [pageInputValue, totalPages])

  // The page the steppers act on: the typed value while it parses, else the
  // live page. Read once per render for the stepper buttons and `stepPage`.
  const stepBasePage = readPageInput() ?? currentPage

  /**
   * ArrowUp/ArrowDown and the tiny stepper buttons move one page without
   * leaving the editor; the typed value stays in the box so a user can keep
   * stepping from where they are.
   */
  const stepPage = useCallback(
    (delta: number) => {
      const next = Math.min(totalPages, Math.max(1, stepBasePage + delta))
      setIsPageInvalid(false)
      setPageInputValue(String(next))
      onJumpToPage(next)
    },
    [onJumpToPage, stepBasePage, totalPages]
  )

  /** Enter: invalid input stays open with a visible, announced error. */
  const submitPageInput = useCallback(() => {
    if (!isPageEditActiveRef.current) return
    const page = readPageInput()

    if (page === null) {
      setIsPageInvalid(true)
      return
    }

    clearRevertNotice()
    isPageEditActiveRef.current = false
    setIsPageInvalid(false)
    onJumpToPage(page)
    // The input unmounts below; without this flag focus would fall to the body,
    // unlike Escape which already hands it back to the page button.
    restoreFocusRef.current = true
    setIsEditingPage(false)
  }, [clearRevertNotice, onJumpToPage, readPageInput])

  /**
   * Blur: the user moved on. Commit a valid value, but never leave an empty
   * invalid field behind with no focus — revert instead. Enter keeps the field
   * open so the error can be read and corrected; blur closes it, so it shows a
   * short message naming the page that was kept. Both paths now explain the
   * rejection instead of one silently discarding the input.
   */
  const handleBlur = useCallback(() => {
    if (!isPageEditActiveRef.current) return
    const page = readPageInput()
    if (page === null) {
      cancelPageInput()
      announceRevert()
      return
    }
    clearRevertNotice()
    isPageEditActiveRef.current = false
    setIsPageInvalid(false)
    onJumpToPage(page)
    setIsEditingPage(false)
  }, [announceRevert, cancelPageInput, clearRevertNotice, onJumpToPage, readPageInput])

  return (
    <ToolbarGroup className="border-border/80 bg-surface-secondary/70">
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            variant="ghost"
            size="compact"
            onClick={onPreviousPage}
            disabled={currentPage <= 1}
            className="text-muted hover:bg-surface-tertiary/70 hover:text-foreground"
            aria-label={t('prev_page')}
          >
            <ChevronLeft className="size-3.5" />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent>{t('prev_page')}</TooltipContent>
      </Tooltip>

      {isEditingPage ? (
        <span className="relative inline-flex">
          <Input
            ref={pageInputRef}
            type="text"
            inputMode="numeric"
            size="sm"
            value={pageInputValue}
            onChange={(e) => {
              // Keep the raw text. Filtering it here silently turned a pasted
              // "12abc" into page 12, which is exactly what PAGE_INPUT_PATTERN
              // exists to reject.
              setPageInputValue(e.target.value)
              if (isPageInvalid) setIsPageInvalid(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submitPageInput()
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                stepPage(1)
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                stepPage(-1)
              } else if (e.key === 'Escape') {
                restoreFocusRef.current = true
                cancelPageInput()
              }
            }}
            onBlur={handleBlur}
            aria-invalid={isPageInvalid || undefined}
            aria-describedby={isPageInvalid ? pageErrorId : undefined}
            className="text-ql-12 @max-[430px]:text-ql-10 border-border bg-surface h-7 rounded-md py-0.5 pr-6 pl-1.5 text-center font-medium tabular-nums"
            style={{
              width: `${totalPages.toString().length + 2}ch`,
              minWidth: '54px'
            }}
          />
          <span className="absolute top-1/2 right-0.5 flex -translate-y-1/2 flex-col">
            {([1, -1] as const).map((delta) => (
              <button
                key={delta}
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => stepPage(delta)}
                disabled={delta > 0 ? stepBasePage >= totalPages : stepBasePage <= 1}
                aria-label={t(delta > 0 ? 'page_step_up' : 'page_step_down')}
                className="text-muted hover:text-foreground hover:bg-default flex h-3.5 w-5 items-center justify-center rounded-sm disabled:pointer-events-none disabled:opacity-30"
              >
                {delta > 0 ? (
                  <ChevronUp className="size-2.5" />
                ) : (
                  <ChevronDown className="size-2.5" />
                )}
              </button>
            ))}
          </span>
          {isPageInvalid && (
            <span
              id={pageErrorId}
              role="alert"
              className="border-danger/30 text-danger text-ql-11 z-dropdown bg-overlay shadow-overlay absolute bottom-full left-1/2 mb-2 w-max max-w-64 -translate-x-1/2 rounded-md border px-2 py-1 text-center"
            >
              {t('page_input_range', { max: String(totalPages) })}
            </span>
          )}
        </span>
      ) : (
        <span className="relative inline-flex">
          <Button
            ref={pageButtonRef}
            type="button"
            variant="ghost"
            size="xs"
            onClick={startPageInput}
            aria-describedby={shouldShowRevertNotice ? revertNoticeId : undefined}
            className="text-ql-12 text-foreground @max-[430px]:text-ql-10 hover:bg-surface-tertiary/70 data-[hovered=true]:bg-surface-tertiary/70 h-7 min-w-[46px] cursor-text rounded-md border-0 bg-transparent px-2 text-center font-medium tabular-nums [--button-bg-hover:transparent] [--button-bg-pressed:transparent] active:scale-100 data-[pressed=true]:scale-100"
          >
            {currentPage} <span className="text-muted/70 mx-0.5">/</span>{' '}
            <span className="text-muted">{totalPages}</span>
          </Button>
          {shouldShowRevertNotice && (
            <span
              id={revertNoticeId}
              role="alert"
              className="border-danger/30 text-danger text-ql-11 z-dropdown bg-overlay shadow-overlay absolute bottom-full left-1/2 mb-2 w-max max-w-64 -translate-x-1/2 rounded-md border px-2 py-1 text-center"
            >
              {t('page_input_reverted', {
                page: String(currentPage),
                max: String(totalPages)
              })}
            </span>
          )}
        </span>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            variant="ghost"
            size="compact"
            onClick={onNextPage}
            disabled={currentPage >= totalPages}
            className="text-muted hover:bg-surface-tertiary/70 hover:text-foreground"
            aria-label={t('next_page')}
          >
            <ChevronRight className="size-3.5" />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent>{t('next_page')}</TooltipContent>
      </Tooltip>
    </ToolbarGroup>
  )
}

export default memo(PdfPageNav)
