import { BlurFade } from '@app/components/ui/blur-fade'
import {
  Button,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@shared/ui/components/primitives'

import { SearchField, ToggleButton } from '@heroui/react'
import { FileText, MagnifyingGlass, X } from '@phosphor-icons/react'
import { type KeyboardEvent, memo, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

interface PdfSearchBarProps {
  isOpen: boolean
  onToggle: () => void
  keyword: string
  onKeywordChange: (keyword: string) => void
  onSearch: () => void
  onClear: () => void
  /** Matches painted by the renderer for the current query. */
  matchCount?: number
  fileName?: string
  /** `Aa`: match without folding case. */
  caseSensitive?: boolean
  /** Match only whole words. */
  wholeWord?: boolean
  onToggleCaseSensitive?: () => void
  onToggleWholeWord?: () => void
}

function PdfSearchBar({
  isOpen,
  onToggle,
  keyword,
  onKeywordChange,
  onSearch,
  onClear,
  matchCount = 0,
  fileName,
  caseSensitive = false,
  wholeWord = false,
  onToggleCaseSensitive,
  onToggleWholeWord
}: PdfSearchBarProps) {
  const { t } = useTranslation()

  const hasQuery = keyword.trim().length > 0
  const hasNoMatches = hasQuery && matchCount === 0
  // The renderer resets its count when the query empties, but the toolbar must
  // not depend on that timing: an empty field has no matches by definition, so
  // a stale parent value (document switch, one-frame lag after clear) can never
  // paint a number next to an empty query.
  const displayedMatchCount = hasQuery ? matchCount : 0
  const isComposingRef = useRef(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // `autoFocus` focuses the field on mount, but it does not select an existing
  // query. Selecting it here means reopening the bar (or opening the focus-mode
  // copy with the shared query) lets the user type a replacement immediately.
  useEffect(() => {
    if (!isOpen) return
    const input = searchInputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [isOpen])

  // SearchField owns Enter and the clear button. Escape still belongs to the
  // viewer (it closes the whole search band), so it is intercepted before the
  // field's own "clear only" shortcut runs.
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClear()
      return
    }
    if (event.key === 'Enter' && (isComposingRef.current || event.nativeEvent.isComposing)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return (
    <div className="flex h-full w-full items-center justify-center">
      <div className="flex w-full max-w-[380px] min-w-0 items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          // The pill is the search entry point, not a filename label: without
          // the action prefix a screen reader announced only the document.
          aria-label={`${t('search')}: ${fileName || t('pdf_document')}`}
          aria-expanded={isOpen}
          onClick={isOpen ? onClear : onToggle}
          className="group motion-normal border-border bg-surface hover:bg-default @container h-auto min-w-0 flex-1 cursor-pointer justify-start gap-2.5 overflow-hidden rounded-full border px-2.5 py-1 text-left transition-colors"
        >
          <div className="text-muted border-border bg-default flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors">
            <FileText className="h-3.5 w-3.5" />
          </div>

          <div className="flex min-w-0 flex-1 flex-col justify-center @max-[80px]:hidden">
            <span className="text-ql-10 text-muted tracking-ql-label hidden truncate leading-none font-semibold uppercase sm:block">
              {t('reading_now') === 'reading_now' ? 'READING' : t('reading_now')}
            </span>
            <span className="text-ql-12 text-foreground block w-full truncate leading-tight font-medium">
              {fileName || t('pdf_document')}
            </span>
          </div>

          <div className="bg-default h-4 w-px shrink-0 @max-[190px]:hidden" />

          <div className="flex items-center gap-1.5 @max-[190px]:hidden">
            <div className="text-muted group-hover:text-foreground flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors">
              <MagnifyingGlass className="h-3.5 w-3.5" />
            </div>
          </div>
        </Button>
      </div>

      {isOpen && (
        // A floating popover below the toolbar row: opening search keeps the
        // document pill intact and avoids squeezing page navigation and zoom.
        <div
          key="search"
          className="z-dropdown border-border bg-overlay text-foreground absolute top-[calc(100%+0.5rem)] left-1/2 flex w-[min(26rem,calc(100cqw-1rem))] -translate-x-1/2 items-center gap-1.5 rounded-xl border p-2 shadow-[var(--overlay-shadow)]"
        >
          <BlurFade className="flex w-full items-center gap-1.5">
            <SearchField
              fullWidth
              // eslint-disable-next-line jsx-a11y/no-autofocus -- intentional: search bar auto-focuses on open
              autoFocus
              value={keyword}
              onChange={onKeywordChange}
              onSubmit={(value) => {
                if (isComposingRef.current) return
                if (value.trim()) onSearch()
              }}
              // A valid query with no matches is not an invalid field: keep the
              // count's danger tone instead of painting the input as a mistake.
              aria-label={t('search')}
              className="text-ql-12 min-w-0 flex-1"
            >
              <SearchField.Group className="border-field-border bg-field h-8.5 w-full rounded-lg pe-1.5">
                <SearchField.SearchIcon className="text-muted ms-2.5 size-3.5" />
                <SearchField.Input
                  ref={searchInputRef}
                  onKeyDown={handleKeyDown}
                  onCompositionStart={() => {
                    isComposingRef.current = true
                  }}
                  onCompositionEnd={() => {
                    isComposingRef.current = false
                  }}
                  placeholder={t('search_placeholder')}
                  aria-describedby="pdf-search-match-count"
                  className="text-ql-12 min-w-0 px-2"
                />

                {onToggleCaseSensitive && (
                  <ToggleButton
                    isSelected={caseSensitive}
                    onChange={() => onToggleCaseSensitive()}
                    variant="ghost"
                    size="sm"
                    aria-label={t('search_match_case')}
                    className="text-ql-10 me-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 font-semibold md:h-5"
                  >
                    Aa
                  </ToggleButton>
                )}
                {onToggleWholeWord && (
                  <ToggleButton
                    isSelected={wholeWord}
                    onChange={() => onToggleWholeWord()}
                    variant="ghost"
                    size="sm"
                    aria-label={t('search_whole_word')}
                    className="text-ql-10 me-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 font-semibold md:h-5"
                  >
                    W
                  </ToggleButton>
                )}

                {/* Every match is painted at once and there is no next/previous
                    navigation, so there is no "current" match: `1/N` claimed a
                    position that does not exist. The total is the whole truth. */}
                <span
                  id="pdf-search-match-count"
                  data-testid="pdf-search-match-count"
                  aria-live="polite"
                  className={`text-ql-10 shrink-0 px-1.5 font-mono tabular-nums ${
                    hasNoMatches ? 'text-danger font-semibold' : 'text-muted'
                  }`}
                >
                  {displayedMatchCount}
                  {hasNoMatches && <span className="sr-only"> — {t('search_no_results')}</span>}
                </span>

                {keyword ? (
                  <SearchField.ClearButton
                    aria-label={t('clear')}
                    className="text-muted hover:text-foreground me-0.5"
                  />
                ) : null}
              </SearchField.Group>
            </SearchField>

            <div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton
                    type="button"
                    variant="outline"
                    size="compact"
                    onClick={() => keyword.trim() && onSearch()}
                    aria-label={t('search')}
                  >
                    <MagnifyingGlass className="size-3.5" />
                  </IconButton>
                </TooltipTrigger>
                <TooltipContent>{t('search')}</TooltipContent>
              </Tooltip>
            </div>

            <div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton
                    type="button"
                    variant="outline"
                    size="compact"
                    onClick={onClear}
                    className="text-muted hover:border-danger/30 hover:bg-danger/10 hover:text-danger"
                    aria-label={t('close')}
                  >
                    <X className="size-3.5" />
                  </IconButton>
                </TooltipTrigger>
                <TooltipContent>{t('close')}</TooltipContent>
              </Tooltip>
            </div>
          </BlurFade>
        </div>
      )}
    </div>
  )
}

export default memo(PdfSearchBar)
