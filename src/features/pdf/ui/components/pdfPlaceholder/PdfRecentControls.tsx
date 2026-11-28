import { Input } from '@app/components/ui/input'
import { IconButton, WithTooltip } from '@shared/ui/components/primitives'

import { ListBox, Select } from '@heroui/react'
import type { TFunction } from 'i18next'
import { ArrowUpDown, History, Search, Trash2 } from 'lucide-react'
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
  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => onSearchQueryChange(event.target.value),
    [onSearchQueryChange]
  )
  const handleSortChange = useCallback(
    (sortValue: string) => onSortModeChange(sortValue as SortMode),
    [onSortModeChange]
  )

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <History className="text-muted h-3.5 w-3.5 shrink-0" />
          <h3 className="text-ql-13 text-foreground truncate font-semibold">
            {t('resume_reading')}
          </h3>
          {recentCount > 0 && (
            <span
              className="text-ql-11 border-border bg-default text-muted inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 tabular-nums"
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
              <Trash2 className="h-3.5 w-3.5" />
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
            <Search className="h-3.5 w-3.5" />
          </IconButton>

          <div
            className={`${isMobileSearchOpen ? 'flex' : 'hidden'} text-ql-12 min-w-0 flex-1 @max-[440px]:order-last @max-[440px]:basis-full @min-[440px]:flex`}
          >
            <div className="relative w-full">
              <Search className="text-muted pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={handleSearchChange}
                placeholder={t('search_recent_placeholder')}
                size="sm"
                className="pl-7"
                aria-label={t('search_recent')}
              />
            </div>
          </div>

          <Select
            selectedKey={sortMode}
            onSelectionChange={(key) => handleSortChange(String(key))}
            aria-label={t('sort_recent_list')}
          >
            <Select.Trigger className="text-foreground h-7 shrink-0 gap-1.5 px-2.5 pr-2 [&_svg]:size-3.5">
              <ArrowUpDown className="text-muted pointer-events-none shrink-0" />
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
