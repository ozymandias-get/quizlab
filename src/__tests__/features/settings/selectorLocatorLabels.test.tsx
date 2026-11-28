/**
 * The field labels of the Selectors card.
 *
 * Both components name their label through a prop, and a translation key that
 * is passed that way is invisible to every other gate: the compiler cannot see
 * it and the bundle tests only compare the two languages against each other.
 * A locale entry that is deleted while a component still names it therefore
 * renders the raw key in the settings panel and nothing fails.
 *
 * The test asserts the translations the panel shows, not the key it passes, so
 * renaming the key stays free and losing the translation does not.
 */
import '@shared/i18n/i18next'

import SelectorLocatorHealth from '@features/settings/ui/selectors/components/SelectorLocatorHealth'
import SelectorValidationPanel from '@features/settings/ui/selectors/components/SelectorValidationPanel'
import type { TranslateFn, ValidationState } from '@features/settings/ui/selectors/types'
import type {
  AiSelectorConfig,
  AutomationExecutionDiagnostics,
  AutomationSelectorDiagnostics
} from '@shared-core/types'

import { render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { afterAll, describe, expect, it } from 'vitest'

const translate: TranslateFn = (key, params) => i18next.t(key, params ?? {}) as string

const CONFIG: AiSelectorConfig = {
  version: 2,
  input: '#prompt-textarea',
  inputCandidates: ['#prompt-textarea'],
  button: '[data-testid="send-button"]',
  buttonCandidates: ['[data-testid="send-button"]'],
  health: 'ready'
}

const LOCATOR_DIAGNOSTICS: AutomationSelectorDiagnostics = {
  requestedSelector: '#prompt-textarea',
  matchedSelector: '#prompt-textarea',
  strategy: 'direct',
  durationMs: 4,
  waitIterations: 1,
  cacheHits: 0,
  cacheInvalidations: 0,
  interactiveRequired: false
}

const VALIDATION: ValidationState = {
  status: 'success',
  diagnostics: {
    kind: 'validate',
    pageUrl: 'https://chatgpt.com/',
    totalMs: 8,
    input: LOCATOR_DIAGNOSTICS,
    button: { ...LOCATOR_DIAGNOSTICS, requestedSelector: '[data-testid="send-button"]' },
    setInputMs: 0,
    submitMs: 0,
    error: null
  } satisfies AutomationExecutionDiagnostics
}

describe('selectors card field labels', () => {
  afterAll(async () => {
    await i18next.changeLanguage('en')
  })

  it.each([
    ['en', 'Input', 'Submit Button'],
    ['tr', 'Girdi', 'Gönder Butonu']
  ] as const)('renders the locator labels in %s', async (language, inputLabel, buttonLabel) => {
    await i18next.changeLanguage(language)

    render(
      <>
        <SelectorLocatorHealth config={CONFIG} t={translate} />
        <SelectorValidationPanel validation={VALIDATION} t={translate} />
      </>
    )

    // Both the health row of the technical details and the button tile of the
    // validation result name the send-button locator. Neither may fall back to
    // the raw key.
    expect(screen.getAllByText(inputLabel).length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText(buttonLabel).length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(/^(button|picker_el_submit)_?label$/)).not.toBeInTheDocument()
  })
})
