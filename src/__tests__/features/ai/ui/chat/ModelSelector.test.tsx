import type { ApiConfig } from '@shared-core/types'

import type { ComponentProps } from 'react'

import ModelSelector from '@features/ai/ui/chat/ModelSelector'

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

const mockProvider: ApiConfig['providers'][number] = {
  id: 'prov-1',
  name: 'OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test',
  defaultModel: 'gpt-4o',
  models: ['gpt-4o', 'gpt-4o-mini', 'o1-preview'],
  enabled: true,
  providerType: 'openai'
}

type RenderOverrides = Partial<ComponentProps<typeof ModelSelector>>

/**
 * The app owns `selectedModel`, so the harness mirrors that contract: choosing
 * a row updates the prop. HeroUI closes the popover when the controlled
 * selection actually changes, exactly like the chat input does.
 */
function renderSelector(overrides: RenderOverrides = {}) {
  const onSelectModel = vi.fn()

  function Harness() {
    const [selectedModel, setSelectedModel] = useState(overrides.selectedModel ?? 'gpt-4o')
    return (
      <ModelSelector
        activeProvider={mockProvider}
        selectedModel={selectedModel}
        onSelectModel={(model) => {
          setSelectedModel(model)
          onSelectModel(model)
        }}
        {...(overrides.activeProvider !== undefined
          ? { activeProvider: overrides.activeProvider }
          : undefined)}
      />
    )
  }

  const utils = render(<Harness />)
  return { onSelectModel, ...utils }
}

function combobox() {
  return screen.getByRole('combobox')
}

function openSelector() {
  fireEvent.click(screen.getByRole('button', { name: /search models/i }))
}

