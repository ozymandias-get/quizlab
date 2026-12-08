import { reactI18nextMockFactory } from '../../reactI18nextMock'

import ScreenshotTool from '@features/screenshot/ui/ScreenshotTool'

import { fireEvent, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/lib/logger', () => ({
  Logger: {
    error: vi.fn(),
    warn: vi.fn()
  }
}))

const mockCaptureScreenMutate = vi.fn()
vi.mock('@platform/electron/api/useSystemApi', () => ({
  useCaptureScreen: () => ({
    mutateAsync: mockCaptureScreenMutate
  })
}))

vi.mock('react-i18next', () => reactI18nextMockFactory())
describe('ScreenshotTool', () => {
  const onCapture = vi.fn()
  const onClose = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockCaptureScreenMutate.mockResolvedValue('data:image/png;base64,result')
  })

  it('renders nothing when not active', () => {
    const { container } = render(
      <ScreenshotTool isActive={false} onCapture={onCapture} onClose={onClose} />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('handles selection drag and capture', async () => {
    const { container } = render(
      <ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />
    )

    const overlay = container.firstChild as Element

    fireEvent.mouseDown(overlay, { clientX: 10, clientY: 10, button: 0 })

    fireEvent.mouseMove(overlay, { clientX: 110, clientY: 110 })

    fireEvent.mouseUp(overlay, { clientX: 110, clientY: 110 })

    await waitFor(() => {
      expect(mockCaptureScreenMutate).toHaveBeenCalledWith({
        x: 10,
        y: 10,
        width: 100,
        height: 100
      })
    })

    expect(onCapture).toHaveBeenCalledWith('data:image/png;base64,result', {
      left: 10,
      top: 10,
      width: 100,
      height: 100
    })

    expect(onClose).toHaveBeenCalled()
  })

  it('cancels on Escape key', () => {
    render(<ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  // Regression: the drag used to end only on the overlay's own `mouseup`. A
  // release outside the window never reached it, so the rectangle stayed on
  // screen and the tool looked frozen.
  it('completes the drag when the button is released outside the overlay', async () => {
    const { container } = render(
      <ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />
    )
    const overlay = container.firstChild as Element

    fireEvent.mouseDown(overlay, { clientX: 10, clientY: 10, button: 0 })
    fireEvent.mouseMove(overlay, { clientX: 110, clientY: 110 })
    fireEvent.mouseUp(window, { clientX: 110, clientY: 110 })

    await waitFor(() => {
      expect(mockCaptureScreenMutate).toHaveBeenCalledWith({
        x: 10,
        y: 10,
        width: 100,
        height: 100
      })
    })
  })

  // Escape closes the tool mid-drag; the half-drawn rectangle must not be
  // painted again the next time the tool opens.
  it('discards an in-progress selection on Escape', () => {
    const { container, rerender } = render(
      <ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />
    )
    const overlay = container.firstChild as Element

    fireEvent.mouseDown(overlay, { clientX: 10, clientY: 10, button: 0 })
    fireEvent.mouseMove(overlay, { clientX: 110, clientY: 110 })
    expect(container.querySelector('.screenshot-selection')).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()

    rerender(<ScreenshotTool isActive={false} onCapture={onCapture} onClose={onClose} />)
    rerender(<ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />)

    expect(container.querySelector('.screenshot-selection')).toBeNull()
  })

  it('ignores small selection', () => {
    const { container } = render(
      <ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />
    )
    const overlay = container.firstChild as Element

    fireEvent.mouseDown(overlay, { clientX: 10, clientY: 10, button: 0 })
    fireEvent.mouseMove(overlay, { clientX: 15, clientY: 15 })
    fireEvent.mouseUp(overlay)

    expect(mockCaptureScreenMutate).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})
