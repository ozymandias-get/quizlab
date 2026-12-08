import { reactI18nextMockFactory } from '../../reactI18nextMock'

import AiHomePage from '@features/ai/ui/AiHomePage'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FavoriteStoreState {
  enabledModels: string[]
  favoriteModels: string[]
}

const favoriteStore = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  let state: FavoriteStoreState = {
    enabledModels: ['chatgpt', 'claude', 'poe'],
    favoriteModels: []
  }

  const emit = () => {
    for (const listener of listeners) listener()
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    reset: () => {
      state = { enabledModels: ['chatgpt', 'claude', 'poe'], favoriteModels: [] }
      emit()
    },
    toggleFavorite: (id: string) => {
      const isFavorite = state.favoriteModels.includes(id)
      state = {
        enabledModels:
          !isFavorite && !state.enabledModels.includes(id)
            ? [...state.enabledModels, id]
            : state.enabledModels,
        favoriteModels: isFavorite
          ? state.favoriteModels.filter((value) => value !== id)
          : [...state.favoriteModels, id]
      }
      emit()
    },
    setEnabledModels: vi.fn(),
    setFavoriteModels: vi.fn()
  }
})

vi.mock('@app/providers/ai-context', async () => {
  const React = await import('react')
  const { WEB_AI_REGISTRY: registry } = await import('@platform/electron/web-ai-registry')

  return {
    useAiModelsCatalog: () => {
      const state = React.useSyncExternalStore(
        favoriteStore.subscribe,
        favoriteStore.getState,
        favoriteStore.getState
      )
      return {
        aiSites: registry,
        enabledModels: state.enabledModels,
        favoriteModels: state.favoriteModels
      }
    },
    useAiModelActions: () => ({
      setEnabledModels: favoriteStore.setEnabledModels,
      setFavoriteModels: favoriteStore.setFavoriteModels,
      toggleFavoriteModel: favoriteStore.toggleFavorite
    }),
    useAiTabsSliceState: () => ({ tabs: [], activeTabId: '' })
  }
})

vi.mock('react-i18next', () => reactI18nextMockFactory())

describe('AI Home favorite focus restoration', () => {
  beforeEach(() => {
    favoriteStore.reset()
    favoriteStore.setEnabledModels.mockClear()
    favoriteStore.setFavoriteModels.mockClear()
  })

  const renderHome = () => render(<AiHomePage onOpenModel={vi.fn()} />)

  it('moves focus to the new favorite control when the card joins favorites', async () => {
    renderHome()
    const add = screen.getByRole('button', { name: /add_favorite_model.*ChatGPT/ })
    add.focus()
    fireEvent.click(add)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /remove_favorite_model.*ChatGPT/ })).toHaveFocus()
    )
  })

  it('moves focus back to the active-grid control when a favorite is removed', async () => {
    favoriteStore.toggleFavorite('chatgpt')
    renderHome()

    const remove = screen.getByRole('button', { name: /remove_favorite_model.*ChatGPT/ })
    remove.focus()
    fireEvent.click(remove)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /add_favorite_model.*ChatGPT/ })).toHaveFocus()
    )
  })

  it('does not steal focus when the user moved to another control', async () => {
    renderHome()
    const add = screen.getByRole('button', { name: /add_favorite_model.*ChatGPT/ })
    add.focus()
    fireEvent.click(add)

    const searchInput = screen.getByRole('searchbox', { name: 'ai_home.search_placeholder' })
    searchInput.focus()

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /remove_favorite_model.*ChatGPT/ })
      ).toBeInTheDocument()
    )
    expect(searchInput).toHaveFocus()
    expect(screen.getByRole('button', { name: /remove_favorite_model.*ChatGPT/ })).not.toHaveFocus()
  })

  it('clears a pending drag when the dragged platform joins favorites', async () => {
    renderHome()
    const chatgpt = screen.getByRole('button', { name: 'ChatGPT' }).closest('[draggable]')!
    fireEvent.dragStart(chatgpt)
    expect(chatgpt).toHaveStyle({ opacity: '0.4' })

    act(() => favoriteStore.toggleFavorite('chatgpt'))

    const moved = await screen.findByRole('button', { name: /remove_favorite_model.*ChatGPT/ })
    expect(moved.closest('[draggable]')).toHaveStyle({ opacity: '1' })
  })

  it('keeps focus when a search result does not change grids', async () => {
    renderHome()
    const searchInput = screen.getByRole('searchbox', { name: 'ai_home.search_placeholder' })
    fireEvent.change(searchInput, { target: { value: 'chatgpt' } })

    const add = screen.getByRole('button', { name: /add_favorite_model.*ChatGPT/ })
    add.focus()
    fireEvent.click(add)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /remove_favorite_model.*ChatGPT/ })).toHaveFocus()
    )
  })
})
