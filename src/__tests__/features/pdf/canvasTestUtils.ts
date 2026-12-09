/**
 * Shared canvas stubs for the PDF capture suites.
 *
 * jsdom ships no 2D backend: `getContext('2d')` reports null and `toBlob`
 * never invokes its callback, so without these stubs every render path bails
 * (or hangs) before doing any work. The stubs record the real drawing calls
 * so the tests assert observable behaviour rather than internals.
 */
import { vi } from 'vitest'

/**
 * Stubs the 2D context (recording `drawImage`/`fillRect`) and `toBlob`, so
 * capture can proceed end to end. Returns the recording spies.
 */
export function stubCanvasBackend() {
  const drawImage = vi.fn()
  const fillRect = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
    fillStyle: '',
    drawImage,
    fillRect,
    canvas: document.createElement('canvas')
  } as unknown as CanvasRenderingContext2D)
  stubToBlob('blob')
  return { drawImage, fillRect }
}

/** Record the (type, quality) pair `toBlob` was called with, and yield a blob. */
export function stubToBlob(result: 'blob' | 'null' = 'blob') {
  const calls: { type: string | undefined; quality: unknown }[] = []
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
    quality?: unknown
  ) {
    calls.push({ type, quality })
    callback(result === 'blob' ? new Blob(['captured'], { type: type ?? 'image/png' }) : null)
  })
  return calls
}

/** Object URLs are not implemented in jsdom; capture allocates one per result. */
export function stubObjectUrls() {
  let counter = 0
  const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:captured-${++counter}`)
  })
  return () => {
    if (original) Object.defineProperty(URL, 'createObjectURL', original)
    else delete (URL as unknown as Record<string, unknown>).createObjectURL
  }
}
