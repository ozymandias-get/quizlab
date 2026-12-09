import ToastItem from '@app/components/Toast/ToastItem'

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => {
  const t = (key: string, params?: any) => key + (params ? JSON.stringify(params) : '')
  return {
    useTranslation: () => ({ t, i18n: { language: 'en' } })
  }
})

describe('ToastItem', () => {
  const mockOnRemove = vi.fn()

  beforeEach(() => {
    mockOnRemove.mockClear()
  })
  const mockToast = {
    id: '123',
    type: 'success' as const,
    title: 'Success Title',
    message: 'Success Message',
    duration: 1000,
    createdAt: Date.now()
  }

  const messageOf = () => screen.getByTestId('toast-message')

  it('removes and reports a dismissal when the close button is clicked', () => {
    const onDismiss = vi.fn()
    render(<ToastItem toast={{ ...mockToast, onDismiss }} onRemove={mockOnRemove} />)

    fireEvent.click(screen.getByRole('button', { name: 'close_notification' }))

    expect(mockOnRemove).toHaveBeenCalledWith('123')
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
    // Sentence punctuation stays outside the highlighted URL/path, and the
    // full message text is preserved verbatim around it.
    it.each([
      ['Open https://example.com/a. Then retry.', 'https://example.com/a', true],
      [
        'See https://en.wikipedia.org/wiki/Foo_(bar).',
        'https://en.wikipedia.org/wiki/Foo_(bar)',
        true
      ],
      [String.raw`Failed at C:\Users\me\notes.txt.`, String.raw`C:\Users\me\notes.txt`, false]
    ])(
      'highlights %s without swallowing the trailing punctuation',
      (message, highlighted, asLink) => {
        render(<ToastItem toast={{ ...mockToast, message }} onRemove={mockOnRemove} />)

        if (asLink) {
          expect(screen.getByRole('link')).toHaveTextContent(highlighted)
        } else {
          expect(screen.getByText(highlighted)).toBeInTheDocument()
        }
        expect(messageOf().textContent).toBe(message)
      }
    )
  })
})
