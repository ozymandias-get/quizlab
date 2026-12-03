import ToastContainer from '@app/components/Toast/ToastContainer'
import { useAppearance } from '@shared/stores/appearanceStore'
import { type Toast, useToastStore } from '@shared/stores/toastStore'

import { ToastQueue } from '@heroui/react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockI18n = vi.hoisted(() => ({
  language: 'tr',
  changeLanguage: vi.fn(),
  // The link-intent guard re-renders the toast text before opening a URL.
  t: (key: string) => key
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: mockI18n
  })
}))

const sync = vi.fn()
const resize = vi.fn()
const interaction = vi.fn()
const intent = vi.fn()
const requestState = vi.fn()
const openExternal = vi.fn(async () => true)
let intentListener:
  ((value: { id: string; decision: 'close' | 'action' | 'link'; url?: string }) => void) | null =
  null
let interactionListener: ((paused: boolean) => void) | null = null
let readyListener: ((ready: boolean) => void) | null = null
let unavailableListener: (() => void) | null = null
let systemLight = false
let systemThemeListener: (() => void) | null = null

const overlayApi = {
  sync,
  resize,
  interaction,
  intent,
  requestState,
  notifyReady: vi.fn(),
  onState: () => () => {},
  onReady: (listener: typeof readyListener) => {
    readyListener = listener
    return () => {
      readyListener = null
    }
  },
  onIntent: (listener: typeof intentListener) => {
    intentListener = listener
    return () => {
      intentListener = null
    }
  },
  onInteraction: (listener: typeof interactionListener) => {
    interactionListener = listener
    return () => {
      interactionListener = null
    }
  },
  onUnavailable: (listener: () => void) => {
    unavailableListener = listener
    return () => {
      unavailableListener = null
    }
  }
}

function setToasts(...toasts: Toast[]) {
  act(() => {
    useToastStore.setState({ toasts })
  })
}

const ACTION_TOAST: Toast = {
  id: 'toast-1',
  type: 'warning',
  message: 'toast_message',
  title: 'toast_title',
  actionLabel: 'undo',
  duration: 60_000,
  createdAt: 1,
  onAction: vi.fn(),
  onDismiss: vi.fn()
}

const SECOND_TOAST: Toast = {
  id: 'toast-2',
  type: 'info',
  message: 'second_toast',
  duration: 60_000,
  createdAt: 2
}

const THIRD_TOAST: Toast = {
  id: 'toast-3',
  type: 'info',
  message: 'third_toast',
  duration: 60_000,
  createdAt: 3
}

const LINK_TOAST: Toast = {
  id: 'toast-link',
  type: 'error',
  message: 'Open https://example.com/help for details',
  duration: 60_000,
  createdAt: 2
}

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  sync.mockClear()
  intent.mockClear()
  requestState.mockClear()
  intentListener = null
  interactionListener = null
  readyListener = null
  unavailableListener = null
  ;(ACTION_TOAST.onAction as ReturnType<typeof vi.fn>).mockClear()
  ;(ACTION_TOAST.onDismiss as ReturnType<typeof vi.fn>).mockClear()
  openExternal.mockClear()
  mockI18n.language = 'tr'
  systemLight = false
  systemThemeListener = null
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('prefers-color-scheme: light') ? systemLight : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'change') systemThemeListener = listener
        },
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }) as unknown as MediaQueryList
  )
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { toastOverlay: overlayApi, openExternal }
  })
})

afterEach(() => {
  useToastStore.setState({ toasts: [] })
  useAppearance.setState({ themeMode: 'dark' })
  Reflect.deleteProperty(window, 'electronAPI')
  vi.restoreAllMocks()
})

function markOverlayReady() {
  act(() => {
    readyListener?.(true)
  })
}

