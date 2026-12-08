import { reactI18nextMockFactory } from '../../../reactI18nextMock'

import ToastContainer from '@app/components/Toast/ToastContainer'
import { type Toast, useToastStore } from '@shared/stores/toastStore'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => reactI18nextMockFactory())

const ERROR_TOAST: Toast = {
  id: 'e1',
  type: 'error',
  message: 'error_message',
  title: 'toast.error.title',
  duration: 60000,
  createdAt: 1
}

const SUCCESS_TOAST: Toast = {
  id: 's1',
  type: 'success',
  message: 'success_message',
  title: 'toast.success.title',
  duration: 60000,
  createdAt: 2
}

const WARNING_TOAST: Toast = {
  id: 'w1',
  type: 'warning',
  message: 'warning_message',
  title: 'toast.warning.title',
  duration: 60000,
  createdAt: 3
}

function setStoreToasts(...toasts: Toast[]) {
  act(() => {
    useToastStore.setState({ toasts })
  })
}

function mockReducedMotion(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' && matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }))
}

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
  mockReducedMotion(false)
})

afterEach(() => {
  useToastStore.setState({ toasts: [] })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('ToastContainer', () => {
  it('renders errors and other toasts through the shared HeroUI stack', async () => {
    setStoreToasts(ERROR_TOAST, SUCCESS_TOAST)
    render(<ToastContainer />)

    expect(await screen.findByText('error_message')).toBeInTheDocument()
    expect(screen.getByText('success_message')).toBeInTheDocument()

    const stack = screen.getByRole('region', { name: 'notifications' })
    expect(stack).toBeInTheDocument()
    expect(screen.getAllByTestId('toast-item')).toHaveLength(2)
  })

  it('keeps the error variant assertive and the success variant polite', async () => {
    setStoreToasts(ERROR_TOAST, SUCCESS_TOAST)
    render(<ToastContainer />)

    const errorToast = await screen.findByText('error_message')
    expect(errorToast.closest('[role="alert"]')).not.toBeNull()

    const successToast = screen.getByText('success_message')
    expect(successToast.closest('[role="status"]')).not.toBeNull()
  })

  it('maps the domain type onto the HeroUI toast variant', async () => {
    setStoreToasts(ERROR_TOAST, SUCCESS_TOAST)
    render(<ToastContainer />)

    const success = await screen.findByText('success_message')
    expect(success.closest('[data-testid="toast-item"]')).toHaveClass('toast--success')

    const error = screen.getByText('error_message')
    expect(error.closest('[data-testid="toast-item"]')).toHaveClass('toast--danger')
  })

  it('does not duplicate a store row into the queue on rerender', async () => {
    setStoreToasts(SUCCESS_TOAST)
    const { rerender } = render(<ToastContainer />)
    expect(await screen.findByText('success_message')).toBeInTheDocument()

    act(() => rerender(<ToastContainer />))

    expect(screen.getAllByText('success_message')).toHaveLength(1)
  })

  it('lets the HeroUI queue expire a row and remove it from the store', async () => {
    setStoreToasts({ ...SUCCESS_TOAST, duration: 40 })
    render(<ToastContainer />)

    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0), {
      timeout: 2000
    })
  })

  it('closes the HeroUI queue entry and removes the store row from the close button', async () => {
    const onDismiss = vi.fn()
    setStoreToasts({ ...SUCCESS_TOAST, onDismiss })
    render(<ToastContainer />)

    const card = await screen.findByTestId('toast-item')
    const closeButton = within(card).getByRole('button', { name: 'close_notification' })

    // Hover and focus reveal live in HeroUI's `.toast:hover .toast__close-button`
    // rules, so the button has to stay a HeroUI close button inside the card;
    // outside it, the CSS contract is gone and the X is permanently invisible.
    expect(closeButton).toHaveClass('toast__close-button')
    expect(card.contains(closeButton)).toBe(true)

    fireEvent.click(closeButton)

    expect(onDismiss).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(useToastStore.getState().toasts.some((toast) => toast.id === 's1')).toBe(false)
    )
  })

  it('does not call onDismiss when a toast expires by timeout', async () => {
    const onDismiss = vi.fn()
    setStoreToasts({ ...SUCCESS_TOAST, duration: 40, onDismiss })
    render(<ToastContainer />)

    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0), {
      timeout: 2000
    })
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('keeps duration=0 toasts open until explicitly dismissed', async () => {
    vi.useFakeTimers()
    const onDismiss = vi.fn()
    setStoreToasts({ ...SUCCESS_TOAST, duration: 0, onDismiss })
    render(<ToastContainer />)

    expect(screen.getByText('success_message')).toBeInTheDocument()

    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })

    expect(useToastStore.getState().toasts).toHaveLength(1)
    expect(screen.getByText('success_message')).toBeInTheDocument()
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('pauses timeout on pointer hover and resumes with remaining time on leave', async () => {
    vi.useFakeTimers()
    setStoreToasts({ ...SUCCESS_TOAST, duration: 1000 })
    render(<ToastContainer />)

    const region = screen.getByRole('region', { name: 'notifications' })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    // Hover pauses the countdown.
    fireEvent.pointerEnter(region, { pointerType: 'mouse' })
    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(useToastStore.getState().toasts).toHaveLength(1)

    // Leaving resumes with ~600ms remaining (plus 200ms exit animation).
    fireEvent.pointerLeave(region, { pointerType: 'mouse' })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(useToastStore.getState().toasts).toHaveLength(1)

    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('pauses timeout on keyboard focus within the toast region', async () => {
    vi.useFakeTimers()
    setStoreToasts({ ...SUCCESS_TOAST, duration: 1000 })
    render(<ToastContainer />)

    const region = screen.getByRole('region', { name: 'notifications' })
    const closeBtn = within(region).getByRole('button', { name: 'close_notification' })

    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    fireEvent.focusIn(closeBtn)
    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(useToastStore.getState().toasts).toHaveLength(1)

    fireEvent.focusOut(closeBtn, { relatedTarget: document.body })
    await act(async () => {
      vi.advanceTimersByTime(700)
    })
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('mirrors store removeToast and clearAll into the HeroUI queue', async () => {
    mockReducedMotion(true)
    setStoreToasts(ERROR_TOAST, SUCCESS_TOAST)
    render(<ToastContainer />)

    expect(await screen.findAllByTestId('toast-item')).toHaveLength(2)

    act(() => {
      useToastStore.getState().removeToast('s1')
    })
    await waitFor(() => expect(screen.getAllByTestId('toast-item')).toHaveLength(1))

    act(() => {
      useToastStore.getState().clearAll()
    })
    await waitFor(() => expect(screen.queryAllByTestId('toast-item')).toHaveLength(0))
  })

  it('enforces max 3 visible toasts and protects action toasts from eviction', async () => {
    mockReducedMotion(true)
    const evictedDismiss = vi.fn()
    const actionCallback = vi.fn()
    act(() => {
      const store = useToastStore.getState()
      store.addToast({
        message: 'undo_toast',
        type: 'info',
        actionLabel: 'undo',
        onAction: actionCallback,
        duration: 60000
      })
      store.addToast({
        message: 'second_toast',
        type: 'info',
        duration: 60000,
        onDismiss: evictedDismiss
      })
      store.addToast({ message: 'third_toast', type: 'info', duration: 60000 })
      store.addToast({ message: 'fourth_toast', type: 'info', duration: 60000 })
    })

    render(<ToastContainer />)

    expect(await screen.findByText('undo_toast')).toBeInTheDocument()
    expect(screen.queryByText('second_toast')).not.toBeInTheDocument()
    expect(screen.getByText('third_toast')).toBeInTheDocument()
    expect(screen.getByText('fourth_toast')).toBeInTheDocument()
    expect(screen.getAllByTestId('toast-item')).toHaveLength(3)
    expect(evictedDismiss).not.toHaveBeenCalled()

    // Pressing the protected action button invokes onAction and onDismiss once.
    const onDismiss = vi.fn()
    act(() => {
      useToastStore.setState((prev) => ({
        toasts: prev.toasts.map((t) => (t.message === 'undo_toast' ? { ...t, onDismiss } : t))
      }))
    })
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    expect(actionCallback).toHaveBeenCalledTimes(1)
  })

  it('runs onAction and onDismiss once on Undo without double-firing', async () => {
    const onAction = vi.fn()
    const onDismiss = vi.fn()
    setStoreToasts({
      id: 'u1',
      type: 'info',
      message: 'item_deleted',
      duration: 60000,
      actionLabel: 'undo',
      onAction,
      onDismiss,
      createdAt: 1
    })

    render(<ToastContainer />)

    const undoBtn = await screen.findByRole('button', { name: 'undo' })
    fireEvent.click(undoBtn)

    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0))
  })

  it('handles rapid consecutive toasts and close clicks without orphaned entries', async () => {
    mockReducedMotion(true)
    act(() => {
      const store = useToastStore.getState()
      store.showInfo('msg-1', undefined, undefined, 60000)
      store.showInfo('msg-2', undefined, undefined, 60000)
      store.showInfo('msg-3', undefined, undefined, 60000)
    })

    render(<ToastContainer />)
    expect(await screen.findAllByTestId('toast-item')).toHaveLength(3)

    const closeButtons = screen.getAllByRole('button', { name: 'close_notification' })
    for (const btn of closeButtons) {
      fireEvent.click(btn)
    }

    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0))
    expect(screen.queryAllByTestId('toast-item')).toHaveLength(0)
  })

  it('remains functional under React StrictMode and after unmount/remount', async () => {
    setStoreToasts({ ...SUCCESS_TOAST, duration: 50 })
    const { unmount } = render(
      <StrictMode>
        <ToastContainer />
      </StrictMode>
    )

    expect(await screen.findByText('success_message')).toBeInTheDocument()

    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0), {
      timeout: 2000
    })

    unmount()

    // Remount after teardown and verify new toasts still work.
    setStoreToasts({ ...ERROR_TOAST, duration: 50 })
    render(<ToastContainer />)
    expect(await screen.findByText('error_message')).toBeInTheDocument()
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(0), {
      timeout: 2000
    })
  })

  it('keeps diagnostic toasts unclamped and clamps only the success preview', async () => {
    setStoreToasts(ERROR_TOAST, SUCCESS_TOAST, WARNING_TOAST)
    render(<ToastContainer />)

    const errorMsg = await screen.findByText('error_message')
    expect(errorMsg.closest('[data-testid="toast-message"]')).not.toHaveClass('line-clamp-2')

    // A warning can carry a diagnostic path or link; clamping it hides content
    // the user cannot reach anywhere else.
    const warningMsg = screen.getByText('warning_message')
    expect(warningMsg.closest('[data-testid="toast-message"]')).not.toHaveClass('line-clamp-2')

    const successMsg = screen.getByText('success_message')
    expect(successMsg.closest('[data-testid="toast-message"]')).toHaveClass('line-clamp-2')
  })
})
