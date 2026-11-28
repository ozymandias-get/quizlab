import { Dialog } from '@app/components/ui/dialog'
import { InlineSelector } from '@app/components/ui/inline-selector'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

function renderSelector(open: boolean) {
  return (
    <InlineSelector
      open={open}
      onClose={vi.fn()}
      closeLabel="Close"
      trigger={<button type="button">Trigger</button>}
    >
      <button type="button">Option</button>
    </InlineSelector>
  )
}

function menu() {
  return document.querySelector<HTMLElement>('[data-slot="menu-surface"]')
}

afterEach(() => vi.restoreAllMocks())

describe('InlineSelector placement', () => {
  it('opens below the trigger when there is room below', () => {
    const { rerender } = render(renderSelector(false))
    const anchor = screen.getByRole('button', { name: 'Trigger' }).parentElement!
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      top: 10,
      bottom: 30,
      left: 0,
      right: 80,
      width: 80,
      height: 20
    } as DOMRect)

    rerender(renderSelector(true))

    expect(menu()).toHaveStyle({ top: '38px' })
  })

  it('flips above the trigger near the bottom of the window', () => {
    const { rerender } = render(renderSelector(false))
    const anchor = screen.getByRole('button', { name: 'Trigger' }).parentElement!
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      top: 700,
      bottom: 720,
      left: 0,
      right: 80,
      width: 80,
      height: 20
    } as DOMRect)

    rerender(renderSelector(true))

    // 768px viewport, 300px menu, 8px margin.
    expect(menu()).toHaveStyle({ top: '392px' })
  })

  it('repositions while the window is resized', () => {
    const { rerender } = render(renderSelector(false))
    const anchor = screen.getByRole('button', { name: 'Trigger' }).parentElement!
    let rect = {
      top: 10,
      bottom: 30,
      left: 0,
      right: 80,
      width: 80,
      height: 20
    } as DOMRect
    vi.spyOn(anchor, 'getBoundingClientRect').mockImplementation(() => rect)

    rerender(renderSelector(true))
    expect(menu()).toHaveStyle({ top: '38px' })

    rect = {
      top: 700,
      bottom: 720,
      left: 0,
      right: 80,
      width: 80,
      height: 20
    } as DOMRect
    fireEvent(window, new Event('resize'))

    expect(menu()).toHaveStyle({ top: '392px' })
  })

  it('keeps the menu inside the right edge', () => {
    const { rerender } = render(renderSelector(false))
    const anchor = screen.getByRole('button', { name: 'Trigger' }).parentElement!
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      top: 10,
      bottom: 30,
      left: 900,
      right: 980,
      width: 80,
      height: 20
    } as DOMRect)

    rerender(renderSelector(true))

    // 1024px viewport - 240px fallback width - 8px margin.
    expect(menu()).toHaveStyle({ left: '776px' })
  })

  it('uses the viewport and scrolls when neither side has room', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(100)

    const { rerender } = render(renderSelector(false))
    const anchor = screen.getByRole('button', { name: 'Trigger' }).parentElement!
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 100,
      left: 0,
      right: 80,
      width: 80,
      height: 100
    } as DOMRect)

    rerender(renderSelector(true))

    expect(menu()).toHaveStyle({ top: '8px', maxHeight: '84px' })
    expect(menu()).toHaveClass('overflow-y-auto')
  })

  it('portals outside an overflow-hidden ancestor', () => {
    render(<div style={{ overflow: 'hidden' }}>{renderSelector(true)}</div>)

    expect(menu()?.parentElement).toBe(document.body)
  })

  it('keeps trigger focus when the menu closes', () => {
    const { rerender } = render(renderSelector(false))
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    trigger.focus()

    rerender(renderSelector(true))
    rerender(renderSelector(false))

    expect(trigger).toHaveFocus()
  })
})

function KeyboardHarness({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <InlineSelector
      open={open}
      onClose={() => {
        setOpen(false)
        onClose()
      }}
      closeLabel="Close"
      trigger={
        <button type="button" onClick={() => setOpen(true)}>
          Trigger
        </button>
      }
    >
      <div role="listbox" aria-label="Options">
        <button type="button" role="option" aria-selected={false}>
          One
        </button>
        <button type="button" role="option" aria-selected={false}>
          Two
        </button>
        <button type="button" role="option" aria-selected={false}>
          Three
        </button>
      </div>
    </InlineSelector>
  )
}

