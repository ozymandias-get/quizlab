import ScreenshotTool from '@features/screenshot/ui/ScreenshotTool'

import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockCaptureScreen = vi.fn()
const mockShowError = vi.fn()

vi.mock('@platform/electron/api/useSystemApi', () => ({
  useCaptureScreen: () => ({ mutateAsync: mockCaptureScreen })
}))

vi.mock('@app/providers', () => ({
  useToastActions: () => ({ showError: mockShowError })
}))

vi.mock('@shared/hooks', () => ({
  useNativeViewOcclusion: vi.fn()
}))

vi.mock('@shared/lib/logger', () => ({
  Logger: { error: vi.fn(), warn: vi.fn() }
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key
  })
}))

describe('ScreenshotTool', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ignores in-flight capture completion when Escape cancels the screenshot session', async () => {
    let resolveCapture: ((value: string) => void) | undefined
    mockCaptureScreen.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveCapture = resolve
        })
    )
    const onCapture = vi.fn()
    const onClose = vi.fn()

    render(<ScreenshotTool isActive onCapture={onCapture} onClose={onClose} />)

    const overlay = screen.getByRole('presentation')

    fireEvent.mouseDown(overlay, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.mouseMove(overlay, { clientX: 110, clientY: 110 })
    fireEvent.mouseUp(window, { clientX: 110, clientY: 110 })

    // Flush the two requestAnimationFrame ticks before captureScreenMutation starts.
    await act(async () => {
      vi.runAllTimers()
    })
    expect(mockCaptureScreen).toHaveBeenCalledTimes(1)

    // Press Escape while captureScreenMutation is still pending.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    // Late resolution must not deliver the cancelled capture or close again.
    await act(async () => {
      resolveCapture?.('data:image/png;base64,late')
    })
    expect(onCapture).not.toHaveBeenCalled()
    expect(mockShowError).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
