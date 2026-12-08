import type { SubmitMode } from '@shared-core/types'

import type { SelectorEntry } from '../selectors/types'

/**
 * Selector callbacks shared by the platform details panel and its selectors
 * section. `PlatformDetails` forwards these four handlers unchanged into
 * `PlatformSelectorsSection`, so their signatures live here once instead of
 * being spelled out in both prop interfaces.
 */
export interface PlatformSelectorActions {
  onOpenSite: (aiKey: string) => void
  onSubmitModeChange: (hostname: string, mode: SubmitMode) => void
  onTestSelectors: (aiKey: string, selectorEntry: SelectorEntry | null, cardId: string) => void
  onDeleteSelectors: (hostname: string) => void
}
