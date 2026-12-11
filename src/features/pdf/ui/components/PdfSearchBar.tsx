import { cn } from '@shared/lib/uiUtils'

import { SearchField, ToggleButton } from '@heroui/react'
import { Search } from 'lucide-react'
import { type KeyboardEvent, memo, useEffect, useRef, useState } from 'react'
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
  caseSensitive: isCaseSensitive = false,
  wholeWord: isWholeWord = false,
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
  const containerRef = useRef<HTMLDivElement>(null)
  const [isFocused, setIsFocused] = useState(false)
  const showInlineControls = isFocused || hasQuery

  // Select any existing query whenever Ctrl+F / store.open() activates the bar.
  useEffect(() => {
    if (!isOpen) return
    const input = searchInputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [isOpen])

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClear()
      searchInputRef.current?.blur()
      return
    }
    if (event.key === 'Enter' && (isComposingRef.current || event.nativeEvent.isComposing)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return (
    <div ref={containerRef} className="flex w-full max-w-[360px] min-w-0 items-center">
      <SearchField
        fullWidth
        value={keyword}
        onChange={onKeywordChange}
        onBlur={(event) => {
          if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
            setIsFocused(false)
          }
        }}
        onSubmit={(value) => {
          if (isComposingRef.current) return
          if (value.trim()) onSearch()
        }}
        // A valid query with no matches is not an invalid field: keep the
        // count's danger tone instead of painting the input as a mistake.
        aria-label={t('search')}
        className="text-ql-12 min-w-0 flex-1"
      >
        <SearchField.Group
          className={cn(
            'motion-normal ease-standard h-8 w-full rounded-lg border pe-1.5 transition-[background-color,border-color]',
            showInlineControls
              ? 'border-border-secondary bg-surface-secondary'
              : 'border-border/80 bg-background/60 hover:border-border-secondary hover:bg-surface-secondary'
          )}
        >
          <SearchField.SearchIcon className="text-muted ms-2.5 size-3.5 shrink-0" />
          <SearchField.Input
            ref={searchInputRef}
            onFocus={() => {
              setIsFocused(true)
              if (!isOpen) onToggle()
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => {
              isComposingRef.current = true
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false
            }}
            placeholder={t('search_placeholder')}
            aria-describedby="pdf-search-match-count"
            className="text-ql-12 placeholder:text-muted/80 min-w-0 px-2"
          />

          {showInlineControls && (
            <div className="flex shrink-0 items-center gap-0.5">
              {onToggleCaseSensitive && (
                <ToggleButton
                  isSelected={isCaseSensitive}
                  onChange={() => onToggleCaseSensitive()}
                  variant="ghost"
                  size="sm"
                  aria-label={t('search_match_case')}
                  className="text-ql-10 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 font-semibold md:h-5"
                >
                  Aa
                </ToggleButton>
              )}
              {onToggleWholeWord && (
                <ToggleButton
                  isSelected={isWholeWord}
                  onChange={() => onToggleWholeWord()}
                  variant="ghost"
                  size="sm"
                  aria-label={t('search_whole_word')}
                  className="text-ql-10 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 font-semibold md:h-5"
                >
                  W
                </ToggleButton>
              )}

              <span
                id="pdf-search-match-count"
                data-testid="pdf-search-match-count"
                aria-live="polite"
                className={`text-ql-10 shrink-0 px-1 font-mono tabular-nums ${
                  hasNoMatches ? 'text-danger font-semibold' : 'text-muted'
                }`}
              >
                {displayedMatchCount}
                {hasNoMatches && <span className="sr-only"> — {t('search_no_results')}</span>}
              </span>

              {keyword ? (
                <SearchField.ClearButton
                  aria-label={t('clear')}
                  className="text-muted hover:text-foreground"
                />
              ) : null}

              {hasQuery && (
                <button
                  type="button"
                  onClick={() => keyword.trim() && onSearch()}
                  aria-label={t('search')}
                  className="text-muted hover:bg-surface-tertiary hover:text-foreground focus-visible:ring-focus inline-flex size-5 shrink-0 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <Search className="size-3" aria-hidden />
                </button>
              )}
            </div>
          )}
        </SearchField.Group>
      </SearchField>
    </div>
  )
}

export default memo(PdfSearchBar)
