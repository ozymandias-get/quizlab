import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDismissLayer } from '@features/pdf/ui/hooks/useDismissLayer'

let container: HTMLDivElement
let outside: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  container.innerHTML = '<span>inside</span>'
  outside = document.createElement('div')
  document.body.append(container, outside)
})

afterEach(() => {
  container.remove()
  outside.remove()
})

function insideTarget(): HTMLElement {
  return container.querySelector('span') as HTMLElement
}

describe('useDismissLayer', () => {
  it('dismisses on an outside mousedown, not on an inside one', () => {
    const onDismiss = vi.fn()
    renderHook(() => useDismissLayer({ isOpen: true, getContainer: () => container, onDismiss }))

    act(() => {
      insideTarget().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('binds nothing while closed', () => {
    const onDismiss = vi.fn()
    renderHook(() => useDismissLayer({ isOpen: false, getContainer: () => container, onDismiss }))

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('honours the pointerdown event type instead of mousedown', () => {
    const onDismiss = vi.fn()
    renderHook(() =>
      useDismissLayer({
        isOpen: true,
        getContainer: () => container,
        onDismiss,
        eventType: 'pointerdown'
      })
    )

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()

    act(() => {
      outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('dismisses in the capture phase before a target handler can stop propagation', () => {
    const onDismiss = vi.fn()
    renderHook(() =>
      useDismissLayer({
        isOpen: true,
        getContainer: () => container,
        onDismiss,
        eventType: 'pointerdown',
        capture: true,
        dismissWhenContainerMissing: true
      })
    )

    // A bubble-phase document listener would never see this press: the target
    // handler stops propagation. Capture on document runs first.
    outside.addEventListener('pointerdown', (event) => event.stopPropagation())
    act(() => {
      outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('does not dismiss in the bubble phase when propagation is stopped at the target', () => {
    const onDismiss = vi.fn()
    renderHook(() =>
      useDismissLayer({
        isOpen: true,
        getContainer: () => container,
        onDismiss,
        eventType: 'pointerdown'
      })
    )

    outside.addEventListener('pointerdown', (event) => event.stopPropagation())
    act(() => {
      outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('captures Escape on window with preventDefault when onEscape is set', () => {
    const onDismiss = vi.fn()
    const onEscape = vi.fn()
    renderHook(() =>
      useDismissLayer({ isOpen: true, getContainer: () => container, onDismiss, onEscape })
    )

    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      window.dispatchEvent(event)
    })

    expect(event.defaultPrevented).toBe(true)
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('ignores non-Escape keys', () => {
    const onEscape = vi.fn()
    renderHook(() =>
      useDismissLayer({
        isOpen: true,
        getContainer: () => container,
        onDismiss: vi.fn(),
        onEscape
      })
    )

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('does not dismiss when the container cannot be resolved by default', () => {
    const onDismiss = vi.fn()
    renderHook(() => useDismissLayer({ isOpen: true, getContainer: () => null, onDismiss }))

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('dismisses when the container is missing and dismissWhenContainerMissing is set', () => {
    const onDismiss = vi.fn()
    renderHook(() =>
      useDismissLayer({
        isOpen: true,
        getContainer: () => null,
        onDismiss,
        dismissWhenContainerMissing: true
      })
    )

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('resolves the container at event time, not at bind time', () => {
    const onDismiss = vi.fn()
    const other = document.createElement('div')
    document.body.append(other)
    let current: HTMLElement | null = container
    renderHook(() => useDismissLayer({ isOpen: true, getContainer: () => current, onDismiss }))

    current = other
    act(() => {
      // Inside the *new* container: must not dismiss.
      other.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    other.remove()
  })

  it('dismisses on scroll and resize only when flagged', () => {
    const onDismiss = vi.fn()
    const { rerender } = renderHook(
      ({ flagged }: { flagged: boolean }) =>
        useDismissLayer({
          isOpen: true,
          getContainer: () => container,
          onDismiss,
          dismissOnScroll: flagged,
          dismissOnResize: flagged
        }),
      { initialProps: { flagged: false } }
    )

    act(() => {
      window.dispatchEvent(new Event('scroll', { bubbles: true }))
      window.dispatchEvent(new Event('resize'))
    })
    expect(onDismiss).not.toHaveBeenCalled()

    rerender({ flagged: true })
    act(() => {
      window.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    expect(onDismiss).toHaveBeenCalledTimes(1)

    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it('unbinds on unmount', () => {
    const onDismiss = vi.fn()
    const { unmount } = renderHook(() =>
      useDismissLayer({ isOpen: true, getContainer: () => container, onDismiss })
    )

    unmount()
    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onDismiss).not.toHaveBeenCalled()
  })
})
