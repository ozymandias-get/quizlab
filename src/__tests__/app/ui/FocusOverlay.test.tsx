import FocusOverlay from '@app/ui/FocusOverlay'

import { useAppearance } from '@shared/stores/appearanceStore'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockUsePdfSelection = vi.fn()
vi.mock('@features/pdf', () => ({
  usePdfSelection: () => mockUsePdfSelection(),
  usePdfOpenActions: () => ({ handleSelectPdf: vi.fn(), resumeLastPdf: vi.fn() }),
  useReadingProgressPersistence: () => ({}),
  usePdfTabStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector(
      new Proxy(
        {},
        {
          get: (_t, prop) =>
            typeof prop === 'string' && prop.startsWith('pdf')
              ? []
              : prop === 'activePdfTabId'
                ? null
                : vi.fn()
        }
      )
    )
}))

vi.mock('@features/pdf/viewer', () => ({
  PdfTabStrip: () => <div data-testid="pdf-tab-strip" />,
  PdfViewer: () => <div data-testid="pdf-viewer">PDF Viewer</div>
}))

const mockAiViewSurface = vi.fn()
vi.mock('@features/ai/aiViewSurface', () => ({
  AiViewSurface: (props: unknown) => {
    mockAiViewSurface(props)
    return <div data-testid="ai-content">AI Content</div>
  }
}))

const lastSurfaceProps = (): Record<string, unknown> =>
  (mockAiViewSurface.mock.calls.at(-1)?.[0] ?? {}) as Record<string, unknown>

vi.mock('@ui/components/PanelLoadingPlaceholder', () => ({
  default: () => <div data-testid="panel-loading-placeholder" />
}))

vi.mock('@ui/components/ErrorBoundary', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const translations: Record<string, string> = {
        error_pdf_handler: 'PDF error',
        error_pdf_viewer: 'PDF viewer error',
        focus_close_aria: 'Exit fullscreen'
      }
      return translations[key] ?? key
    },
    i18n: { language: 'en' }
  })
}))

const surfaceState = {
  aliveTabIds: [] as string[],
  showHome: true,
  showHideHome: { show: vi.fn(), hide: vi.fn() },
  coldTabIds: new Set<string>(),
  recordTabUrl: vi.fn(),
  getRestoredUrl: () => undefined,
  tabUrlRequests: {} as Record<string, never>,
  requestTabUrl: vi.fn(),
  clearTabUrlRequest: vi.fn()
}

