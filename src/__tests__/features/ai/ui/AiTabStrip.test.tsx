import { reactI18nextMockFactory } from '../../../reactI18nextMock'

import AiTabStrip from '@features/ai/ui/AiTabStrip'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockToggleFocusMode = vi.fn()

type MockFocusMode = 'ai' | 'pdf' | null
let mockFocusMode: MockFocusMode = null

vi.mock('@app/providers', () => ({
  useAppearance: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      isLayoutSwapped: false,
      focusMode: mockFocusMode,
      toggleFocusMode: mockToggleFocusMode
    })
}))

vi.mock('@app/providers/ai-context', () => ({
  useAiTabsSliceState: () => ({ tabs: [], activeTabId: '' }),
  useAiSites: () => ({}),
  useAiContentPresence: () => ({ hasActiveContent: false }),
  useAiTabActions: () => ({
    setActiveTab: vi.fn(),
    closeTab: vi.fn(),
    moveTab: vi.fn()
  }),
  useAiContentHostActions: () => ({ reloadActiveContent: vi.fn() })
}))

vi.mock('react-i18next', () => reactI18nextMockFactory())

function renderStrip() {
  const onOpenSettings = vi.fn()
  render(
    <TooltipProvider delayDuration={0}>
      <AiTabStrip onOpenSettings={onOpenSettings} getTabUrl={() => undefined} />
    </TooltipProvider>
  )
  return { onOpenSettings }
}

describe('AiTabStrip controls', () => {
  beforeEach(() => {
    mockFocusMode = null
    mockToggleFocusMode.mockClear()
  })

  it('keeps settings reachable when there are no AI tabs', () => {
    const { onOpenSettings } = renderStrip()

    fireEvent.click(screen.getByRole('button', { name: 'settings' }))

    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('renders every fixed control at the compact width the capacity pass reserves', () => {
    renderStrip()

    for (const name of [
      'ai_home.home',
      'ai_home.refresh_page',
      'ai_home.pin_project',
      'settings',
      'ai_focus'
    ]) {
      expect(screen.getByRole('button', { name })).toHaveClass('size-7')
    }
  })

  it('still opens the settings tooltip from the top strip', async () => {
    renderStrip()
    const settings = screen.getByRole('button', { name: 'settings' })

    fireEvent.pointerDown(document.body)
    fireEvent.pointerEnter(settings)

    // jsdom cannot report the resolved floating position; the `left` placement
    // contract is asserted in the tooltip primitive test and checked visually.
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('settings'))
  })

  it('enters AI focus from the tab strip', () => {
    renderStrip()

    fireEvent.click(screen.getByRole('button', { name: 'ai_focus' }))

    expect(mockToggleFocusMode).toHaveBeenCalledWith('ai')
  })

  it('does not offer a second focus entry inside the AI focus overlay', () => {
    mockFocusMode = 'ai'
    renderStrip()

    expect(screen.queryByRole('button', { name: 'ai_focus' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'settings' })).toBeInTheDocument()
  })
})
