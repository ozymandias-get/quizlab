import type { AiSelectorConfig, SubmitMode } from '@shared-core/types'

import { ToggleButton, ToggleButtonGroup } from '@heroui/react'
import { memo } from 'react'

import { SUBMIT_MODE_OPTIONS } from '../constants'
import type { SelectorEntry, SelectorHealthState, TranslateFn } from '../types'
import SelectorLocatorHealth from './SelectorLocatorHealth'

interface SelectorCardDetailsProps {
  savedHost: string | null
  existingTab: boolean
  selectorHealth: SelectorHealthState
  canTestOnCurrentTab: boolean
  submitMode: SubmitMode
  hasSelectors: boolean
  isSaving: boolean
  selectorConfig: AiSelectorConfig | null
  selectorEntry: SelectorEntry | null
  onSubmitModeChange: (hostname: string, mode: SubmitMode) => void
  t: TranslateFn
}

const SelectorCardDetails = memo(function SelectorCardDetails({
  savedHost,
  existingTab: hasExistingTab,
  selectorHealth,
  canTestOnCurrentTab,
  submitMode,
  hasSelectors,
  isSaving,
  selectorConfig,
  selectorEntry,
  onSubmitModeChange,
  t
}: SelectorCardDetailsProps) {
  // The summary grid follows the panel's own width, not the window: the settings
  // column is capped at max-w-3xl and narrows with the sidebar, so `md:` could
  // force two columns inside a narrow panel. `SettingsModalContent` declares the
  // container that these queries resolve against.
  return (
    <div className="grid gap-3 @min-[640px]:grid-cols-2">
      <div className="border-border bg-surface-secondary flex flex-col gap-2 rounded-xl border p-4">
        <div className="text-muted flex items-center gap-2">
          <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
            {t('selectors_saved_host_label')}
          </span>
          <span aria-hidden className="bg-border h-px flex-1" />
        </div>

        <div className="flex items-center justify-between gap-3">
          <span
            className="text-ql-13 text-foreground truncate font-semibold"
            title={savedHost ?? undefined}
          >
            {savedHost || t('selectors_host_unavailable')}
          </span>
          {hasExistingTab && (
            <span className="text-ql-10 text-muted border-border/80 bg-surface shrink-0 rounded-full border px-2 py-0.5 font-medium">
              {t('selectors_tab_ready')}
            </span>
          )}
        </div>

        {selectorHealth === 'needs_repick' && (
          <p className="text-ql-12 border-warning/30 bg-warning-soft text-warning-soft-foreground rounded-lg border px-3 py-2 leading-relaxed">
            {t('selectors_repick_warning')}
          </p>
        )}

        {!canTestOnCurrentTab && (
          <p className="text-ql-12 text-muted leading-relaxed">
            {t('selectors_test_requires_active_tab')}
          </p>
        )}
      </div>

      <SelectorLocatorHealth config={selectorConfig} t={t} />

      <div className="border-border bg-surface-secondary flex flex-col gap-2 rounded-xl border p-4 @min-[640px]:col-span-2">
        <div className="text-muted flex items-center gap-2">
          <span className="text-ql-10 tracking-ql-label shrink-0 font-semibold uppercase">
            {t('selectors_submit_mode_label')}
          </span>
          <span aria-hidden className="bg-border h-px flex-1" />
        </div>

        <ToggleButtonGroup
          selectionMode="single"
          disallowEmptySelection
          isDisabled={!hasSelectors || isSaving}
          selectedKeys={[submitMode]}
          onSelectionChange={(keys) => {
            const next = [...keys][0]
            if (typeof next === 'string' && selectorEntry) {
              onSubmitModeChange(selectorEntry.hostname, next as SubmitMode)
            }
          }}
          className="flex w-full flex-wrap justify-start gap-2"
          aria-label={t('selectors_submit_mode_label')}
        >
          {SUBMIT_MODE_OPTIONS.map((option) => (
            <ToggleButton
              key={option.value}
              id={option.value}
              className="text-ql-12 text-muted data-[selected]:border-border-secondary data-[selected]:bg-surface-tertiary data-[selected]:text-foreground hover:bg-surface-tertiary hover:text-foreground h-auto rounded-lg border border-transparent px-3 py-1.5 font-medium data-[selected]:font-semibold"
            >
              {t(option.labelKey)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </div>
    </div>
  )
})
SelectorCardDetails.displayName = 'SelectorCardDetails'

export default SelectorCardDetails
