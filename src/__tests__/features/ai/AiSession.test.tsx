vi.mock('@platform/electron/api/useSiteSessionApi', () => ({
  useSiteSessionListQuery: () => ({ data: { views: [] } })
}))
import AiSession from '@features/ai/ui/AiSession'

import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const useManagedContentView = vi.fn()

vi.mock('@app/providers/ai-context', () => ({
  useAiTabActions: () => ({}),
  useAiSites: () => ({
    'gpt-4': { url: 'https://chat.openai.com', displayName: 'ChatGPT' },
    'claude-3': { url: 'https://claude.ai', displayName: 'Claude' },
    'loading-model': { url: 'https://loading.test', displayName: 'Loading' },
    'pending-reveal-model': { url: 'https://pending.test', displayName: 'Pending' },
    'error-model': { url: 'https://error.test', displayName: 'Broken' }
  }),
  useAiContentHostActions: () => ({
    registerContent: vi.fn()
  })
}))

vi.mock('@shared/hooks/aiContent/useManagedContentView', () => ({
  useManagedContentView: (options: unknown) => useManagedContentView(options)
}))

vi.mock('@shared/hooks/aiContent/aiViewClient', () => ({
  getAiViewClient: () => ({})
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

vi.mock('@shared/hooks/aiContent/useAiContentLifecycle', () => ({
  useAiContentLifecycle: ({ currentAI }: { currentAI: string }) => {
    if (currentAI === 'error-model') {
      return {
        isLoading: false,
        error: 'Failed to load',
        hasLoadedOnce: true,
        handleRetry: vi.fn()
      }
    }
    if (currentAI === 'loading-model') {
      return { isLoading: true, error: null, hasLoadedOnce: false, handleRetry: vi.fn() }
    }
    return { isLoading: false, error: null, hasLoadedOnce: true, handleRetry: vi.fn() }
  }
}))

vi.mock('@ui/components/AiSiteLoader', () => ({
  default: () => <div data-testid="ai-site-loader">Loading...</div>
}))

vi.mock('@features/ai/ui/AiErrorView', () => ({
  default: ({ error, onRetry }: { error: string; onRetry: () => void }) => (
    <div data-testid="ai-error-view">
      Error: {error}
      <button onClick={onRetry}>Retry</button>
    </div>
  )
}))

const defaultTab = { id: '1', modelId: 'gpt-4', title: 'GPT-4' }

const defaultProps = {
  isSurfaceActive: true,
  isOverlayActive: false
}

describe('AiSession', () => {
  beforeEach(() => {
    useManagedContentView.mockReset()
    useManagedContentView.mockImplementation((options: { modelId: string; isEnabled: boolean }) => {
      const base = {
        isLoading: false,
        error: null as string | null,
        hasLoadedOnce: true,
        handleRetry: vi.fn(),
        setHostElement: vi.fn()
      }
      if (!options.isEnabled) return { ...base, hasLoadedOnce: false }
      if (options.modelId === 'loading-model') {
        return { ...base, isLoading: true, hasLoadedOnce: false }
      }
      if (options.modelId === 'pending-reveal-model') {
        // The load flag already dropped (for example after an aborted redirect
        // hop) while the first reveal has not happened yet.
        return { ...base, isLoading: false, hasLoadedOnce: false }
      }
      if (options.modelId === 'error-model') {
        return { ...base, error: 'Failed to load' }
      }
      return base
    })
  })

  const lastOptions = () => useManagedContentView.mock.calls.at(-1)?.[0]

  it('renders a host placeholder for the managed native view', () => {
    const { container } = render(<AiSession tab={defaultTab} isActive {...defaultProps} />)
    const host = container.querySelector('[data-ai-view-host]')
    expect(host).toBeInTheDocument()
    expect(host).toHaveClass('h-full')
    expect(host).toHaveClass('w-full')
  })

  it('addresses the main-process view by tab id and model, never by partition', () => {
    render(<AiSession tab={defaultTab} isActive {...defaultProps} />)

    const options = lastOptions() as {
      viewId: string
      source: { kind: string; modelId: string }
      isHostOwner: boolean
      revealAfterFirstLoad: boolean
    }
    expect(options.viewId).toBe(defaultTab.id)
    expect(options.source).toEqual({ kind: 'ai-platform', modelId: 'gpt-4' })
    expect(options.isHostOwner).toBe(true)
    expect(options.revealAfterFirstLoad).toBe(true)
  })

  it('does not re-target the managed view when the cached navigation URL changes', () => {
    const { rerender } = render(<AiSession tab={defaultTab} isActive {...defaultProps} />)
    const firstOptions = lastOptions()

    rerender(
      <AiSession
        tab={defaultTab}
        isActive
        restoredUrl="https://chat.openai.com/c/existing-chat"
        {...defaultProps}
      />
    )

    const secondOptions = lastOptions() as { viewId: string; source: unknown }
    expect(secondOptions.viewId).toBe(firstOptions.viewId)
    expect(secondOptions.source).toEqual(firstOptions.source)
  })

  it('navigates a live view to the requested conversation once it is ready', async () => {
    const loadUrl = vi.fn(async () => true)
    const getUrl = vi.fn(async () => 'https://chat.openai.com/')
    Object.defineProperty(window, 'electronAPI', {
      value: { aiView: { getUrl, loadUrl } },
      configurable: true,
      writable: true
    })

    render(
      <AiSession
        tab={defaultTab}
        isActive
        {...defaultProps}
        urlRequest={{
          modelId: 'gpt-4',
          url: 'https://chat.openai.com/c/abc',
          nonce: 7
        }}
      />
    )

    await waitFor(() =>
      expect(loadUrl).toHaveBeenCalledWith({
        viewId: '1',
        url: 'https://chat.openai.com/c/abc'
      })
    )

    Reflect.deleteProperty(window, 'electronAPI')
  })

  it('hides when inactive', () => {
    const { container } = render(<AiSession tab={defaultTab} isActive={false} {...defaultProps} />)
    const wrapper = container.firstChild as HTMLElement
    expect(wrapper).toHaveStyle({ visibility: 'hidden' })
    expect((lastOptions() as { visible: boolean }).visible).toBe(false)
  })

  it('never owns the host while another surface is active', () => {
    render(<AiSession tab={defaultTab} isActive {...defaultProps} isSurfaceActive={false} />)
    expect((lastOptions() as { isHostOwner: boolean }).isHostOwner).toBe(false)
  })

  it('treats an overlay (home) as hidden', () => {
    render(<AiSession tab={defaultTab} isActive {...defaultProps} isOverlayActive />)
    expect((lastOptions() as { visible: boolean }).visible).toBe(false)
  })

  it('keeps host ownership while inactive so it can still hide its view', () => {
    // Regression guard: ownership used to be gated on `isActive`, which meant
    // that showing AI Home left nobody able to publish `visible: false`. The
    // native view then kept its last rectangle and stayed painted over the home
    // screen, offset from the panel it belonged to.
    const { rerender } = render(<AiSession tab={defaultTab} isActive {...defaultProps} />)
    expect((lastOptions() as { isHostOwner: boolean }).isHostOwner).toBe(true)

    rerender(<AiSession tab={defaultTab} isActive={false} {...defaultProps} />)

    const options = lastOptions() as { isHostOwner: boolean; visible: boolean }
    expect(options.isHostOwner).toBe(true)
    expect(options.visible).toBe(false)
  })

  it('releases the view while a focus shell is above it', () => {
    // The workspace keeps its DOM for the exit animation. It may not position
    // the view any more (`visible` false), but it must stay the owner long
    // enough to publish that hide: the manager rejects the focus host until the
    // stale claim is released, and a view painted above the shell is worse than
    // a dark panel for those frames.
    render(
      <AiSession
        tab={defaultTab}
        isActive
        {...defaultProps}
        isSurfaceActive={false}
        isOverlayActive
        isBehindFocusShell
      />
    )

    const options = lastOptions() as { isHostOwner: boolean; visible: boolean }
    expect(options.isHostOwner).toBe(true)
    expect(options.visible).toBe(false)
  })

  it('shows loader when loading', () => {
    render(
      <AiSession tab={{ ...defaultTab, modelId: 'loading-model' }} isActive {...defaultProps} />
    )
    expect(screen.getByTestId('ai-site-loader')).toBeInTheDocument()
  })

  it('keeps the loader up until the first reveal, even when the load flag is down', () => {
    // Regression guard: a transient failure (an aborted redirect hop) used to
    // clear `isLoading` before `hasLoadedOnce`, which hid both the native view
    // and the splash. The panel then showed only its background for the rest
    // of the redirect.
    render(
      <AiSession
        tab={{ ...defaultTab, modelId: 'pending-reveal-model' }}
        isActive
        {...defaultProps}
      />
    )
    expect(screen.getByTestId('ai-site-loader')).toBeInTheDocument()
  })

  it('drops the loader after the first reveal', () => {
    render(<AiSession tab={defaultTab} isActive {...defaultProps} />)
    expect(screen.queryByTestId('ai-site-loader')).toBeNull()
  })

  it('shows error view when error occurs', async () => {
    render(<AiSession tab={{ ...defaultTab, modelId: 'error-model' }} isActive {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByTestId('ai-error-view')).toBeInTheDocument()
    })
    expect(screen.getByText('Error: Failed to load')).toBeInTheDocument()
  })
})
