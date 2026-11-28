import ToastItem from '@app/components/Toast/ToastItem'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => {
  const t = (key: string, params?: any) => key + (params ? JSON.stringify(params) : '')
  return {
    useTranslation: () => ({ t, i18n: { language: 'en' } })
  }
})

describe('ToastItem', () => {
  const mockOnRemove = vi.fn()
  const mockToast = {
    id: '123',
    type: 'success' as const,
    title: 'Success Title',
    message: 'Success Message',
    duration: 1000,
    createdAt: Date.now()
  }

  const messageOf = () => screen.getByTestId('toast-message')

  it('calls onRemove when the close button is clicked', () => {
    render(<ToastItem toast={mockToast} onRemove={mockOnRemove} />)

    fireEvent.click(screen.getByRole('button', { name: 'close_notification' }))

    expect(mockOnRemove).toHaveBeenCalledWith('123')
  })

  it('reports a dismissal when the close button is clicked', () => {
    const onDismiss = vi.fn()
    render(<ToastItem toast={{ ...mockToast, onDismiss }} onRemove={mockOnRemove} />)

    fireEvent.click(screen.getByRole('button', { name: 'close_notification' }))

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('reports a dismissal when the action is used, after running it', () => {
    const order: string[] = []
    const onAction = vi.fn(() => order.push('action'))
    const onDismiss = vi.fn(() => order.push('dismiss'))
    render(
      <ToastItem
        toast={{ ...mockToast, actionLabel: 'download', onAction, onDismiss }}
        onRemove={mockOnRemove}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'download' }))

    expect(order).toEqual(['action', 'dismiss'])
    expect(mockOnRemove).toHaveBeenCalledWith('123')
  })

  it('keeps errors assertive and quieter statuses polite', () => {
    const { rerender } = render(
      <ToastItem toast={{ ...mockToast, type: 'error' }} onRemove={mockOnRemove} />
    )
    expect(screen.getByTestId('toast-content')).toHaveAttribute('role', 'alert')

    rerender(<ToastItem toast={{ ...mockToast, type: 'info' }} onRemove={mockOnRemove} />)
    expect(screen.getByTestId('toast-content')).toHaveAttribute('role', 'status')
  })

  describe('message rendering', () => {
    it('keeps the sentence punctuation that follows a URL', () => {
      render(
        <ToastItem
          toast={{ ...mockToast, message: 'Open https://example.com/a. Then retry.' }}
          onRemove={mockOnRemove}
        />
      )

      expect(screen.getByRole('link')).toHaveTextContent('https://example.com/a')
      expect(messageOf().textContent).toBe('Open https://example.com/a. Then retry.')
    })

    it('keeps a closing bracket that belongs to the URL', () => {
      render(
        <ToastItem
          toast={{ ...mockToast, message: 'See https://en.wikipedia.org/wiki/Foo_(bar).' }}
          onRemove={mockOnRemove}
        />
      )

      expect(screen.getByRole('link')).toHaveTextContent('https://en.wikipedia.org/wiki/Foo_(bar)')
      expect(messageOf().textContent).toBe('See https://en.wikipedia.org/wiki/Foo_(bar).')
    })

    it('keeps file-path punctuation outside the selectable path', () => {
      render(
        <ToastItem
          toast={{ ...mockToast, message: String.raw`Failed at C:\Users\me\notes.txt.` }}
          onRemove={mockOnRemove}
        />
      )

      expect(screen.getByText(String.raw`C:\Users\me\notes.txt`)).toBeInTheDocument()
      expect(messageOf().textContent).toBe(String.raw`Failed at C:\Users\me\notes.txt.`)
    })
  })
})
