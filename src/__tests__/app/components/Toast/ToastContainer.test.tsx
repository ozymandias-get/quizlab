import ToastContainer from '@app/components/Toast/ToastContainer'
import { useToastStore } from '@shared/stores/toastStore'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

const ERROR_TOAST = {
  id: 'e1',
  type: 'error' as const,
  message: 'error_message',
  title: 'toast.error.title',
  duration: 60000,
  createdAt: 1
}

const SUCCESS_TOAST = {
  id: 's1',
  type: 'success' as const,
  message: 'success_message',
  title: 'toast.success.title',
  duration: 60000,
  createdAt: 2
}

function setStoreToasts(...toasts: Array<typeof ERROR_TOAST | typeof SUCCESS_TOAST>) {
  act(() => {
    useToastStore.setState({ toasts })
  })
}

beforeEach(() => {
  useToastStore.setState({ toasts: [] })
})

afterEach(() => {
  useToastStore.setState({ toasts: [] })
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
    setStoreToasts(SUCCESS_TOAST)
    render(<ToastContainer />)

    const card = await screen.findByTestId('toast-item')
    fireEvent.click(within(card).getByRole('button', { name: 'close_notification' }))

    await waitFor(() =>
      expect(useToastStore.getState().toasts.some((toast) => toast.id === 's1')).toBe(false)
    )
  })
})
