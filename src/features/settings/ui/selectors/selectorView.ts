import { normalizeSubmitMode } from '@shared-core/selectorConfig'
import type { AiPlatform, AiSelectorConfig } from '@shared-core/types'

import { getHealthTone } from '../selectors/selectorMappings'
import {
  findSelectorEntry,
  hasSelectorLocator,
  isValidationCurrent
} from '../selectors/selectorUtils'
import type { SelectorEntry, ValidationState } from '../selectors/types'

interface SelectorViewInput {
  aiKey: string
  ai: AiPlatform
  selectors: Record<string, AiSelectorConfig>
  tabs: ReadonlyArray<{ modelId: string }>
  currentAI: string | null
  hasContent: boolean
  validation: ValidationState | undefined
}

/**
 * Everything the selector section needs about one platform.
 *
 * This is the same derivation the standalone selector card used, moved to a
 * pure function so the unified row and its tests can share it without mounting
 * the old card shell.
 */
export interface SelectorView {
  selectorEntry: SelectorEntry | null
  selectorConfig: AiSelectorConfig | null
  hasSelectors: boolean
  selectorHealth: ReturnType<typeof resolveHealth>
  tone: ReturnType<typeof getHealthTone>
  savedHost: string | null
  submitMode: NonNullable<ReturnType<typeof normalizeSubmitMode>>
  canTestOnCurrentTab: boolean
  existingTab: boolean
  validation: ValidationState
}

function resolveHealth(hasSelectors: boolean, config: AiSelectorConfig | null) {
  return hasSelectors ? (config?.health ?? 'ready') : ('missing' as const)
}

export function resolveSelectorView({
  aiKey,
  ai,
  selectors,
  tabs,
  currentAI,
  hasContent,
  validation
}: SelectorViewInput): SelectorView {
  const selectorEntry = findSelectorEntry(ai, selectors)
  const selectorConfig = selectorEntry?.config ?? null
  const hasSelectors = hasSelectorLocator(selectorConfig)
  const selectorHealth = resolveHealth(hasSelectors, selectorConfig)
  const savedHost =
    selectorEntry?.hostname ||
    selectorConfig?.sourceHostname ||
    selectorConfig?.canonicalHostname ||
    null
  const submitMode = normalizeSubmitMode(selectorConfig?.submitMode) || 'mixed'
  const canTestOnCurrentTab = Boolean(hasSelectors && hasContent && currentAI === aiKey)
  const hasExistingTab = tabs.some((tab) => tab.modelId === aiKey)
  // A stored result belongs to the config it was produced for. A newer config
  // must not sit next to an old "Test successful" panel.
  const currentValidation = isValidationCurrent(validation ?? { status: 'idle' }, selectorConfig)
    ? (validation ?? { status: 'idle' as const })
    : ({ status: 'idle' } as const)

  return {
    selectorEntry,
    selectorConfig,
    hasSelectors,
    selectorHealth,
    tone: getHealthTone(selectorHealth),
    savedHost,
    submitMode,
    canTestOnCurrentTab,
    existingTab: hasExistingTab,
    validation: currentValidation
  }
}
