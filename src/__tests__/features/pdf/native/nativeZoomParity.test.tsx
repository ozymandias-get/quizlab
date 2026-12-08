/**
 * The legacy viewer owned keyboard zoom through
 * `zoomPlugin({ enableShortcuts: true })`, which injected a `ShortcutHandler`
 * binding Ctrl/Cmd + `-` / `=` / `0`. The native viewer deliberately does not:
 * wheel zoom (`usePdfCtrlWheelZoom`) and the toolbar are its only zoom entry
 * points.
 *
 * This test drives the **real** native controller against a faked `pdfjs-dist`
 * (so only the PDF.js boundary is fake) and asserts the observable consequence:
 * the controller's own `scale` does not move on those keys.
 */
import {
  type FakeDocument,
  NativeViewerHarness,
  createFakeDocument,
  createLoadingTask
} from './nativeViewerHarness'
import { FakeAnnotationLayer } from './nativeAnnotationLayerDouble'
import { FakeTextLayer } from './nativeTextLayerDouble'

import { act, render } from '@testing-library/react'
import type { NativePdfController } from '@features/pdf/native/useNativePdfController'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle, waitForFramesWith } from './frameTestUtils'

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  initializeNativePdfWorker: vi.fn()
}))

vi.mock('pdfjs-dist', async () => {
  const { createPdfJsDistMock } = await import('./pdfJsMockFactories')
  return createPdfJsDistMock(mocks)
})

vi.mock('@features/pdf/engine/pdfWorker', async () => {
  const { createPdfWorkerMock } = await import('./pdfJsMockFactories')
  return createPdfWorkerMock(mocks)
})

vi.mock('@shared/lib/electronApi', () => ({
  // `platform` drives `isMacPlatform()`, which decides whether the shortcut reads
  // Ctrl or Cmd. Pin it to a non-Darwin value so these tests exercise Ctrl.
  hasElectronApi: () => true,
  getElectronApi: () => ({ platform: 'win32' })
}))

/** Fit scale for a 400×600 page in an 800×1000 container: min(2, 1.666…) → 1.67. */
const FIT_SCALE = 1.67

let frameCallbacks: FrameRequestCallback[]

beforeEach(() => {
  vi.clearAllMocks()
  FakeTextLayer.reset()
  FakeAnnotationLayer.reset()
  frameCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameCallbacks.push(cb)
    return frameCallbacks.length
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function flushFrames(): void {
  const callbacks = frameCallbacks.splice(0)
  act(() => {
    for (const cb of callbacks) cb(0)
  })
}

const waitForFrames = (check: () => void, timeoutMs = 2000): Promise<void> =>
  waitForFramesWith(check, () => frameCallbacks.length > 0, flushFrames, timeoutMs)

function serveDocument(document: FakeDocument): void {
  mocks.getDocument.mockImplementation(() => {
    const task = createLoadingTask()
    task.resolve(document)
    return task
  })
}

/** Mount the real controller and wait until it is showing the page at fit scale. */
async function mountReady(options: { enabled?: boolean } = {}) {
  let controller: NativePdfController | null = null
  const document = createFakeDocument({ numPages: 12 })
  serveDocument(document)

  const view = render(
    <NativeViewerHarness enabled={options.enabled ?? true} onController={(c) => (controller = c)} />
  )

  if (options.enabled === false) {
    await settle()
    return { view, current: () => controller as unknown as NativePdfController }
  }

  await waitForFrames(() => {
    const c = controller as unknown as NativePdfController
    expect(c.status).toBe('ready')
    expect(c.scale).toBeCloseTo(FIT_SCALE, 2)
  })

  return { view, current: () => controller as unknown as NativePdfController }
}

function keydown(keyValue: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ctrlKey: true,
    ...init,
    key: keyValue
  })
  document.body.dispatchEvent(event)
  return event
}

/** Fire an action and run the frame the coalesced zoom channel commits on. */
async function actAndCommit(action: () => void) {
  await act(async () => {
    action()
    await Promise.resolve()
  })
  await waitForFrames(() => {
    expect(frameCallbacks.length).toBe(0)
  })
}

/* ---------------------------------------------------------- keyboard shortcuts */

describe('native viewer — keyboard zoom removed', () => {
  it('ignores Ctrl + =, - and 0', async () => {
    const { current } = await mountReady()
    const before = current().scale

    await actAndCommit(() => {
      keydown('=')
      keydown('-')
      keydown('0')
    })

    expect(current().scale).toBeCloseTo(before, 5)
  })
})
