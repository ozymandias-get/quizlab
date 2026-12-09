import { useScreenshot } from '@features/screenshot/hooks/useScreenshot'

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

describe('useScreenshot', () => {
  it('handles capture and calls callback', async () => {
    const onSendToAI = vi.fn().mockResolvedValue(true)
    const { result } = renderHook(() => useScreenshot(onSendToAI))

    expect(result.current.isScreenshotMode).toBe(false)

    act(() => {
      result.current.startScreenshot()
    })
    expect(result.current.isScreenshotMode).toBe(true)

    await act(async () => {
      await result.current.handleCapture('data:image/png;base64,...')
    })

    expect(result.current.isScreenshotMode).toBe(false)
    // Capture rect is forwarded so the choice menu can anchor near the crop;
    // with no rect it is normalized to null.
    expect(onSendToAI).toHaveBeenCalledWith('data:image/png;base64,...', null)

    // Closing an opened tool returns to idle without sending anything.
    act(() => {
      result.current.startScreenshot()
    })
    act(() => {
      result.current.closeScreenshot()
    })
    expect(result.current.isScreenshotMode).toBe(false)
    expect(onSendToAI).toHaveBeenCalledTimes(1)
  })
})