describe('ToastContainer native overlay bridge', () => {
  it('publishes the store snapshot and hides the in-DOM stack', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)

    await waitFor(() =>
      expect(sync).toHaveBeenCalledWith({
        language: 'tr',
        theme: 'dark',
        toasts: [
          expect.objectContaining({
            id: 'toast-1',
            type: 'warning',
            message: 'toast_message',
            actionLabel: 'undo'
          })
        ]
      })
    )

    // The DOM stack must remain the presentation owner until the native
    // renderer confirms its own React tree has mounted.
    expect(screen.getByRole('region', { name: 'notifications' })).not.toHaveClass('toast-underlay')
    markOverlayReady()
    expect(screen.getByRole('region', { name: 'notifications' })).toHaveClass('toast-underlay')
  })

  it('runs the store action callbacks exactly once when the overlay reports a decision', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)

    await waitFor(() => expect(intentListener).not.toBeNull())
    act(() => {
      intentListener?.({ id: 'toast-1', decision: 'action' })
      // A duplicated IPC delivery must not run the user's callback twice.
      intentListener?.({ id: 'toast-1', decision: 'action' })
    })

    expect(ACTION_TOAST.onAction).toHaveBeenCalledTimes(1)
    expect(ACTION_TOAST.onDismiss).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0))
  })

  it('releases the toast even when the action callback throws', async () => {
    ;(ACTION_TOAST.onAction as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error('action failed')
    })
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(intentListener).not.toBeNull())

    act(() => {
      expect(() => intentListener?.({ id: 'toast-1', decision: 'action' })).toThrow('action failed')
    })

    expect(ACTION_TOAST.onDismiss).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0))
  })

  it('opens a link that the exact live toast renders, without dismissing it', async () => {
    setToasts(LINK_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(intentListener).not.toBeNull())

    act(() => {
      intentListener?.({
        id: 'toast-link',
        decision: 'link',
        url: 'https://example.com/help'
      })
    })

    expect(openExternal).toHaveBeenCalledWith('https://example.com/help')
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  it('refuses a link intent that the toast does not render', async () => {
    setToasts(LINK_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(intentListener).not.toBeNull())

    act(() => {
      intentListener?.({
        id: 'toast-link',
        decision: 'link',
        url: 'https://evil.example/phish'
      })
      intentListener?.({
        id: 'missing-toast',
        decision: 'link',
        url: 'https://example.com/help'
      })
    })

    expect(openExternal).not.toHaveBeenCalled()
  })

  it('ignores a decision for a row that already left the store', async () => {
    render(<ToastContainer />)
    await waitFor(() => expect(intentListener).not.toBeNull())

    act(() => {
      intentListener?.({ id: 'missing', decision: 'close' })
    })

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('republishes the snapshot with the new effective theme without touching the queue', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() =>
      expect(sync).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' }))
    )

    act(() => {
      useAppearance.setState({ themeMode: 'light' })
    })

    await waitFor(() =>
      expect(sync).toHaveBeenLastCalledWith(
        expect.objectContaining({
          theme: 'light',
          toasts: [expect.objectContaining({ id: 'toast-1' })]
        })
      )
    )
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  it('follows an OS theme change while system mode is selected', async () => {
    useAppearance.setState({ themeMode: 'system' })
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() =>
      expect(sync).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' }))
    )

    act(() => {
      systemLight = true
      systemThemeListener?.()
    })

    await waitFor(() =>
      expect(sync).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'light' }))
    )
  })

  it('keeps the readiness deadline fixed across theme, language and toast changes', () => {
    vi.useFakeTimers()
    const resume = vi.spyOn(ToastQueue.prototype, 'resumeAll')
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    resume.mockClear()

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    act(() => {
      useAppearance.setState({ themeMode: 'light' })
      mockI18n.language = 'en'
      useToastStore.setState({ toasts: [ACTION_TOAST, SECOND_TOAST] })
    })
    act(() => {
      vi.advanceTimersByTime(1000)
    })

    // If any of those updates restarted the timeout, the overlay would still be
    // pending here and the queue would not be resumed until 3000ms.
    expect(resume).toHaveBeenCalled()
    expect(screen.getByRole('region', { name: 'notifications' })).not.toHaveClass('toast-underlay')
    vi.useRealTimers()
  })

  it('tries one controlled recovery on a new toast after an overlay crash', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(unavailableListener).not.toBeNull())
    markOverlayReady()
    expect(screen.getByRole('region', { name: 'notifications' })).toHaveClass('toast-underlay')

    act(() => {
      unavailableListener?.()
    })
    expect(screen.getByRole('region', { name: 'notifications' })).not.toHaveClass('toast-underlay')
    sync.mockClear()

    // The failing toast stack itself does not trigger a rebuild.
    act(() => {
      useAppearance.setState({ themeMode: 'light' })
    })
    expect(sync).not.toHaveBeenCalled()

    // A genuinely new toast gets one rebuild attempt.
    act(() => {
      setToasts(ACTION_TOAST, SECOND_TOAST)
    })
    await waitFor(() =>
      expect(sync).toHaveBeenCalledWith(
        expect.objectContaining({
          toasts: expect.arrayContaining([expect.objectContaining({ id: 'toast-2' })])
        })
      )
    )
    markOverlayReady()
    expect(screen.getByRole('region', { name: 'notifications' })).toHaveClass('toast-underlay')

    // A second failure consumes the budget; later toasts stay on the DOM stack.
    act(() => {
      unavailableListener?.()
    })
    sync.mockClear()
    act(() => {
      setToasts(ACTION_TOAST, SECOND_TOAST, THIRD_TOAST)
    })
    expect(sync).not.toHaveBeenCalled()
    expect(screen.getByRole('region', { name: 'notifications' })).not.toHaveClass('toast-underlay')
  })

  it('clears an overlay-owned pause when the native overlay becomes unavailable', async () => {
    const pause = vi.spyOn(ToastQueue.prototype, 'pauseAll')
    const resume = vi.spyOn(ToastQueue.prototype, 'resumeAll')
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(interactionListener).not.toBeNull())
    markOverlayReady()
    pause.mockClear()
    resume.mockClear()

    act(() => {
      interactionListener?.(true)
    })
    expect(pause).toHaveBeenCalled()

    act(() => {
      unavailableListener?.()
    })
    expect(resume).toHaveBeenCalled()
  })

  it('keeps the DOM stack visible in the browser fallback where no native view exists', async () => {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { toastOverlay: { ...overlayApi, available: false }, openExternal }
    })
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)

    expect(await screen.findByText('toast_message')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'notifications' })).not.toHaveClass('toast-underlay')
    expect(sync).not.toHaveBeenCalled()
  })

  it('falls back to the visible DOM stack when the native overlay never loads', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(unavailableListener).not.toBeNull())

    act(() => {
      unavailableListener?.()
    })

    expect(screen.getByRole('region', { name: 'notifications' })).not.toHaveClass('toast-underlay')
  })
})
