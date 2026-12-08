import { useSettingsSidebarLayout } from '@features/settings/ui/modal/useSettingsSidebarLayout'

import { act, render } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')

beforeAll(() => {
  // JSDOM has no layout. Let the harness publish the measured container width
  // through the same `clientWidth` the hook reads in production.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      const width = this.getAttribute('data-test-width')
      return width ? Number(width) : 0
    }
  })
})

afterAll(() => {
  if (originalClientWidth) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth)
  } else {
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  }
})

let resizeCallback: (() => void) | null = null
let observers: MockResizeObserver[] = []

class MockResizeObserver {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()

  constructor(callback: ResizeObserverCallback) {
    resizeCallback = () => callback([], this as unknown as ResizeObserver)
    observers.push(this)
  }
}

beforeEach(() => {
  resizeCallback = null
  observers = []
  vi.stubGlobal('ResizeObserver', MockResizeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function Harness({ width }: { width: number }) {
  const { containerRef, isCompact } = useSettingsSidebarLayout()
  return (
    <>
      <div ref={containerRef} data-test-width={width} />
      <span data-testid="compact">{String(isCompact)}</span>
    </>
  )
}

function renderLayout(width: number) {
  const view = render(<Harness width={width} />)
  return {
    view,
    isCompact: () => view.getByTestId('compact').textContent === 'true',
    resizeTo: (nextWidth: number) => {
      view.rerender(<Harness width={nextWidth} />)
      act(() => resizeCallback?.())
    }
  }
}

describe('useSettingsSidebarLayout', () => {
  it('keeps the full sidebar while the content target still fits', () => {
    const layout = renderLayout(580)

    expect(layout.isCompact()).toBe(false)
  })

  it('switches to the icon rail below 580px', () => {
    const layout = renderLayout(579)

    expect(layout.isCompact()).toBe(true)
  })

  it('stays compact through the hysteresis margin and returns above it', () => {
    const layout = renderLayout(400)
    expect(layout.isCompact()).toBe(true)

    // Just above the entry threshold must not flip back immediately.
    layout.resizeTo(590)
    expect(layout.isCompact()).toBe(true)

    layout.resizeTo(604)
    expect(layout.isCompact()).toBe(false)
  })

  it('disconnects its observer when the modal closes', () => {
    const layout = renderLayout(800)

    layout.view.unmount()

    expect(observers).toHaveLength(1)
    expect(observers[0]!.disconnect).toHaveBeenCalledTimes(1)
  })

  it('starts a fresh observation when the modal reopens', () => {
    const first = renderLayout(400)
    expect(first.isCompact()).toBe(true)
    first.view.unmount()

    const second = renderLayout(800)
    expect(second.isCompact()).toBe(false)
    expect(observers).toHaveLength(2)
  })
})
