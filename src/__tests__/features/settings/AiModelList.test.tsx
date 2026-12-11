import type { AiPlatform } from '@shared-core/types'
import { WEB_AI_REGISTRY } from '@platform/electron/webAiRegistry'

import AiModelList from '@features/settings/ui/models/AiModelList'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

function renderWithTooltip(ui: ReactNode) {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

/** Every registry id that carries a URL — the full searchable catalogue. */
function catalogIds(): string[] {
  return Object.values(WEB_AI_REGISTRY)
    .filter((p) => p.url)
    .map((p) => p.id)
}

vi.mock('@ui/components/Icons', () => ({
  GridIcon: ({ className }: { className?: string }) => <span className={className}>GridIcon</span>,
  getAiIcon: vi.fn((icon: string) => (icon === 'chatgpt' ? <span>ChatGptIcon</span> : null))
}))

describe('AiModelList', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function createProps(overrides: Partial<ComponentProps<typeof AiModelList>> = {}) {
    const aiSites: Record<string, AiPlatform> = {
      chatgpt: {
        id: 'chatgpt',
        icon: 'chatgpt',
        displayName: 'ChatGPT',
        name: 'ChatGPT',
        url: 'https://chatgpt.com',
        isCustom: false
      },
      'custom-model': {
        id: 'custom-model',
        icon: 'unknown',
        displayName: 'Custom Display',
        name: 'Custom Name',
        url: 'https://custom.example',
        isCustom: true
      }
    }

    return {
      modelsList: ['chatgpt', 'custom-model'],
      enabledModels: ['chatgpt'],
      aiSites,
      toggleModel: vi.fn(),
      minEnabledModels: 1,
      t: (key: string) => {
        const translations: Record<string, string> = {
          chatgpt: 'ChatGPT Translated',
          model_active: 'Active',
          model_inactive: 'Inactive',
          custom_badge: 'Custom'
        }
        return translations[key] ?? key
      },
      ...overrides
    }
  }

  it('renders the known platform icon and the grid fallback for unknown icons', () => {
    const props = createProps()

    renderWithTooltip(<AiModelList {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /ai_home\.show_all_platforms/ }))

    expect(screen.getByText('ChatGptIcon')).toBeInTheDocument()
    expect(screen.getByText('GridIcon')).toBeInTheDocument()
  })

  it('favorites a disabled model separately from enabling it', () => {
    const toggleFavoriteModel = vi.fn()
    const props = createProps({ favoriteModels: [], toggleFavoriteModel })
    const { unmount } = renderWithTooltip(<AiModelList {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /ai_home\.show_all_platforms/ }))
    const add = screen.getByRole('button', { name: 'add_favorite_model — Custom Display' })
    expect(add).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(add)
    expect(toggleFavoriteModel).toHaveBeenCalledExactlyOnceWith('custom-model')
    expect(props.toggleModel).not.toHaveBeenCalled()
    unmount()
    renderWithTooltip(<AiModelList {...props} favoriteModels={['custom-model']} />)
    const remove = screen.getByRole('button', { name: 'remove_favorite_model — Custom Display' })
    expect(remove).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(remove)
    expect(toggleFavoriteModel).toHaveBeenCalledTimes(2)
  })

  it('searches the catalogue, highlights matches, clears and reports no matches', () => {
    const props = createProps({ aiSites: WEB_AI_REGISTRY, modelsList: catalogIds() })
    renderWithTooltip(<AiModelList {...props} />)
    // Only enabled models are mounted initially for zero-lag rendering.
    expect(screen.getAllByRole('switch')).toHaveLength(1)

    const search = screen.getByRole('searchbox', { name: 'search_ai_placeholder' })
    fireEvent.change(search, { target: { value: 'POE.COM' } })
    expect(screen.getAllByRole('switch')).toHaveLength(1)
    expect(screen.getByRole('switch', { name: 'Poe' })).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByRole('switch', { name: 'Poe' }))
    expect(props.toggleModel).toHaveBeenCalledWith('poe')

    // The match is highlighted, without padding that would widen the label.
    fireEvent.change(search, { target: { value: 'poe' } })
    const mark = document.querySelector('mark')
    expect(mark).not.toBeNull()
    expect(mark?.className).not.toContain('px-0.5')

    // The clear action matches every other settings search field.
    fireEvent.click(screen.getByRole('button', { name: 'clear_search' }))
    expect(search).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: /ai_home\.show_all_platforms/ }))
    expect(screen.getAllByRole('switch')).toHaveLength(50)

    fireEvent.change(search, { target: { value: 'no-matching-service' } })
    expect(screen.queryAllByRole('switch')).toHaveLength(0)
    expect(screen.getByRole('status')).toHaveTextContent('ai_catalog_no_results')
  })

  it('keeps destructive and default controls out of the row', () => {
    renderWithTooltip(
      <AiModelList
        {...createProps({
          onToggleExpanded: vi.fn(),
          renderDetails: (key: string) => <div>{`details-${key}`}</div>
        })}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /ai_home\.show_all_platforms/ }))

    expect(screen.queryByRole('button', { name: 'clear_ai_model_data' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'delete_custom_ai' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'set_as_default' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'is_default_model' })).toBeNull()
    expect(screen.getAllByRole('button', { name: /ai_platform_expand/ })).toHaveLength(2)
  })

  it('names each platform toggle with its platform and opens from the header trigger', () => {
    const onToggleExpanded = vi.fn()
    renderWithTooltip(
      <AiModelList {...createProps({ onToggleExpanded })} expandedPlatformId={null} />
    )
    fireEvent.click(screen.getByRole('button', { name: /ai_home\.show_all_platforms/ }))

    const chatgpt = screen.getByRole('button', {
      name: 'ai_platform_expand — ChatGPT Translated'
    })
    const custom = screen.getByRole('button', {
      name: 'ai_platform_expand — Custom Display'
    })
    expect(chatgpt).not.toBe(custom)

    fireEvent.click(chatgpt)
    expect(onToggleExpanded).toHaveBeenCalledExactlyOnceWith('chatgpt')
  })

  it('toggles the platform details from the keyboard', () => {
    const onToggleExpanded = vi.fn()
    const props = createProps({ onToggleExpanded })
    const view = renderWithTooltip(<AiModelList {...props} expandedPlatformId={null} />)
    const trigger = screen.getByRole('button', {
      name: 'ai_platform_expand — ChatGPT Translated'
    })

    trigger.focus()
    fireEvent.click(trigger)
    expect(onToggleExpanded).toHaveBeenCalledExactlyOnceWith('chatgpt')

    view.rerender(
      <TooltipProvider>
        <AiModelList {...props} expandedPlatformId="chatgpt" />
      </TooltipProvider>
    )
    const closeTrigger = screen.getByRole('button', {
      name: 'ai_platform_collapse — ChatGPT Translated'
    })
    closeTrigger.focus()
    fireEvent.click(closeTrigger)

    expect(onToggleExpanded).toHaveBeenCalledTimes(2)
    expect(onToggleExpanded).toHaveBeenLastCalledWith('chatgpt')
  })

  it('opens the platform details without side effects from the row actions', () => {
    const onToggleExpanded = vi.fn()
    const toggleFavoriteModel = vi.fn()
    const props = createProps({
      expandedPlatformId: null,
      onToggleExpanded,
      renderDetails: (key: string) => <div>{`details-${key}`}</div>,
      favoriteModels: [],
      toggleFavoriteModel
    })

    const view = renderWithTooltip(<AiModelList {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /ai_home\.show_all_platforms/ }))

    fireEvent.click(screen.getAllByRole('button', { name: /ai_platform_expand/ })[0])
    expect(onToggleExpanded).toHaveBeenCalledWith('chatgpt')
    expect(props.toggleModel).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'add_favorite_model — Custom Display' }))
    expect(onToggleExpanded).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('switch', { name: 'ChatGPT Translated' }))
    expect(onToggleExpanded).toHaveBeenCalledTimes(1)

    view.rerender(
      <TooltipProvider>
        <AiModelList {...props} expandedPlatformId="chatgpt" />
      </TooltipProvider>
    )
    expect(screen.getByText('details-chatgpt')).toBeInTheDocument()
  })

  it('releases exiting ids immediately for the lightweight inspector panel', async () => {
    const onCloseAnimationEnd = vi.fn()
    const props = createProps({
      expandedPlatformId: 'chatgpt',
      onToggleExpanded: vi.fn(),
      onCloseAnimationEnd,
      renderDetails: (key: string) => <div>{`details-${key}`}</div>
    })

    const view = renderWithTooltip(<AiModelList {...props} />)
    expect(screen.getByText('details-chatgpt')).toBeInTheDocument()

    view.rerender(
      <TooltipProvider>
        <AiModelList {...props} expandedPlatformId={null} exitingPlatformIds={['chatgpt']} />
      </TooltipProvider>
    )

    await waitFor(() => expect(onCloseAnimationEnd).toHaveBeenCalledWith('chatgpt'))
  })
})