describe('ModelSelector', () => {
  it('renders the selected model and opens the full list on demand', () => {
    renderSelector()
    expect(combobox()).toHaveValue('gpt-4o')

    openSelector()

    const listbox = screen.getByRole('listbox')
    expect(within(listbox).getAllByRole('option')).toHaveLength(3)
    expect(within(listbox).getByRole('option', { name: 'gpt-4o-mini' })).toBeInTheDocument()
  })

  it('falls back to the provider default model when nothing is selected', () => {
    renderSelector({ selectedModel: '' })
    expect(combobox()).toHaveValue('gpt-4o')
  })

  it('keeps a configured model visible when the catalogue has not loaded it yet', () => {
    renderSelector({ selectedModel: 'gpt-5-preview' })
    expect(combobox()).toHaveValue('gpt-5-preview')
  })

  it('shows a default model that is missing from the catalogue and does not persist it on open', async () => {
    const { onSelectModel } = renderSelector({
      activeProvider: { ...mockProvider, models: [], defaultModel: 'gpt-4o' },
      selectedModel: ''
    })

    expect(combobox()).toHaveValue('gpt-4o')
    openSelector()

    expect(screen.getByText(/no models fetched/i)).toBeInTheDocument()
    const fallback = within(screen.getByRole('listbox')).getByRole('option', { name: 'gpt-4o' })
    fireEvent.click(fallback)

    expect(onSelectModel).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  })

  it('keeps a default model that the fetched catalogue does not contain', () => {
    renderSelector({
      activeProvider: {
        ...mockProvider,
        models: ['gpt-4o-mini'],
        defaultModel: 'legacy-model'
      },
      selectedModel: ''
    })

    expect(combobox()).toHaveValue('legacy-model')
    openSelector()

    const listbox = screen.getByRole('listbox')
    expect(within(listbox).getByRole('option', { name: 'legacy-model' })).toBeInTheDocument()
    expect(within(listbox).getByRole('option', { name: 'gpt-4o-mini' })).toBeInTheDocument()
    expect(screen.queryByText(/no models fetched/i)).not.toBeInTheDocument()
  })

  it('moves to the new provider default without persisting the old model', () => {
    const onSelectModel = vi.fn()
    const claudeProvider: ApiConfig['providers'][number] = {
      ...mockProvider,
      id: 'prov-2',
      name: 'Anthropic',
      defaultModel: 'claude-sonnet-4',
      models: ['claude-sonnet-4', 'claude-opus-4']
    }

    function ProviderSwitchHarness() {
      const [provider, setProvider] = useState(mockProvider)
      const [selectedModel, setSelectedModel] = useState('gpt-4o')
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setProvider(claudeProvider)
              setSelectedModel('claude-sonnet-4')
            }}
          >
            switch-provider
          </button>
          <ModelSelector
            activeProvider={provider}
            selectedModel={selectedModel}
            onSelectModel={(model) => {
              setSelectedModel(model)
              onSelectModel(model)
            }}
          />
        </>
      )
    }

    render(<ProviderSwitchHarness />)
    expect(combobox()).toHaveValue('gpt-4o')

    fireEvent.click(screen.getByRole('button', { name: 'switch-provider' }))

    expect(combobox()).toHaveValue('claude-sonnet-4')
    expect(onSelectModel).not.toHaveBeenCalled()
  })

  it('filters models while typing and selects one with the pointer', async () => {
    const { onSelectModel } = renderSelector()
    openSelector()

    fireEvent.change(combobox(), { target: { value: 'mini' } })

    const listbox = screen.getByRole('listbox')
    expect(within(listbox).getAllByRole('option')).toHaveLength(1)
    expect(within(listbox).getByRole('option', { name: 'gpt-4o-mini' })).toBeInTheDocument()

    fireEvent.click(within(listbox).getByRole('option', { name: 'gpt-4o-mini' }))
    expect(onSelectModel).toHaveBeenCalledWith('gpt-4o-mini')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(combobox()).toHaveValue('gpt-4o-mini')
  })

  it('supports keyboard navigation and selects with Enter', async () => {
    const { onSelectModel } = renderSelector()
    openSelector()

    const input = combobox()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onSelectModel).toHaveBeenCalledTimes(1)
    expect(onSelectModel).toHaveBeenCalledWith('gpt-4o-mini')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  })

  it('shows an empty state when no model matches the search', () => {
    renderSelector()
    openSelector()

    fireEvent.change(combobox(), { target: { value: 'zzzz' } })

    expect(screen.getByText(/no models found/i)).toBeInTheDocument()
    expect(screen.getByRole('listbox')).toHaveAttribute('data-empty', 'true')
  })

  it('shows the fetched-model empty state when the provider has no catalogue', () => {
    renderSelector({
      activeProvider: { ...mockProvider, models: [], defaultModel: '' },
      selectedModel: ''
    })
    openSelector()

    expect(screen.getByText(/no models fetched/i)).toBeInTheDocument()
    expect(screen.getByRole('listbox')).toHaveAttribute('data-empty', 'true')
  })

  it('cancels the open-time text selection when the menu closes immediately', async () => {
    const selectSpy = vi.spyOn(HTMLInputElement.prototype, 'select')
    renderSelector()

    openSelector()
    fireEvent.keyDown(combobox(), { key: 'Escape' })
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(selectSpy).not.toHaveBeenCalled()
  })

  it('cancels a pending text selection when the component unmounts', async () => {
    const selectSpy = vi.spyOn(HTMLInputElement.prototype, 'select')
    const { unmount } = renderSelector()

    openSelector()
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(selectSpy).not.toHaveBeenCalled()
  })

  it('closes with Escape and keeps focus in the combobox', async () => {
    renderSelector()
    openSelector()

    const input = combobox()
    expect(input).toHaveFocus()

    fireEvent.keyDown(input, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(combobox()).toHaveFocus()
  })

  it('closes when clicking outside', async () => {
    renderSelector()
    openSelector()
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    // jsdom does not run React Aria's pointer-based outside dismissal, so the
    // equivalent real interaction (focus moves to another control) is used.
    const outside = document.createElement('button')
    outside.type = 'button'
    document.body.appendChild(outside)
    outside.focus()

    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    outside.remove()
  })

  it('renders nothing without an active provider', () => {
    const { container } = render(
      <ModelSelector activeProvider={null} selectedModel="" onSelectModel={vi.fn()} />
    )
    expect(container.firstChild).toBeNull()
  })
})