function SearchHarness() {
  return (
    <InlineSelector
      open
      onClose={vi.fn()}
      closeLabel="Close"
      trigger={<button type="button">Trigger</button>}
    >
      <input aria-label="Search" />
      <div role="listbox" aria-label="Options">
        <button type="button" role="option" aria-selected={false}>
          One
        </button>
      </div>
    </InlineSelector>
  )
}

describe('InlineSelector keyboard', () => {
  it('gives initial focus to a search field instead of the first option', async () => {
    render(<SearchHarness />)

    const search = screen.getByRole('textbox', { name: 'Search' })
    await waitFor(() => expect(search).toHaveFocus())
    expect(screen.getByRole('option', { name: 'One' })).not.toHaveFocus()
  })

  it('moves focus into the options and follows Arrow/Home/End', async () => {
    render(<KeyboardHarness onClose={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    trigger.focus()
    fireEvent.click(trigger)

    const first = await screen.findByRole('option', { name: 'One' })
    await waitFor(() => expect(first).toHaveFocus())

    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: 'Two' })).toHaveFocus()

    fireEvent.keyDown(screen.getByRole('option', { name: 'Two' }), { key: 'End' })
    expect(screen.getByRole('option', { name: 'Three' })).toHaveFocus()

    fireEvent.keyDown(screen.getByRole('option', { name: 'Three' }), { key: 'Home' })
    expect(screen.getByRole('option', { name: 'One' })).toHaveFocus()
  })

  it('closes on Escape and returns focus to the trigger', async () => {
    const onClose = vi.fn()
    render(<KeyboardHarness onClose={onClose} />)
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    trigger.focus()
    fireEvent.click(trigger)

    const first = await screen.findByRole('option', { name: 'One' })
    await waitFor(() => expect(first).toHaveFocus())

    fireEvent.keyDown(first, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.queryByRole('option', { name: 'One' })).not.toBeInTheDocument()
    )
    expect(trigger).toHaveFocus()
  })

  it('closes only the selector first and leaves the surrounding dialog open', async () => {
    const onDialogClose = vi.fn()
    const onSelectorClose = vi.fn()
    render(
      <Dialog isOpen onClose={onDialogClose} size="sm">
        <KeyboardHarness onClose={onSelectorClose} />
      </Dialog>
    )

    const trigger = screen.getByRole('button', { name: 'Trigger' })
    // Let the dialog's deferred initial-focus frame land before opening the
    // popup. Otherwise that frame later steals focus from the option, and the
    // popup now (correctly) closes when focus leaves it.
    await waitFor(() => expect(trigger).toHaveFocus())
    fireEvent.click(trigger)

    const first = await screen.findByRole('option', { name: 'One' })
    first.focus()
    expect(first).toHaveFocus()

    fireEvent.keyDown(first, { key: 'Escape' })

    await waitFor(() =>
      expect(screen.queryByRole('option', { name: 'One' })).not.toBeInTheDocument()
    )
    expect(onSelectorClose).toHaveBeenCalledTimes(1)
    expect(onDialogClose).not.toHaveBeenCalled()

    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(onDialogClose).toHaveBeenCalledTimes(1)
  })

  // Tabbing past the popup leaves the surface (and its full-screen backdrop)
  // mounted with focus elsewhere; the next click would only dismiss it.
  it('closes when focus moves outside the popup', async () => {
    const onClose = vi.fn()
    render(<KeyboardHarness onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Trigger' }))

    const first = await screen.findByRole('option', { name: 'One' })
    await waitFor(() => expect(first).toHaveFocus())

    const outside = document.createElement('button')
    outside.type = 'button'
    document.body.appendChild(outside)

    fireEvent.focusOut(first, { relatedTarget: outside })

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.queryByRole('option', { name: 'One' })).not.toBeInTheDocument()
    )
    outside.remove()
  })

  it('stays open while focus moves between its own controls', async () => {
    const onClose = vi.fn()
    render(<KeyboardHarness onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Trigger' }))

    const first = await screen.findByRole('option', { name: 'One' })
    const second = screen.getByRole('option', { name: 'Two' })
    await waitFor(() => expect(first).toHaveFocus())

    fireEvent.focusOut(first, { relatedTarget: second })

    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('option', { name: 'Two' })).toBeInTheDocument()
  })
})
