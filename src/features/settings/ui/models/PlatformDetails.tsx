import type { AiPlatform, SubmitMode } from '@shared-core/types'
import type { SiteSessionView } from '@shared-core/types/siteSession'

import { ToggleButton, ToggleButtonGroup } from '@heroui/react'
import { memo, useState } from 'react'

import type { SelectorView } from '../selectors/selectorView'
import type { SelectorEntry, TranslateFn } from '../selectors/types'
import type { SiteSessionQueryState } from '../siteSessions/types'
import PlatformGeneralSection from './PlatformGeneralSection'
import PlatformSelectorsSection from './PlatformSelectorsSection'
import PlatformSessionSection from './PlatformSessionSection'

type PlatformSection = 'general' | 'selectors' | 'session'

interface PlatformDetailsProps {
  aiKey: string
  site: AiPlatform
  t: TranslateFn
  isEnabled: boolean
  isDefault: boolean
  isDeleting: boolean
  isClearingData: boolean
  onSetDefault: () => void
  onClearData: () => void
  onDelete: () => void
  selectorView: SelectorView
  isSavingSelectors: boolean
  isDeletingSelectors: boolean
  isTestingSelectors: boolean
  onOpenSite: (aiKey: string) => void
  onSubmitModeChange: (hostname: string, mode: SubmitMode) => void
  onTestSelectors: (aiKey: string, selectorEntry: SelectorEntry | null, cardId: string) => void
  onDeleteSelectors: (hostname: string) => void
  sessionView: SiteSessionView | null
  sessionQueryState: SiteSessionQueryState
  isGoogleSharedSession: boolean
  isSessionBusy: boolean
  onToggleSession: (siteId: string) => void
  onManageGoogleSession: () => void
}

/**
 * The three sections of one expanded platform.
 *
 * A segmented control (the same ToggleButtonGroup the rest of settings uses)
 * is enough here: only the selected section renders, so the heavy selector and
 * session panels stay out of the list until the user asks for them.
 */
const PlatformDetails = memo(function PlatformDetails({
  aiKey,
  site,
  t,
  isEnabled,
  isDefault,
  isDeleting,
  isClearingData,
  onSetDefault,
  onClearData,
  onDelete,
  selectorView,
  isSavingSelectors,
  isDeletingSelectors,
  isTestingSelectors,
  onOpenSite,
  onSubmitModeChange,
  onTestSelectors,
  onDeleteSelectors,
  sessionView,
  sessionQueryState,
  isGoogleSharedSession,
  isSessionBusy,
  onToggleSession,
  onManageGoogleSession
}: PlatformDetailsProps) {
  const [section, setSection] = useState<PlatformSection>('general')
  // The first section is part of the panel's own open animation. Only a later
  // switch gets the short content fade, so the two opacity layers never stack.
  const [hasChangedSection, setHasChangedSection] = useState(false)

  return (
    <div className="flex flex-col gap-3">
      <ToggleButtonGroup
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[section]}
        onSelectionChange={(keys) => {
          const next = [...keys][0]
          if (typeof next === 'string' && next !== section) {
            setHasChangedSection(true)
            setSection(next as PlatformSection)
          }
        }}
        className="border-border bg-surface flex w-fit max-w-full flex-wrap gap-1 rounded-lg border p-1"
        aria-label={t('ai_platform_sections_label')}
      >
        <ToggleButton
          id="general"
          className="text-ql-11 text-muted data-[selected]:border-border-secondary data-[selected]:bg-surface-tertiary data-[selected]:text-foreground hover:bg-surface-tertiary hover:text-foreground h-auto rounded-md border border-transparent px-3 py-1.5 font-medium data-[selected]:font-semibold"
        >
          {t('ai_platform_tab_general')}
        </ToggleButton>
        <ToggleButton
          id="selectors"
          className="text-ql-11 text-muted data-[selected]:border-border-secondary data-[selected]:bg-surface-tertiary data-[selected]:text-foreground hover:bg-surface-tertiary hover:text-foreground h-auto rounded-md border border-transparent px-3 py-1.5 font-medium data-[selected]:font-semibold"
        >
          {t('ai_platform_tab_selectors')}
        </ToggleButton>
        <ToggleButton
          id="session"
          className="text-ql-11 text-muted data-[selected]:border-border-secondary data-[selected]:bg-surface-tertiary data-[selected]:text-foreground hover:bg-surface-tertiary hover:text-foreground h-auto rounded-md border border-transparent px-3 py-1.5 font-medium data-[selected]:font-semibold"
        >
          {t('ai_platform_tab_session')}
        </ToggleButton>
      </ToggleButtonGroup>

      <div
        key={section}
        className={hasChangedSection ? 'animate-fade-in motion-reduce:animate-none' : undefined}
      >
        {section === 'general' && (
          <PlatformGeneralSection
            site={site}
            isEnabled={isEnabled}
            isDefault={isDefault}
            isDeleting={isDeleting}
            isClearingData={isClearingData}
            onSetDefault={onSetDefault}
            onClearData={onClearData}
            onDelete={onDelete}
            t={t}
          />
        )}

        {section === 'selectors' && (
          <PlatformSelectorsSection
            aiKey={aiKey}
            view={selectorView}
            isSaving={isSavingSelectors}
            isDeleting={isDeletingSelectors}
            isTesting={isTestingSelectors}
            onOpenSite={onOpenSite}
            onSubmitModeChange={onSubmitModeChange}
            onTestSelectors={onTestSelectors}
            onDeleteSelectors={onDeleteSelectors}
            t={t}
          />
        )}

        {section === 'session' && (
          <PlatformSessionSection
            view={sessionView}
            queryState={sessionQueryState}
            isGoogleShared={isGoogleSharedSession}
            isBusy={isSessionBusy}
            onToggle={onToggleSession}
            onManageGoogle={onManageGoogleSession}
            t={t}
          />
        )}
      </div>
    </div>
  )
})

export default PlatformDetails