describe('FocusOverlay', () => {
  const defaultPdfSelection = {
    pdfFile: null,
    pdfTabs: [],
    activePdfTab: null,
    activePdfTabId: '',
    setActivePdfTab: vi.fn(),
    closePdfTab: vi.fn(),
    movePdfTab: vi.fn(),
    handleSelectPdf: vi.fn(),
    updateReadingProgress: vi.fn(),
    resumeLastPdf: vi.fn(),
    recentReadingInfo: null,
    clearLastReading: vi.fn(),
    restoreRecentReading: vi.fn(),
    addEmptyPdfTab: vi.fn(),
    openGoogleDriveTab: vi.fn(),
    activeTabInitialPage: undefined,
    goToPdfHome: vi.fn()
  }

  beforeEach(() => {
    mockAiViewSurface.mockClear()
    mockUsePdfSelection.mockReturnValue({ ...defaultPdfSelection })
    // The overlay reads the open session from the appearance store; App renders
    // it while a focus mode is set.
    useAppearance.setState({ focusMode: 'ai' })
  })

  afterEach(() => {
    vi.useRealTimers()
    useAppearance.setState({ focusMode: null })
  })

  it('renders the AI content when mode is "ai" and the content is mounted', async () => {
    render(
      <FocusOverlay
        mode="ai"
        onClose={vi.fn()}
        isAiSurfaceMounted
        isResizing={false}
        isAiSurfaceActive
        aiViewSurfaceState={surfaceState}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('ai-content')).toBeInTheDocument()
    })
    expect(mockAiViewSurface).toHaveBeenCalledWith(
      expect.objectContaining({
        isResizing: false,
        isSurfaceActive: true
      })
    )
  })

  it('renders a neutral placeholder while AI is still mounting', () => {
    render(
      <FocusOverlay
        mode="ai"
        onClose={vi.fn()}
        isAiSurfaceMounted={false}
        isResizing={false}
        isAiSurfaceActive
        aiViewSurfaceState={surfaceState}
      />
    )

    expect(screen.getByTestId('panel-loading-placeholder')).toBeInTheDocument()
    expect(screen.queryByTestId('ai-content')).not.toBeInTheDocument()
  })

  it('renders the PDF viewer when mode is "pdf"', async () => {
    render(
      <FocusOverlay
        mode="pdf"
        onClose={vi.fn()}
        isAiSurfaceMounted
        isResizing={false}
        isAiSurfaceActive
        aiViewSurfaceState={surfaceState}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('pdf-viewer')).toBeInTheDocument()
    })
  })

  it('requests close when the close button is clicked', () => {
    const onClose = vi.fn()
    render(
      <FocusOverlay
        mode="ai"
        onClose={onClose}
        isAiSurfaceMounted
        isResizing={false}
        isAiSurfaceActive
        aiViewSurfaceState={surfaceState}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  const renderOverlay = (onClose = vi.fn()) =>
    render(
      <FocusOverlay
        mode="ai"
        onClose={onClose}
        isAiSurfaceMounted
        isResizing={false}
        isAiSurfaceActive
        aiViewSurfaceState={surfaceState}
      />
    )

  const closeButton = () => screen.getByRole('button', { name: 'Exit fullscreen' })

  /** Flushes the lazy surface import so the shell's props are observable. */
  const settleLazyLoad = async () => {
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('reveals the view after the shell settle window', async () => {
    vi.useFakeTimers()
    renderOverlay()
    await settleLazyLoad()
    expect(lastSurfaceProps().isRevealInProgress).toBe(true)

    act(() => {
      vi.advanceTimersByTime(219)
    })
    expect(lastSurfaceProps().isRevealInProgress).toBe(true)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(lastSurfaceProps().isRevealInProgress).toBe(false)
  })

  it('keeps the view hidden when a close lands before the settle window', async () => {
    vi.useFakeTimers()
    renderOverlay()
    await settleLazyLoad()
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(lastSurfaceProps().isRevealInProgress).toBe(true)

    fireEvent.click(closeButton())
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(lastSurfaceProps().isRevealInProgress).toBe(true)
  })

  it('does not let a previous session reveal the next session', async () => {
    vi.useFakeTimers()
    const first = renderOverlay()
    await settleLazyLoad()
    act(() => {
      vi.advanceTimersByTime(100)
    })
    fireEvent.click(closeButton())
    first.unmount()

    renderOverlay()
    await settleLazyLoad()
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(lastSurfaceProps().isRevealInProgress).toBe(true)

    act(() => {
      vi.advanceTimersByTime(70)
    })
    expect(lastSurfaceProps().isRevealInProgress).toBe(false)
  })

  it('requests close when Escape is pressed', () => {
    const onClose = vi.fn()
    render(
      <FocusOverlay
        mode="ai"
        onClose={onClose}
        isAiSurfaceMounted
        isResizing={false}
        isAiSurfaceActive
        aiViewSurfaceState={surfaceState}
      />
    )

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('wins Escape before a component capture handler stops propagation', () => {
    const onClose = vi.fn()
    renderOverlay(onClose)
    const stopAtDocument = (event: KeyboardEvent) => event.stopPropagation()
    document.addEventListener('keydown', stopAtDocument, true)

    act(() => {
      fireEvent.keyDown(closeButton(), { key: 'Escape' })
    })
    document.removeEventListener('keydown', stopAtDocument, true)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not request close on Escape when typing in an input', () => {
    const onClose = vi.fn()
    render(
      <div>
        <input data-testid="input-field" />
        <FocusOverlay
          mode="ai"
          onClose={onClose}
          isAiSurfaceMounted
          isResizing={false}
          isAiSurfaceActive
          aiViewSurfaceState={surfaceState}
        />
      </div>
    )

    const input = screen.getByTestId('input-field')
    act(() => {
      input.focus()
      fireEvent.keyDown(input, { key: 'Escape' })
    })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('traps Tab focus inside the overlay dialog instead of leaking behind it', () => {
    render(
      <div>
        <button type="button" data-testid="outside-btn">
          Outside
        </button>
        <FocusOverlay
          mode="ai"
          onClose={vi.fn()}
          isAiSurfaceMounted
          isResizing={false}
          isAiSurfaceActive
          aiViewSurfaceState={surfaceState}
        />
      </div>
    )

    const outside = screen.getByTestId('outside-btn')
    const exitButton = closeButton()

    act(() => {
      outside.focus()
      fireEvent.keyDown(outside, { key: 'Tab' })
    })
    expect(document.activeElement).toBe(exitButton)

    act(() => {
      fireEvent.keyDown(exitButton, { key: 'Tab', shiftKey: true })
    })
    expect(document.activeElement).toBe(exitButton)
  })
})
