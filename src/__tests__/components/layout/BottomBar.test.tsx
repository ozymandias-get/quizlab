import BottomBar from '@app/ui/BottomBar/index'

import { TooltipProvider } from '@shared/ui/components/primitives'

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@app/providers', () => ({
  useAppearance: (selector?: (state: Record<string, unknown>) => unknown) => {
    const state = {
      toggleLayoutSwap: vi.fn(),
      isLayoutSwapped: false,
      visibleTools: {
        'tour-target-tool-settings': true,
        'tour-target-tool-swap': true,
        'tour-target-tool-pdf-focus': true,
        'tour-target-tool-ai-focus': true
      },
      visibleModels: {}
    }
    return selector ? selector(state) : state
  },
  useAppToolActions: () => ({})
}))

vi.mock('@app/providers/ai-context', () => ({
  useAiTabsList: () => ({ tabs: [] }),
  useAiModelsCatalog: () => ({ enabledModels: [], aiSites: {} }),
  useAiTabActions: () => ({ openAiWorkspace: vi.fn() })
}))

vi.mock('@platform/electron/api/useSiteSessionApi', () => ({
  useSiteSessionListQuery: () => ({ data: null, isLoading: false }),
  hasEnabledSiteSession: () => false,
  hasSiteSessionNeedingAttention: () => false
}))

vi.mock('@features/pdf', () => ({
  usePdfSelection: () => ({ pdfFile: null, activePdfTab: null }),
  usePdfTabStore: (selector: (s: { pdfTabs: never[]; activePdfTabId: null }) => unknown) =>
    selector({ pdfTabs: [], activePdfTabId: null })
}))

vi.mock('@app/ui/BottomBar/SettingsModalPortal', () => ({
  default: ({ isOpen, onClose, initialTab }: any) =>
    isOpen ? (
      <div data-testid="settings-modal">
        Settings Modal Content
        <span>{initialTab}</span>
        <button onClick={onClose}>Close Modal</button>
      </div>
    ) : null
}))

vi.mock('react-dom', async () => {
  const actual = await vi.importActual('react-dom')
  return {
    ...actual,
    createPortal: (node: any) => node
  }
})

vi.mock('@ui/components/Icons', () => ({
  AiHubIcon: (props: any) => <svg {...props} data-testid="ai-hub" />,
  SettingsIcon: (props: any) => <svg {...props} data-testid="settings-icon" />,
  SwapIcon: (props: any) => <svg {...props} data-testid="swap-icon" />,
  ExpandIcon: (props: any) => <svg {...props} data-testid="expand-icon" />,
  SparklesExpandIcon: (props: any) => <svg {...props} data-testid="sparkles-expand-icon" />,
  MagicWandIcon: (props: any) => <svg {...props} data-testid="magic-wand" />,
  GlobeIcon: (props: any) => <svg {...props} data-testid="globe-icon" />,
  LoaderIcon: (props: any) => <svg {...props} data-testid="loader-icon" />,
  getAiIcon: () => null
}))

const renderBar = (props: Record<string, unknown> = {}) =>
  render(
    <TooltipProvider delayDuration={0}>
      <BottomBar {...props} />
    </TooltipProvider>
  )

describe('BottomBar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders the resizer hub with two drag areas and two handle pills', () => {
    const { container } = renderBar()

    expect(container.querySelector('.resizer-hub-container')).toBeInTheDocument()
    // The vertical track is a `.resizer-drag-area::after` pseudo-element, so
    // only the pill is observable in the DOM.
    expect(container.querySelectorAll('.resizer-drag-area')).toHaveLength(2)
    expect(container.querySelectorAll('.resizer-handle')).toHaveLength(2)
    expect(container.querySelectorAll('[class*="lucide-grip-vertical"]')).toHaveLength(2)
  })

  it('opens and closes the settings modal from the dock', () => {
    // BottomBar keeps this state locally; the AI surface learns about it through
    // the shared dialog registry, not through props.
    renderBar()
    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument()

    fireEvent.click(document.querySelector('#tour-target-tool-settings') as HTMLElement)
    expect(screen.getByTestId('settings-modal')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close Modal' }))
    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument()
  })

  it('exposes the current split position on the focusable separators', () => {
    const { container } = renderBar({ panelWidthPercent: 62 })
    const dragAreas = container.querySelectorAll('.resizer-drag-area')

    for (const dragArea of dragAreas) {
      expect(dragArea).toHaveAttribute('aria-valuenow', '62')
      expect(dragArea).toHaveAttribute('aria-valuemin', '0')
      expect(dragArea).toHaveAttribute('aria-valuemax', '100')
      expect(dragArea).toHaveAttribute('aria-label', 'Resize Panels')
    }
  })

  it('fires onPointerDown when a drag area is pressed', () => {
    const onPointerDown = vi.fn()
    const { container } = renderBar({ onPointerDown })
    const dragAreas = container.querySelectorAll('.resizer-drag-area')
    fireEvent.pointerDown(dragAreas[0])
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('fires onHoverChange on mouse enter/leave', () => {
    const onHoverChange = vi.fn()
    const { container } = renderBar({ onHoverChange })
    const hub = container.querySelector('.resizer-hub-container')!
    fireEvent.mouseEnter(hub)
    expect(onHoverChange).toHaveBeenCalledWith(true)
    fireEvent.mouseLeave(hub)
    expect(onHoverChange).toHaveBeenCalledWith(false)
  })

  it('disconnects its resize observers on unmount', () => {
    const disconnect = vi.spyOn(ResizeObserver.prototype, 'disconnect')
    const { unmount } = renderBar()

    unmount()

    expect(disconnect).toHaveBeenCalled()
    disconnect.mockRestore()
  })
})
