import { SearchField } from '@heroui/react'
import { type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

interface HistorySearchFieldProps {
  value: string
  isSearchActive: boolean
  isSearchPending: boolean
  resultCount: number
  inputRef: RefObject<HTMLInputElement | null>
  onChange: (value: string) => void
  onClear: () => void
}

/**
 * Search band of the history modal.
 *
 * The pending flag covers both the debounce and a still-building index, so a
 * partially indexed result set is never shown as complete.
 *
 * The counter and clear button are real SearchField.Group children now, so the
 * input and the trailing rail share one flex line. There is no measured
 * right-padding and no ResizeObserver: the browser computes the space.
 */
function HistorySearchField({
  value,
  isSearchActive,
  isSearchPending,
  resultCount,
  inputRef,
  onChange,
  onClear
}: HistorySearchFieldProps) {
  const { t } = useTranslation()

  return (
    <div className="border-border bg-surface shrink-0 border-b px-4 py-2.5">
      <div className="group/modal-search relative" data-testid="history-search-field">
        <SearchField
          fullWidth
          value={value}
          onChange={onChange}
          onClear={onClear}
          aria-label={t('api_chat_modal_search_placeholder')}
          className="text-ql-13"
        >
          <SearchField.Group className="border-field-border bg-field focus-within:border-focus/60 h-10 w-full rounded-xl transition-colors">
            <SearchField.SearchIcon className="text-muted group-focus-within/modal-search:text-foreground ms-3 size-3.5 transition-colors" />
            <SearchField.Input
              ref={inputRef}
              placeholder={t('api_chat_modal_search_placeholder')}
              className="text-ql-13 min-w-0 px-2"
              data-testid="history-search-input"
            />
            <div
              data-testid="history-search-rail"
              className="flex shrink-0 items-center gap-1 pe-1.5"
            >
              {isSearchActive && (
                <span
                  data-testid="history-search-count"
                  aria-live="polite"
                  aria-label={isSearchPending ? t('api_chat_searching') : undefined}
                  className="text-ql-10 bg-default text-foreground max-w-[9rem] shrink-0 truncate rounded-full px-1.5 py-0.5 font-medium whitespace-nowrap tabular-nums"
                >
                  {isSearchPending ? '…' : t('api_chat_search_results', { count: resultCount })}
                </span>
              )}
              {value && (
                <SearchField.ClearButton
                  aria-label={t('api_chat_clear_search')}
                  className="text-muted hover:text-foreground me-0"
                  data-testid="history-search-clear"
                />
              )}
            </div>
          </SearchField.Group>
        </SearchField>
      </div>
    </div>
  )
}

export default HistorySearchField
