/**
 * Platform selector self-healing health.
 *
 * The user-facing contract of the feature: after an automatic repair the
 * section has to say so ("Auto-repaired" + confidence + when), a locator that
 * could not be healed has to say "Re-pick needed", and a locator that still
 * works must keep saying "Ready". Internal strategy names and counters must not
 * leak in.
 */
import type { AiPlatform, AiSelectorConfig } from '@shared-core/types'

import PlatformSelectorsSection from '@features/settings/ui/models/PlatformSelectorsSection'
import { resolveSelectorView } from '@features/settings/ui/selectors/selectorView'

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key
  })
}))

const ai = {
  id: 'chatgpt',
  icon: 'chatgpt',
  displayName: 'ChatGPT',
  name: 'ChatGPT',
  url: 'https://chat.openai.com'
} satisfies AiPlatform

const t = (key: string, params?: Record<string, string>) =>
  params ? `${key} ${Object.values(params).join(' ')}` : key

function renderHealth(selectorsData: Record<string, AiSelectorConfig>) {
  const view = resolveSelectorView({
    aiKey: 'chatgpt',
    ai,
    selectors: selectorsData,
    tabs: [],
    currentAI: null,
    hasContent: false,
    validation: undefined
  })

  return render(
    <PlatformSelectorsSection
      aiKey="chatgpt"
      view={view}
      isSaving={false}
      isDeleting={false}
      isTesting={false}
      onOpenSite={vi.fn()}
      onSubmitModeChange={vi.fn()}
      onTestSelectors={vi.fn()}
      onDeleteSelectors={vi.fn()}
      t={t}
    />
  )
}

describe('platform selector self-healing health', () => {
  it('shows per-locator health for the input and the send button', () => {
    renderHealth({
      'openai.com': {
        version: 2,
        input: 'textarea[data-testid="ask"]',
        button: 'button[data-testid="send"]',
        inputCandidates: ['textarea[data-testid="ask"]', '#old-prompt'],
        buttonCandidates: ['button[data-testid="send"]', '#old-send'],
        inputFingerprint: { tag: 'textarea', dataTestId: 'ask' },
        buttonFingerprint: { tag: 'button', dataTestId: 'send' },
        sourceHostname: 'openai.com',
        canonicalHostname: 'openai.com',
        health: 'repaired',
        submitMode: 'mixed',
        lastRepair: {
          repairedAt: 1_700_000_000_000,
          inputSelector: 'textarea[data-testid="ask"]',
          buttonSelector: 'button[data-testid="send"]',
          inputStrategy: 'fingerprint',
          buttonStrategy: 'fingerprint'
        }
      }
    })

    expect(screen.getByText('selectors_locator_health_label')).toBeInTheDocument()
    expect(screen.getByText('input_label')).toBeInTheDocument()
    expect(screen.getByText('button_label')).toBeInTheDocument()
    // Section badge + one row per locator.
    expect(screen.getAllByText('selectors_health_repaired')).toHaveLength(3)
  })

  it('shows the confidence and the repair date instead of raw counters', () => {
    renderHealth({
      'openai.com': {
        version: 2,
        input: 'textarea[data-testid="ask"]',
        button: 'button[data-testid="send"]',
        sourceHostname: 'openai.com',
        health: 'repaired',
        lastRepair: {
          repairedAt: 1_700_000_000_000,
          inputSelector: 'textarea[data-testid="ask"]',
          buttonSelector: 'button[data-testid="send"]'
        }
      }
    })

    const summaries = screen.getAllByText(/selectors_repair_summary/)
    expect(summaries).toHaveLength(2)
    expect(summaries[0].textContent).toContain('selectors_confidence_high')
    expect(summaries[0].textContent).not.toContain('consecutiveSuccessCount')
    expect(summaries[0].textContent).not.toContain('fingerprint')
  })

  it('does not render a pending state for a fully promoted repair', () => {
    renderHealth({
      'openai.com': {
        version: 2,
        input: 'textarea[data-testid="ask"]',
        button: 'button[data-testid="send"]',
        sourceHostname: 'openai.com',
        health: 'repaired',
        lastRepair: {
          repairedAt: 1_700_000_000_000,
          inputSelector: 'textarea[data-testid="ask"]',
          buttonSelector: 'button[data-testid="send"]'
        }
      }
    })

    expect(screen.queryByText('selectors_repair_pending')).not.toBeInTheDocument()
  })

  it('keeps the health state legible when only the input was repaired', () => {
    renderHealth({
      'openai.com': {
        version: 2,
        input: 'textarea[data-testid="ask"]',
        button: 'button[data-testid="send"]',
        sourceHostname: 'openai.com',
        health: 'repaired',
        lastRepair: {
          repairedAt: 1_700_000_000_000,
          inputSelector: 'textarea[data-testid="ask"]'
        }
      }
    })

    const states = screen.getAllByText(/selectors_health_(ready|repaired|needs_repick)/)
    // Section badge + one row per locator.
    expect(states.length).toBe(3)
    expect(states.some((node) => node.textContent === 'selectors_health_repaired')).toBe(true)
    expect(states.some((node) => node.textContent === 'selectors_health_ready')).toBe(true)
  })
})
