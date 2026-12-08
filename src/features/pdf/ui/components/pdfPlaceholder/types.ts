import type { LastReadingInfo } from '@features/pdf/hooks/types'

export type SortMode = 'recent' | 'name'
export type RecentItemView = LastReadingInfo & { originalIndex: number }

export interface RecentItemGroup {
  id: string
  labelKey: string | null
  items: RecentItemView[]
}

/**
 * Presentation + per-item actions the recent list and each of its rows carry
 * identically. Defined once here so the two prop interfaces cannot drift
 * apart; each extends this bundle with its own fields.
 */
export interface RecentItemCommonProps {
  t: (key: string, params?: Record<string, string>) => string
  language: string
  onResume: (item: RecentItemView) => Promise<void>
  onRelink?: (item: RecentItemView) => Promise<void>
  onRemove: (item: RecentItemView) => void
}
