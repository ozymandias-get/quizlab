import { SearchField } from '@heroui/react'
import { memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

interface AiHomeHeroProps {
  /** Compact Chrome session signal rendered beside the title. */
  chromeStatus?: ReactNode
  onSearchChange?: (value: string) => void
  searchQuery?: string
}

/**
 * Compact AI Home header.
 *
 * The previous hero repeated the open-tab list that the tab strip already owns,
 * counted them, and paid for a blurred gradient behind all of it. Platform
 * access is the home page's job, so only the title, the Chrome session signal
 * and the search field remain.
 */
const AiHomeHero = memo(function AiHomeHero({
  chromeStatus,
  onSearchChange,
  searchQuery = ''
}: AiHomeHeroProps) {
  const { t } = useTranslation()

  return (
    <section className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h1 className="text-foreground text-ql-16 tracking-ql-tight font-semibold">
          {t('ai_home.platforms_title')}
        </h1>
        {chromeStatus}
      </div>

      {onSearchChange && (
        <SearchField
          fullWidth
          value={searchQuery}
          onChange={onSearchChange}
          onClear={() => onSearchChange('')}
          aria-label={t('ai_home.search_placeholder')}
        >
          <SearchField.Group className="border-border/80 bg-default/40 focus-within:border-focus/60 h-9 w-full rounded-xl transition-colors">
            <SearchField.SearchIcon className="text-muted ms-3.5 size-4" />
            <SearchField.Input
              placeholder={t('ai_home.search_placeholder')}
              className="text-ql-13 text-foreground placeholder:text-muted/70 h-9 px-3"
            />
            {searchQuery && (
              <div className="me-2 flex shrink-0 items-center gap-1.5">
                <kbd className="border-border/80 bg-surface text-ql-10 text-muted hidden rounded border px-1.5 py-0.5 font-mono sm:inline-block">
                  Esc
                </kbd>
                <SearchField.ClearButton
                  aria-label={t('ai_home.search_clear')}
                  className="text-muted hover:text-foreground"
                />
              </div>
            )}
          </SearchField.Group>
        </SearchField>
      )}
    </section>
  )
})

export default AiHomeHero
