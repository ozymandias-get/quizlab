import MainWorkspace from '@app/ui/MainWorkspace'

import { render, screen } from '@testing-library/react'
import { createRef, type RefObject } from 'react'
import { describe, expect, it, vi } from 'vitest'

// NOTE: AiViewSurface is mocked because it is lazy-loaded. Assertions below only
// cover DOM rendered by MainWorkspace itself — never the mock's own markup,
// otherwise the test would pass even if MainWorkspace broke (tautology).
vi.mock('@features/ai/aiViewSurface', () => ({
  AiViewSurface: () => <div data-testid="ai-content">AI Content</div>
}))

vi.mock('@app/ui/PanelResizer', () => ({
  default: () => <div data-testid="panel-resizer" role="separator" />
}))

vi.mock('@ui/components/PanelLoadingPlaceholder', () => ({
  default: () => <div data-testid="panel-loading-placeholder" />
}))

vi.mock('@ui/layout/LeftPanel', () => ({
  default: () => <div data-testid="left-panel">Left Panel</div>
}))

function workspaceProps(
  props?: Partial<React.ComponentProps<typeof MainWorkspace>>
): React.ComponentProps<typeof MainWorkspace> {
  const leftPanelRef = createRef<HTMLDivElement>() as RefObject<HTMLDivElement>
  const resizerRef = createRef<HTMLDivElement>() as RefObject<HTMLDivElement>

  return {
    isLayoutSwapped: false,
    leftPanelWidth: 50,
    leftPanelRef,
    resizerRef,
    handlePointerDown: vi.fn(),
    handlePointerMove: vi.fn(),
    handlePointerUp: vi.fn(),
    handleLostPointerCapture: vi.fn(),
    isAiSurfaceMounted: true,
    isResizing: false,
    leftPanelProps: {} as never,
    isAiSurfaceActive: true,
    onOpenSettings: vi.fn(),
    aiViewSurfaceState: {
      aliveTabIds: [],
      showHome: true,
      showHideHome: { show: vi.fn(), hide: vi.fn() },
      coldTabIds: new Set<string>(),
      recordTabUrl: vi.fn(),
      getRestoredUrl: () => undefined,
      tabUrlRequests: {},
      requestTabUrl: vi.fn(),
      clearTabUrlRequest: vi.fn()
    },
    ...props
  }
}

function renderWorkspace(props?: Partial<React.ComponentProps<typeof MainWorkspace>>) {
  return render(<MainWorkspace {...workspaceProps(props)} />)
}

describe('MainWorkspace', () => {
  it('lays panels out left-to-right by default, reversed when swapped', () => {
    const normal = renderWorkspace()
    const main = normal.container.querySelector('main')
    expect(main?.className).toMatch(/(^|\s)flex-row(\s|$)/)
    expect(main?.className).not.toContain('flex-row-reverse')
    normal.unmount()

    const swapped = renderWorkspace({ isLayoutSwapped: true })
    expect(swapped.container.querySelector('main')?.className).toContain('flex-row-reverse')
  })

  it('renders a single panel resizer between the two panes', () => {
    renderWorkspace()

    expect(screen.getAllByRole('separator')).toHaveLength(1)
    expect(screen.getByTestId('panel-resizer')).toBeInTheDocument()
  })

  it('shows the neutral placeholder instead of the content when it is not mounted', () => {
    renderWorkspace({ isAiSurfaceMounted: false })

    expect(screen.getByTestId('panel-loading-placeholder')).toBeInTheDocument()
    expect(screen.queryByTestId('ai-content')).not.toBeInTheDocument()
  })

  it('unmounts immediately on focus handoff instead of being stranded under the overlay', () => {
    function WorkspaceHandoff({ isWorkspaceVisible }: { isWorkspaceVisible: boolean }) {
      return isWorkspaceVisible ? <MainWorkspace {...workspaceProps()} /> : null
    }

    const { rerender } = render(<WorkspaceHandoff isWorkspaceVisible />)
    expect(screen.getByTestId('left-panel')).toBeInTheDocument()

    rerender(<WorkspaceHandoff isWorkspaceVisible={false} />)

    // Focus mode never runs with two live surfaces.
    expect(screen.queryByTestId('left-panel')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ai-content')).not.toBeInTheDocument()
  })
})
