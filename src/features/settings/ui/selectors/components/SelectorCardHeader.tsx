import { Button } from '@shared/ui/components/primitives'
import { CheckIcon, ExternalLinkIcon, GlobeIcon } from '@ui/components/Icons'

import { Disclosure } from '@heroui/react'
import { ChevronRight } from 'lucide-react'
import { memo } from 'react'

import { getAiPlatformIcon, getAiPlatformLabel } from '../../shared/aiPlatformPresentation'
import { getHealthLabelKey } from '../selectorMappings'
import type { AiEntry, HealthTone, SelectorHealthState, TranslateFn } from '../types'

interface SelectorCardHeaderProps {
  aiEntry: AiEntry
  cardId: string
  hasSelectors: boolean
  savedHost: string | null
  selectorHealth: SelectorHealthState
  tone: HealthTone
  isExpanded: boolean
  onOpenSite: (aiKey: string, cardId: string) => void
  t: TranslateFn
}

const SelectorCardHeader = memo(function SelectorCardHeader({
  aiEntry,
  cardId,
  hasSelectors,
  savedHost,
  selectorHealth,
  tone,
  isExpanded,
  onOpenSite,
  t
}: SelectorCardHeaderProps) {
  const { key, ai } = aiEntry

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Disclosure.Heading level={4} className="flex min-w-0 flex-1">
        <Disclosure.Trigger className="focus-visible:ring-focus flex w-full min-w-0 items-center gap-3 rounded-lg text-left transition-colors focus-visible:ring-2 focus-visible:outline-none">
          <div className="relative shrink-0">
            <div
              className={`flex size-8 items-center justify-center rounded-lg border transition-colors ${tone.icon} `}
            >
              {getAiPlatformIcon(ai, key, <GlobeIcon className="h-4 w-4" />)}
            </div>

            {hasSelectors && selectorHealth === 'ready' && (
              <div className="border-surface-secondary absolute -top-1 -right-1 rounded-full border-2 bg-emerald-500 p-[1px]">
                <CheckIcon className="h-2.5 w-2.5 text-black" strokeWidth={4} />
              </div>
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ql-13 text-foreground truncate font-semibold">
                {getAiPlatformLabel(ai, key)}
              </span>
              <span
                className={`text-ql-10 rounded-full border px-2 py-0.5 font-medium ${tone.badge}`}
              >
                {t(getHealthLabelKey(selectorHealth))}
              </span>
            </div>
            <div className="text-ql-12 text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{hasSelectors ? t('selectors_active') : t('no_selectors')}</span>
              {savedHost && <span>{t('selectors_saved_host', { host: savedHost })}</span>}
            </div>
          </div>
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenSite(key, cardId)}
          className="gap-1.5 rounded-lg"
        >
          <ExternalLinkIcon />
          <span className="text-ql-11 font-semibold">{t('selectors_open_site')}</span>
        </Button>

        <Disclosure.Trigger
          aria-label={isExpanded ? t('ai_send_collapse') : t('ai_send_expand')}
          className="text-muted hover:bg-default hover:text-foreground focus-visible:ring-focus/70 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          <Disclosure.Indicator className="ms-0 size-4 shrink-0 data-[expanded=true]:rotate-90">
            <ChevronRight className="size-4" />
          </Disclosure.Indicator>
        </Disclosure.Trigger>
      </div>
    </div>
  )
})
SelectorCardHeader.displayName = 'SelectorCardHeader'

export default SelectorCardHeader
