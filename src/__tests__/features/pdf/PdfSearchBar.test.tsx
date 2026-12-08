import { reactI18nextMockFactory } from '../../reactI18nextMock'

import PdfSearchBar from '@features/pdf/ui/components/PdfSearchBar'

import { TooltipProvider } from '@shared/ui/components/primitives'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => reactI18nextMockFactory())

const renderWithTooltip = (ui: React.ReactNode) => render(<TooltipProvider>{ui}</TooltipProvider>)

describe('PdfSearchBar', () => {
  it('renders closed state with file name and triggers onToggle on click', () => {
    const onToggle = vi.fn()
    renderWithTooltip(
      <PdfSearchBar
        isOpen={false}
        onToggle={onToggle}
        keyword=""
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onClear={vi.fn()}
        fileName="SampleDocument.pdf"
      />
    )

    expect(screen.getByText('SampleDocument.pdf')).toBeInTheDocument()

    fireEvent.click(screen.getByText('SampleDocument.pdf'))
    expect(onToggle).toHaveBeenCalled()
  })

  it('names the search entry point instead of only the document', () => {
    renderWithTooltip(
      <PdfSearchBar
        isOpen={false}
        onToggle={vi.fn()}
        keyword=""
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onClear={vi.fn()}
        fileName="SampleDocument.pdf"
      />
    )

    expect(screen.getByRole('button', { name: 'search: SampleDocument.pdf' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  })

  it('renders open search bar, handles input change and Enter search trigger', () => {
    const onKeywordChange = vi.fn()
    const onSearch = vi.fn()
    const onClear = vi.fn()

    renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="cardiology"
        onKeywordChange={onKeywordChange}
        onSearch={onSearch}
        onClear={onClear}
      />
    )

    const input = screen.getByDisplayValue('cardiology')
    expect(input).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'neurology' } })
    expect(onKeywordChange).toHaveBeenCalledWith('neurology')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSearch).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('does not trigger search on Enter during IME composition', () => {
    const onSearch = vi.fn()
    renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="nihon"
        onKeywordChange={vi.fn()}
        onSearch={onSearch}
        onClear={vi.fn()}
      />
    )

    const input = screen.getByDisplayValue('nihon')
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSearch).not.toHaveBeenCalled()

    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSearch).toHaveBeenCalledTimes(1)
  })

  it('supports case-sensitive, whole-word, search button and clear button controls', () => {
    const onSearch = vi.fn()
    const onKeywordChange = vi.fn()
    const onToggleCaseSensitive = vi.fn()
    const onToggleWholeWord = vi.fn()
    renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="cell"
        onKeywordChange={onKeywordChange}
        onSearch={onSearch}
        onClear={vi.fn()}
        caseSensitive={false}
        wholeWord={false}
        onToggleCaseSensitive={onToggleCaseSensitive}
        onToggleWholeWord={onToggleWholeWord}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'search' }))
    expect(onSearch).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'search_match_case' }))
    expect(onToggleCaseSensitive).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'search_whole_word' }))
    expect(onToggleWholeWord).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'clear' }))
    expect(onKeywordChange).toHaveBeenCalledWith('')
  })

  it('shows the total match count without a fictional current match', () => {
    const { rerender } = renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="cardiology"
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onClear={vi.fn()}
        matchCount={3}
      />
    )

    // Every match is painted at once; there is no active match to index.
    expect(screen.getByTestId('pdf-search-match-count')).toHaveTextContent('3')
    expect(screen.getByDisplayValue('cardiology')).not.toHaveAttribute('aria-invalid', 'true')

    rerender(
      <TooltipProvider>
        <PdfSearchBar
          isOpen
          onToggle={vi.fn()}
          keyword="not-in-this-document"
          onKeywordChange={vi.fn()}
          onSearch={vi.fn()}
          onClear={vi.fn()}
          matchCount={0}
        />
      </TooltipProvider>
    )

    expect(screen.getByTestId('pdf-search-match-count')).toHaveTextContent('0')
    // A valid query with no matches is not an invalid field; the count carries
    // the "no results" message for assistive technology instead.
    expect(screen.getByDisplayValue('not-in-this-document')).not.toHaveAttribute(
      'aria-invalid',
      'true'
    )
    expect(screen.getByTestId('pdf-search-match-count')).toHaveTextContent('search_no_results')
  })

  it('shows 0 without marking an empty query invalid', () => {
    renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="   "
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onClear={vi.fn()}
      />
    )

    expect(screen.getByTestId('pdf-search-match-count')).toHaveTextContent('0')
    expect(screen.getByRole('searchbox')).not.toHaveAttribute('aria-invalid', 'true')
  })

  // `autoFocus` focuses the field but does not select an existing query. After
  // reopening the bar the user should be able to type a replacement directly.
  it('focuses and selects an existing query when the bar opens', () => {
    renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="cardiology"
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onClear={vi.fn()}
      />
    )

    const input = screen.getByDisplayValue('cardiology') as HTMLInputElement
    expect(input).toHaveFocus()
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe('cardiology'.length)
  })

  // An empty field has no matches by definition. The parent resets its own
  // count, but a stale value must never paint next to an empty query.
  it('shows zero matches for an empty query even when the parent reports a stale count', () => {
    renderWithTooltip(
      <PdfSearchBar
        isOpen
        onToggle={vi.fn()}
        keyword="   "
        onKeywordChange={vi.fn()}
        onSearch={vi.fn()}
        onClear={vi.fn()}
        matchCount={7}
      />
    )

    expect(screen.getByTestId('pdf-search-match-count')).toHaveTextContent('0')
  })
})
