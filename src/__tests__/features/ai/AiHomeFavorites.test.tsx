import { reactI18nextMockFactory } from '../../reactI18nextMock'

import AiHomePage from '@features/ai/ui/AiHomePage'
import { WEB_AI_REGISTRY } from '@platform/electron/web-ai-registry'

import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let mockFavorites: string[] = []
let mockEnabled = ['chatgpt', 'claude', 'poe']
let mockTabs: { id: string; modelId: string }[] = []
let mockActiveTabId = ''
const mockReorder = vi.fn()
const mockSetEnabled = vi.fn()
const mockToggleFavorite = vi.fn()

vi.mock('@app/providers/ai-context', () => ({
  useAiModelsCatalog: () => ({
    aiSites: WEB_AI_REGISTRY,
    enabledModels: mockEnabled,
    favoriteModels: mockFavorites
  }),
  useAiModelActions: () => ({
    setEnabledModels: mockSetEnabled,
    setFavoriteModels: mockReorder,
    toggleFavoriteModel: mockToggleFavorite
  }),
  useAiTabsSliceState: () => ({ tabs: mockTabs, activeTabId: mockActiveTabId })
}))
vi.mock('react-i18next', () => reactI18nextMockFactory({ includeI18n: false }))

function sectionByTitle(title: string) {
  return within(screen.getByText(title).closest('section')!)
}

function favoritesSection() {
  return sectionByTitle('ai_home.favorites_title')
}

function showcaseAllPlatforms() {
  fireEvent.click(screen.getByRole('button', { name: 'ai_home.show_all_platforms' }))
  return sectionByTitle('ai_home.all_platforms_title')
}

