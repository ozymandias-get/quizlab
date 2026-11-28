import HistorySearchField from '@features/ai/ui/chat/HistorySearchField'

import { fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

function renderField(overrides: Partial<ComponentProps<typeof HistorySearchField>> = {}) {
  return render(
    <HistorySearchField
      value="alpha"
      isSearchActive
      isSearchPending={false}
      resultCount={1200}
      inputRef={createRef<HTMLInputElement>()}
      onChange={vi.fn()}
      onClear={vi.fn()}
      {...overrides}
    />
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('HistorySearchField', () => {
  it('lets the flex group reserve the rail instead of measured padding', () => {
    renderField()

    const input = screen.getByTestId('history-search-input')
    expect(input.style.paddingRight).toBe('')
    expect(input).not.toHaveClass('pr-28')
  })

  it('shows a pending marker instead of an empty badge while searching', () => {
    renderField({ isSearchActive: true, isSearchPending: true })

    const badge = screen.getByTestId('history-search-count')
    expect(badge).toHaveTextContent('…')
    expect(badge.getAttribute('aria-label')).toBeTruthy()
  })

  it('renders the count and clear controls in the rail when a query is active', () => {
    renderField()

    const rail = screen.getByTestId('history-search-rail')
    expect(rail).toContainElement(screen.getByTestId('history-search-count'))
    expect(rail).toContainElement(screen.getByTestId('history-search-clear'))
  })

  it('clears through the HeroUI search field without calling onChange twice', () => {
    const onChange = vi.fn()
    const onClear = vi.fn()
    renderField({ onChange, onClear })

    fireEvent.click(screen.getByTestId('history-search-clear'))

    expect(onClear).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls.filter(([value]) => value === '')).toHaveLength(1)
  })
})
