import { reactI18nextMockFactory } from '../../reactI18nextMock'

import type { AiPlatform, AiSelectorConfig } from '@shared-core/types'

import PlatformSelectorsSection from '@features/settings/ui/models/PlatformSelectorsSection'
import { resolveSelectorView } from '@features/settings/ui/selectors/selectorView'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const aiSites = {
  chatgpt: {
    id: 'chatgpt',
    icon: 'chatgpt',
    displayName: 'ChatGPT',
    name: 'ChatGPT',
    url: 'https://chat.openai.com'
  },
  'custom-ai': {
    id: 'custom-ai',
    displayName: 'Custom AI',
    name: 'Custom AI',
    url: 'https://chat.custom.example/app'
  }
} satisfies Record<string, AiPlatform> as Record<string, AiPlatform>

const selectorsData = {
  'openai.com': {
    version: 2,
    input: '#prompt',
    button: '#send',
    inputCandidates: ['#prompt'],
    buttonCandidates: ['#send'],
    inputFingerprint: { tag: 'textarea' },
    buttonFingerprint: { tag: 'button' },
    sourceHostname: 'openai.com',
    canonicalHostname: 'openai.com',
    health: 'ready',
    submitMode: 'mixed'
  }
} satisfies Record<string, AiSelectorConfig>

vi.mock('react-i18next', () => reactI18nextMockFactory({ includeI18n: false }))

describe('platform selector section', () => {
  it('renders the selector controls and reports every action for its own platform', () => {
    const onOpenSite = vi.fn()
    const onSubmitModeChange = vi.fn()
    const onTestSelectors = vi.fn()
    const onDeleteSelectors = vi.fn()
    const view = resolveSelectorView({
      aiKey: 'chatgpt',
      ai: aiSites.chatgpt,
      selectors: selectorsData,
      tabs: [{ modelId: 'chatgpt' }],
      currentAI: 'chatgpt',
      hasContent: true,
      validation: undefined
    })

    render(
      <PlatformSelectorsSection
        aiKey="chatgpt"
        view={view}
        isSaving={false}
        isDeleting={false}
        isTesting={false}
        onOpenSite={onOpenSite}
        onSubmitModeChange={onSubmitModeChange}
        onTestSelectors={onTestSelectors}
        onDeleteSelectors={onDeleteSelectors}
        t={(key) => key}
      />
    )

    expect(screen.getByText('selectors_saved_host_label')).toBeInTheDocument()
    expect(screen.getByText('openai.com')).toBeInTheDocument()

    // ToggleButtonGroup with `selectionMode="single"` exposes its items as a
    // radio group (React Aria semantic), not as plain pressed buttons.
    fireEvent.click(screen.getByRole('radio', { name: 'selectors_submit_mode_enter_key' }))
    expect(onSubmitModeChange).toHaveBeenCalledWith('openai.com', 'enter_key')

    fireEvent.click(screen.getByRole('button', { name: /selectors_test_current_tab/ }))
    expect(onTestSelectors).toHaveBeenCalledWith('chatgpt', view.selectorEntry, 'chatgpt')

    fireEvent.click(screen.getByRole('button', { name: 'delete_selectors' }))
    expect(onDeleteSelectors).toHaveBeenCalledWith('openai.com')

    fireEvent.click(screen.getByRole('button', { name: /selectors_open_site/ }))
    expect(onOpenSite).toHaveBeenCalledWith('chatgpt')
  })
})
