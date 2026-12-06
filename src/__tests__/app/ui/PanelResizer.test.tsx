import PanelResizer from '@app/ui/PanelResizer'

import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

describe('PanelResizer', () => {
  it('renders one focusable vertical separator with the current split', () => {
    const { container } = render(<PanelResizer panelWidthPercent={62} />)
    const separator = container.querySelector('[role="separator"]')!

    expect(separator).toBeInTheDocument()
    expect(separator).toHaveAttribute('aria-orientation', 'vertical')
    expect(separator).toHaveAttribute('aria-valuenow', '62')
    expect(separator).toHaveAttribute('aria-valuemin', '0')
    expect(separator).toHaveAttribute('aria-valuemax', '100')
    expect(separator).toHaveAttribute('aria-label', 'Resize Panels')
    expect(separator).toHaveAttribute('tabindex', '0')
  })

  it('wires pointer drag handlers to the same element', () => {
    const onPointerDown = vi.fn()
    const onPointerMove = vi.fn()
    const onPointerUp = vi.fn()
    const onLostPointerCapture = vi.fn()
    const { container } = render(
      <PanelResizer
        panelWidthPercent={50}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onLostPointerCapture={onLostPointerCapture}
      />
    )
    const separator = container.querySelector('[role="separator"]')!

    fireEvent.pointerDown(separator)
    fireEvent.pointerMove(separator)
    fireEvent.pointerUp(separator)
    fireEvent.lostPointerCapture(separator)

    expect(onPointerDown).toHaveBeenCalledTimes(1)
    expect(onPointerMove).toHaveBeenCalledTimes(1)
    expect(onPointerUp).toHaveBeenCalledTimes(1)
    expect(onLostPointerCapture).toHaveBeenCalledTimes(1)
  })

  it('resets to the default split on double click', () => {
    const onDoubleClick = vi.fn()
    const { container } = render(
      <PanelResizer panelWidthPercent={50} onDoubleClick={onDoubleClick} />
    )

    fireEvent.doubleClick(container.querySelector('[role="separator"]')!)

    expect(onDoubleClick).toHaveBeenCalledTimes(1)
  })

  it('nudges the panel with arrow keys and resets with Home', () => {
    const onKeyboardResize = vi.fn()
    const onDoubleClick = vi.fn()
    const { container } = render(
      <PanelResizer
        panelWidthPercent={50}
        onKeyboardResize={onKeyboardResize}
        onDoubleClick={onDoubleClick}
      />
    )
    const separator = container.querySelector('[role="separator"]')!

    fireEvent.keyDown(separator, { key: 'ArrowRight' })
    fireEvent.keyDown(separator, { key: 'ArrowLeft' })
    fireEvent.keyDown(separator, { key: 'Home' })

    expect(onKeyboardResize).toHaveBeenNthCalledWith(1, 32)
    expect(onKeyboardResize).toHaveBeenNthCalledWith(2, -32)
    expect(onDoubleClick).toHaveBeenCalledTimes(1)
  })

  it('flips the arrow direction when the layout is swapped', () => {
    const onKeyboardResize = vi.fn()
    const { container } = render(
      <PanelResizer panelWidthPercent={50} isResizeReversed onKeyboardResize={onKeyboardResize} />
    )
    const separator = container.querySelector('[role="separator"]')!

    fireEvent.keyDown(separator, { key: 'ArrowLeft' })
    fireEvent.keyDown(separator, { key: 'ArrowRight' })

    expect(onKeyboardResize).toHaveBeenNthCalledWith(1, 32)
    expect(onKeyboardResize).toHaveBeenNthCalledWith(2, -32)
  })

  it('ignores unrelated keys', () => {
    const onKeyboardResize = vi.fn()
    const onDoubleClick = vi.fn()
    const { container } = render(
      <PanelResizer
        panelWidthPercent={50}
        onKeyboardResize={onKeyboardResize}
        onDoubleClick={onDoubleClick}
      />
    )

    fireEvent.keyDown(container.querySelector('[role="separator"]')!, { key: 'Enter' })

    expect(onKeyboardResize).not.toHaveBeenCalled()
    expect(onDoubleClick).not.toHaveBeenCalled()
  })
})
