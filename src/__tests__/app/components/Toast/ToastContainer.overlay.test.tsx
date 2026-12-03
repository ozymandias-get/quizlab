import ToastContainer from '@app/components/Toast/ToastContainer'
import { type Toast, useToastStore } from '@shared/stores/toastStore'

import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'tr', changeLanguage: vi.fn() }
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
let unavailableListener: (() => void) | null = null

const overlayApi = {
  sync,
  resize,
  interaction,
  intent,
  requestState,
  onState: () => () => {},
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

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  sync.mockClear()
  intent.mockClear()
  requestState.mockClear()
  intentListener = null
  interactionListener = null
  unavailableListener = null
  ;(ACTION_TOAST.onAction as ReturnType<typeof vi.fn>).mockClear()
  ;(ACTION_TOAST.onDismiss as ReturnType<typeof vi.fn>).mockClear()
  openExternal.mockClear()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { toastOverlay: overlayApi, openExternal }
  })
})

afterEach(() => {
  useToastStore.setState({ toasts: [] })
  Reflect.deleteProperty(window, 'electronAPI')
  vi.restoreAllMocks()
})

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

    expect(screen.getByRole('region', { name: 'notifications' })).toHaveClass('toast-underlay')
  })

  it('runs the store action callbacks exactly once when the overlay reports a decision', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)

    await waitFor(() => expect(intentListener).not.toBeNull())
    act(() => {
      intentListener?.({ id: 'toast-1', decision: 'action' })
    })

    expect(ACTION_TOAST.onAction).toHaveBeenCalledTimes(1)
    expect(ACTION_TOAST.onDismiss).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0))
  })

  it('opens an overlay link through the trusted main-renderer handler without dismissing', async () => {
    setToasts(ACTION_TOAST)
    render(<ToastContainer />)
    await waitFor(() => expect(intentListener).not.toBeNull())

    act(() => {
      intentListener?.({
        id: 'toast-1',
        decision: 'link',
        url: 'https://example.com/help'
      })
    })

    expect(openExternal).toHaveBeenCalledWith('https://example.com/help')
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  it('ignores a decision for a row that already left the store', async () => {
    render(<ToastContainer />)
    await waitFor(() => expect(intentListener).not.toBeNull())

    act(() => {
      intentListener?.({ id: 'missing', decision: 'close' })
    })

    expect(useToastStore.getState().toasts).toHaveLength(0)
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
