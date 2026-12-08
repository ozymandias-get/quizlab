import { reactI18nextMockFactory } from '../../reactI18nextMock'

import type { PdfTab } from '@features/pdf/hooks/types'
import PdfTabStrip from '@features/pdf/ui/components/PdfTabStrip'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockToggleFocusMode = vi.fn()

vi.mock('@app/providers', () => ({
  useAppearance: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      isLayoutSwapped: false,
      toggleFocusMode: mockToggleFocusMode
    })
}))

vi.mock('react-i18next', () => reactI18nextMockFactory())

function makeTab(overrides: Partial<PdfTab>): PdfTab {
  return { id: 'pdf-1', title: 'Document', ...overrides } as PdfTab
}

function renderStrip(tabs: PdfTab[], activeTabId = tabs[0]?.id ?? '') {
  render(
    <TooltipProvider delayDuration={0}>
      <PdfTabStrip
        tabs={tabs}
        activeTabId={activeTabId}
        onSetActiveTab={vi.fn()}
        onCloseTab={vi.fn()}
        onMoveTab={vi.fn()}
        onAddTab={vi.fn()}
      />
    </TooltipProvider>
  )
}

describe('PdfTabStrip focus control', () => {
  beforeEach(() => {
    mockToggleFocusMode.mockClear()
  })

  it('renders nothing without a PDF tab, so no focus entry is offered', () => {
    const { container } = render(
      <TooltipProvider delayDuration={0}>
        <PdfTabStrip
          tabs={[]}
          activeTabId=""
          onSetActiveTab={vi.fn()}
          onCloseTab={vi.fn()}
          onMoveTab={vi.fn()}
          onAddTab={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('enters focus when the active tab has a PDF file', () => {
    renderStrip([makeTab({ file: { name: 'document.pdf' } as never })])
    const focus = screen.getByRole('button', { name: 'pdf_focus' })

    expect(focus).toBeEnabled()
    fireEvent.click(focus)

    expect(mockToggleFocusMode).toHaveBeenCalledWith('pdf')
  })

  it('keeps the focus entry available for a Google Drive tab', () => {
    renderStrip([makeTab({ kind: 'drive' })])
    const focus = screen.getByRole('button', { name: 'pdf_focus' })

    expect(focus).toBeEnabled()
    fireEvent.click(focus)

    expect(mockToggleFocusMode).toHaveBeenCalledWith('pdf')
  })

  it('still opens the focus tooltip from the top strip', async () => {
    renderStrip([makeTab({ file: { name: 'document.pdf' } as never })])
    const focus = screen.getByRole('button', { name: 'pdf_focus' })

    fireEvent.pointerDown(document.body)
    fireEvent.pointerEnter(focus)

    // jsdom cannot report the resolved floating position; the `left` placement
    // contract is asserted in the tooltip primitive test and checked visually.
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('pdf_focus'))
  })

  it('disables focus for an empty placeholder tab', () => {
    renderStrip([makeTab({})])
    const focus = screen.getByRole('button', { name: 'pdf_focus_no_doc' })

    expect(focus).toBeDisabled()
    fireEvent.click(focus)

    expect(mockToggleFocusMode).not.toHaveBeenCalled()
  })
})
