import type { SubmitMode } from '@shared-core/types'

import { Button } from '@shared/ui/components/primitives'
import { ExternalLinkIcon } from '@ui/components/Icons'

import { memo } from 'react'

import SelectorActionBar from '../selectors/components/SelectorActionBar'
import SelectorCardDetails from '../selectors/components/SelectorCardDetails'
import SelectorValidationPanel from '../selectors/components/SelectorValidationPanel'
import { getHealthLabelKey } from '../selectors/selectorMappings'
import type { SelectorView } from '../selectors/selectorView'
import type { SelectorEntry, TranslateFn } from '../selectors/types'

interface PlatformSelectorsSectionProps {
  aiKey: string
  view: SelectorView
  isSaving: boolean
  isDeleting: boolean
  isTesting: boolean
  onOpenSite: (aiKey: string) => void
  onSubmitModeChange: (hostname: string, mode: SubmitMode) => void
  onTestSelectors: (aiKey: string, selectorEntry: SelectorEntry | null, cardId: string) => void
  onDeleteSelectors: (hostname: string) => void
  t: TranslateFn
}

const PlatformSelectorsSection = memo(function PlatformSelectorsSection({
  aiKey,
  view,
  isSaving,
  isDeleting,
  isTesting,
  onOpenSite,
  onSubmitModeChange,
  onTestSelectors,
  onDeleteSelectors,
  t
}: PlatformSelectorsSectionProps) {
  const {
    selectorEntry,
    selectorConfig,
    hasSelectors,
    selectorHealth,
    tone,
    savedHost,
    submitMode,
    canTestOnCurrentTab,
    existingTab,
    validation
  } = view

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={`text-ql-10 rounded-full border px-2 py-0.5 font-medium ${tone.badge}`}>
            {t(getHealthLabelKey(selectorHealth))}
          </span>
          <span className="text-ql-11 text-muted truncate">
            {hasSelectors ? t('selectors_active') : t('no_selectors')}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenSite(aiKey)}
          className="shrink-0 gap-1.5 rounded-lg"
        >
          <ExternalLinkIcon />
          <span className="text-ql-11 font-semibold">{t('selectors_open_site')}</span>
        </Button>
      </div>

      {!hasSelectors && (
        <p className="text-ql-12 text-muted border-border bg-surface rounded-lg border px-3 py-2 leading-relaxed">
          {t('selectors_chrome_hint')}
        </p>
      )}

      <SelectorCardDetails
        savedHost={savedHost}
        existingTab={existingTab}
        selectorHealth={selectorHealth}
        canTestOnCurrentTab={canTestOnCurrentTab}
        submitMode={submitMode}
        hasSelectors={hasSelectors}
        isSaving={isSaving}
        selectorConfig={selectorConfig}
        selectorEntry={selectorEntry}
        onSubmitModeChange={onSubmitModeChange}
        t={t}
      />

      {validation.status !== 'idle' && <SelectorValidationPanel validation={validation} t={t} />}

      <SelectorActionBar
        hasSelectors={hasSelectors}
        canTestOnCurrentTab={canTestOnCurrentTab}
        isTesting={isTesting}
        validation={validation}
        selectorEntry={selectorEntry}
        isDeleting={isDeleting}
        onTestSelectors={() => onTestSelectors(aiKey, selectorEntry, aiKey)}
        onDeleteSelectors={onDeleteSelectors}
        t={t}
      />
    </div>
  )
})

export default PlatformSelectorsSection