describe('AI Home platform access', () => {
  beforeEach(() => {
    mockFavorites = []
    mockEnabled = ['chatgpt', 'claude', 'poe']
    mockTabs = []
    mockActiveTabId = ''
    mockReorder.mockClear()
    mockSetEnabled.mockClear()
    mockToggleFavorite.mockClear()
  })

  it('shows active platforms without opening any section', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)

    expect(screen.getByText('ai_home.favorites_title')).toBeInTheDocument()
    expect(screen.getByText('ai_home.other_platforms_title')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ChatGPT' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Claude' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Poe' })).toBeInTheDocument()

    for (const name of [/ai_home.recent_title/, /ai_home.pinned_title/]) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false')
    }
  })

  it('orders pinned and recent work before the remaining platforms and catalogue', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const ordered = [
      'ai_home.favorites_title',
      'ai_home.pinned_title',
      'ai_home.recent_title',
      'ai_home.other_platforms_title'
    ].map((title) => screen.getByText(title))
    const showAll = screen.getByRole('button', { name: 'ai_home.show_all_platforms' })

    for (let index = 1; index < ordered.length; index += 1) {
      expect(ordered[index - 1].compareDocumentPosition(ordered[index])).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    }
    expect(ordered.at(-1)!.compareDocumentPosition(showAll)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    fireEvent.click(showAll)
    expect(showAll.compareDocumentPosition(screen.getByText('ai_home.all_platforms_title'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
  })

  it('filters models via the search bar and clears with Escape', () => {
    const open = vi.fn()
    render(<AiHomePage onOpenModel={open} />)
    const searchInput = screen.getByRole('searchbox', { name: 'ai_home.search_placeholder' })
    fireEvent.change(searchInput, { target: { value: 'grok' } })

    const grokButton = screen.getByRole('button', { name: 'Grok' })
    expect(grokButton).toBeInTheDocument()
    fireEvent.click(grokButton)
    expect(open).toHaveBeenCalledWith('grok')

    fireEvent.keyDown(searchInput, { key: 'Escape' })
    expect(searchInput).toHaveValue('')
  })

  it('keeps the full catalogue reachable behind Show all platforms', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    showcaseAllPlatforms()
    for (const platform of Object.values(WEB_AI_REGISTRY).filter((p) => p.url)) {
      expect(
        screen.getByRole('button', { name: platform.displayName || platform.name })
      ).toBeInTheDocument()
    }
    expect(mockSetEnabled).not.toHaveBeenCalled()
  })

  it('enables only the selected inactive model when opening it from the catalogue', () => {
    const open = vi.fn()
    render(<AiHomePage onOpenModel={open} />)
    const section = showcaseAllPlatforms()
    fireEvent.click(section.getByRole('button', { name: 'Grok' }))
    expect(mockSetEnabled).toHaveBeenCalledExactlyOnceWith(['chatgpt', 'claude', 'poe', 'grok'])
    expect(open).toHaveBeenCalledExactlyOnceWith('grok')
  })

  it('reorders enabled platforms without changing which are enabled', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    fireEvent.dragStart(screen.getByRole('button', { name: 'ChatGPT' }).closest('[draggable]')!)
    const claude = screen.getByRole('button', { name: 'Claude' }).closest('[draggable]')!
    fireEvent.dragOver(claude, { dataTransfer: { dropEffect: 'move' } })
    fireEvent.drop(claude)

    expect(mockSetEnabled).toHaveBeenCalledExactlyOnceWith(['claude', 'chatgpt', 'poe'])
  })

  it('does not enable disabled services while reordering the full catalogue', () => {
    mockEnabled = ['chatgpt', 'claude', 'grok']
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const section = showcaseAllPlatforms()
    fireEvent.dragStart(section.getByRole('button', { name: 'Poe' }).closest('[draggable]')!)
    const perplexity = section.getByRole('button', { name: 'Perplexity' }).closest('[draggable]')!
    fireEvent.dragOver(perplexity, { dataTransfer: { dropEffect: 'move' } })
    fireEvent.drop(perplexity)
    expect(mockSetEnabled).toHaveBeenCalledExactlyOnceWith(['chatgpt', 'claude', 'grok'])
  })

  it('rejects a cross-group drop between active and disabled platforms', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const all = showcaseAllPlatforms()

    fireEvent.dragStart(screen.getByRole('button', { name: 'ChatGPT' }).closest('[draggable]')!)
    const perplexity = all.getByRole('button', { name: 'Perplexity' }).closest('[draggable]')!
    fireEvent.dragOver(perplexity, { dataTransfer: { dropEffect: 'move' } })
    fireEvent.drop(perplexity)

    expect(mockSetEnabled).not.toHaveBeenCalled()
  })

  it('clears a stale drop target and accepts a fresh drag afterwards', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const all = showcaseAllPlatforms()
    const chatgpt = screen.getByRole('button', { name: 'ChatGPT' }).closest('[draggable]')!
    const claude = screen.getByRole('button', { name: 'Claude' }).closest('[draggable]')!

    fireEvent.dragStart(chatgpt)
    fireEvent.dragOver(claude, { dataTransfer: { dropEffect: 'move' } })
    fireEvent.drop(all.getByRole('button', { name: 'Perplexity' }).closest('[draggable]')!)
    expect(mockSetEnabled).not.toHaveBeenCalled()

    fireEvent.dragStart(chatgpt)
    fireEvent.dragOver(claude, { dataTransfer: { dropEffect: 'move' } })
    fireEvent.drop(claude)
    expect(mockSetEnabled).toHaveBeenCalledExactlyOnceWith(['claude', 'chatgpt', 'poe'])
  })

  it('clears drag state when the dragged card’s section unmounts', () => {
    mockEnabled = ['chatgpt', 'claude', 'grok']
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const all = showcaseAllPlatforms()
    const poe = all.getByRole('button', { name: 'Poe' }).closest('[draggable]')!

    fireEvent.dragStart(poe)
    expect(poe).toHaveStyle({ opacity: '0.4' })

    fireEvent.click(screen.getByRole('button', { name: 'ai_home.hide_all_platforms' }))
    const reopened = showcaseAllPlatforms()

    expect(reopened.getByRole('button', { name: 'Poe' }).closest('[draggable]')).toHaveStyle({
      opacity: '1'
    })
  })

  it('clears drag state when a search filter hides the dragged card', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const searchInput = screen.getByRole('searchbox', { name: 'ai_home.search_placeholder' })
    fireEvent.change(searchInput, { target: { value: 'grok' } })
    const grok = screen.getByRole('button', { name: 'Grok' }).closest('[draggable]')!

    fireEvent.dragStart(grok)
    expect(grok).toHaveStyle({ opacity: '0.4' })

    fireEvent.keyDown(searchInput, { key: 'Escape' })
    const all = showcaseAllPlatforms()

    expect(all.getByRole('button', { name: 'Grok' }).closest('[draggable]')).toHaveStyle({
      opacity: '1'
    })
  })

  it('explains how to add favorites when the list is empty', () => {
    render(<AiHomePage onOpenModel={vi.fn()} />)
    expect(favoritesSection().getByText('ai_home.favorites_empty')).toBeInTheDocument()
  })

  it('opens a favorite and hides disabled or deleted favorites', () => {
    mockFavorites = ['poe', 'grok', 'removed-service']
    const open = vi.fn()
    render(<AiHomePage onOpenModel={open} />)
    const section = favoritesSection()
    fireEvent.click(section.getByRole('button', { name: 'Poe' }))
    expect(open).toHaveBeenCalledWith('poe')
    expect(section.queryByRole('button', { name: 'Grok' })).not.toBeInTheDocument()
  })

  it('reorders favorites independently of the full model list', () => {
    mockFavorites = ['poe', 'claude', 'grok']
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const section = favoritesSection()
    fireEvent.dragStart(section.getByRole('button', { name: 'Poe' }).closest('[draggable]')!)
    const claude = section.getByRole('button', { name: 'Claude' }).closest('[draggable]')!
    fireEvent.dragOver(claude, { dataTransfer: { dropEffect: 'move' } })
    fireEvent.drop(claude)
    expect(mockReorder).toHaveBeenCalledWith(['claude', 'poe', 'grok'])
  })

  it('renders every favorite as a draggable card and supports keyboard reorder', () => {
    mockEnabled = ['chatgpt', 'claude', 'poe']
    mockFavorites = ['claude', 'poe']
    render(<AiHomePage onOpenModel={vi.fn()} />)
    const section = favoritesSection()
    const cardButtons = section
      .getAllByRole('button')
      .filter((button) => Boolean(button.textContent?.trim()))
    expect(cardButtons.map((b) => b.textContent?.trim())).toEqual(['Claude', 'Poe'])
    const poeDraggable = section.getByRole('button', { name: 'Poe' }).closest('[draggable]')
    expect(poeDraggable).not.toBeNull()

    fireEvent.keyDown(section.getByRole('button', { name: 'Poe' }), {
      key: 'ArrowLeft',
      altKey: true
    })
    expect(mockReorder).toHaveBeenCalledWith(['poe', 'claude'])
  })

  it('toggles a favorite from the card without opening the platform', () => {
    mockFavorites = ['poe']
    const open = vi.fn()
    render(<AiHomePage onOpenModel={open} />)
    const section = favoritesSection()
    const favorite = section.getByRole('button', { name: /remove_favorite_model/ })

    expect(favorite).toHaveAccessibleName(/Poe/)
    fireEvent.click(favorite)

    expect(mockToggleFavorite).toHaveBeenCalledWith('poe')
    expect(open).not.toHaveBeenCalled()
  })

  // The active card was only marked with a ring and a dot; assistive technology
  // had no state to read.
  it('marks the card of an open tab as the current item', () => {
    mockTabs = [{ id: 'tab-1', modelId: 'poe' }]
    mockActiveTabId = 'tab-1'
    render(<AiHomePage onOpenModel={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Poe' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Claude' })).not.toHaveAttribute('aria-current')
  })
})
