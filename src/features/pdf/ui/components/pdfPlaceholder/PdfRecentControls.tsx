import { IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { ListBox, SearchField, Select } from '@heroui/react'
import { ArrowsDownUp, ClockCounterClockwise, MagnifyingGlass, Trash } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import { memo, useCallback } from 'react'

import type { SortMode } from './types'

interface PdfRecentControlsProps {
  t: TFunction
  recentCount: number
  shouldShowAdvancedControls: boolean
  searchQuery: string
  sortMode: SortMode
  isMobileSearchOpen: boolean
  canClear: boolean
  onSearchQueryChange: (searchQuery: string) => void
  onSortModeChange: (sortValue: SortMode) => void
  onToggleMobileSearch: () => void
  onClearAll: () => void
}

function PdfRecentControls({
  t,
  recentCount,
  shouldShowAdvancedControls,
  searchQuery,
  sortMode,
  isMobileSearchOpen,
  canClear,
  onSearchQueryChange,
  onSortModeChange,
  onToggleMobileSearch,
  onClearAll
}: PdfRecentControlsProps) {
  const handleSortChange = useCallback(
    (sortValue: string) => onSortModeChange(sortValue as SortMode),
    [onSortModeChange]
  )

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="border-border/80 bg-default/70 text-muted flex size-7 shrink-0 items-center justify-center rounded-lg border">
            <ClockCounterClockwise className="h-3.5 w-3.5" />
          </span>
          <h3 className="text-ql-13 text-foreground truncate font-semibold">
            {t('resume_reading')}
          </h3>
          {recentCount > 0 && (
            <span
              className="text-ql-11 border-border/80 bg-default/70 text-muted inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 font-medium tabular-nums"
              aria-label={t('recent_count_aria', { count: recentCount })}
            >
              {recentCount}
            </span>
          )}
        </div>
        {recentCount > 0 && canClear && (
          <WithTooltip label={t('clear_recent')}>
            <IconButton
              type="button"
              variant="ghost"
              size="compact"
              onClick={onClearAll}
              className="text-muted hover:bg-danger/10 hover:text-danger focus-visible:ring-danger/20"
              aria-label={t('clear_recent')}
            >
              <Trash className="h-3.5 w-3.5" />
            </IconButton>
          </WithTooltip>
        )}
      </div>

      {shouldShowAdvancedControls && recentCount > 0 && (
        /* The 440px query must describe the control row, not the whole
           placeholder: in the two-column history layout this row can be much
           narrower than its container. */
        <div className="@container flex flex-wrap items-center gap-2">
          <IconButton
            type="button"
            variant="outline"
            size="compact"
            onClick={onToggleMobileSearch}
            className="text-muted @min-[440px]:hidden"
            aria-label={t('search_recent')}
          >
            <MagnifyingGlass className="h-3.5 w-3.5" />
          </IconButton>

          <div
            className={`${isMobileSearchOpen ? 'flex' : 'hidden'} text-ql-12 min-w-0 flex-1 @max-[440px]:order-last @max-[440px]:basis-full @min-[440px]:flex`}
          >
            <SearchField
              fullWidth
              value={searchQuery}
              onChange={onSearchQueryChange}
              aria-label={t('search_recent')}
            >
              <SearchField.Group className="border-border/80 bg-default/40 focus-within:border-focus/60 focus-within:bg-default/60 h-8 w-full rounded-lg transition-colors">
                <SearchField.SearchIcon className="text-muted ms-2.5 size-3.5" />
                <SearchField.Input
                  placeholder={t('search_recent_placeholder')}
                  className="text-ql-12 min-w-0 px-1.5"
                />
              </SearchField.Group>
            </SearchField>
          </div>

          <Select
            selectedKey={sortMode}
            onSelectionChange={(key) => handleSortChange(String(key))}
            aria-label={t('sort_recent_list')}
          >
            <Select.Trigger className="border-border/80 bg-default/40 hover:bg-default/70 hover:border-border-secondary text-foreground text-ql-12 h-8 min-h-8 shrink-0 items-center gap-1.5 rounded-lg border py-0 ps-2.5 pe-7 transition-colors [&_svg]:size-3.5">
              <ArrowsDownUp className="text-muted pointer-events-none shrink-0" />
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover
              data-escape-owned=""
              placement="bottom start"
              offset={4}
              className="min-w-[9rem]"
            >
              <ListBox>
                <ListBox.Item id="recent" textValue={t('sort_recent')}>
                  {t('sort_recent')}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id="name" textValue={t('sort_name')}>
                  {t('sort_name')}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      )}
    </>
  )
}

export default memo(PdfRecentControls)
