import AiTabStrip from '@features/ai/ui/AiTabStrip'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { fireEvent, render, screen } from '@testing-library/react'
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

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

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
