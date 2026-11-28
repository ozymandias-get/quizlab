import ProviderSelector from '@features/ai/ui/chat/ProviderSelector'
import type { ApiConfig } from '@shared-core/types'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

function makeConfig(providers: ApiConfig['providers']): ApiConfig {
  return {
    providers,
    selectedProviderId: providers[0]?.id ?? '',
    selectedModel: '',
    generalPrompt: '',
    memoryPrompt: '',
    characterPrompt: '',
    streamingEnabled: true,
    maxTokens: 2048,
    temperature: 0.7
  } as unknown as ApiConfig
}

const PROVIDERS = [
  { id: 'p1', name: 'OpenAI', baseUrl: 'https://api.openai.com', models: ['gpt-4o'] },
  { id: 'p2', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', models: ['claude'] }
] as unknown as ApiConfig['providers']

describe('ProviderSelector', () => {
  it('renders nothing when config is null or providers list is empty', () => {
    const { container, rerender } = render(
      <ProviderSelector
        config={null}
        activeProvider={null}
        activeProviderId=""
        onSelectProvider={vi.fn()}
      />
    )
    expect(container.firstChild).toBeNull()

    rerender(
      <ProviderSelector
        config={makeConfig([])}
        activeProvider={null}
        activeProviderId=""
        onSelectProvider={vi.fn()}
      />
    )
    expect(container.firstChild).toBeNull()
  })

  it('selects a valid provider via pointer and ignores re-selecting the active provider', async () => {
    const onSelectProvider = vi.fn()
    render(
      <ProviderSelector
        config={makeConfig(PROVIDERS)}
        activeProvider={PROVIDERS[0]}
        activeProviderId="p1"
        onSelectProvider={onSelectProvider}
      />
    )

    const trigger = screen.getByRole('button', { name: /OpenAI/i })
    fireEvent.click(trigger)

    const anthropic = await screen.findByRole('option', { name: 'Anthropic' })
    fireEvent.click(anthropic)
    expect(onSelectProvider).toHaveBeenCalledTimes(1)
    expect(onSelectProvider).toHaveBeenCalledWith('p2')

    // Re-selecting the already-active provider should not emit a redundant update.
    fireEvent.click(trigger)
    const openai = await screen.findByRole('option', { name: 'OpenAI' })
    fireEvent.click(openai)
    expect(onSelectProvider).toHaveBeenCalledTimes(1)
  })

  it('supports keyboard selection from the trigger', async () => {
    const onSelectProvider = vi.fn()
    render(
      <ProviderSelector
        config={makeConfig(PROVIDERS)}
        activeProvider={PROVIDERS[0]}
        activeProviderId="p1"
        onSelectProvider={onSelectProvider}
      />
    )

    const trigger = screen.getByRole('button', { name: /OpenAI/i })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter' })

    const anthropic = await screen.findByRole('option', { name: 'Anthropic' })
    fireEvent.keyDown(anthropic, { key: 'Enter' })
    fireEvent.click(anthropic)
    expect(onSelectProvider).toHaveBeenCalledWith('p2')
  })

  it('handles deleted active provider and provider list changes safely without emitting invalid IDs', () => {
    const onSelectProvider = vi.fn()
    const { rerender } = render(
      <ProviderSelector
        config={makeConfig(PROVIDERS)}
        activeProvider={PROVIDERS[1]}
        activeProviderId="p2"
        onSelectProvider={onSelectProvider}
      />
    )

    // Active provider p2 is deleted from config.providers.
    rerender(
      <ProviderSelector
        config={makeConfig([PROVIDERS[0]])}
        activeProvider={null}
        activeProviderId="p2"
        onSelectProvider={onSelectProvider}
      />
    )

    expect(screen.getByRole('button')).toBeInTheDocument()
    expect(onSelectProvider).not.toHaveBeenCalled()
  })
})
