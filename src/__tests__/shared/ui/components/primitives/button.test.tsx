/**
 * Regression tests for the shared Button primitive.
 *
 * The wrapper used to attach a manual DOM `click` listener and synthesise React
 * events so the app's historical `onClick` handlers kept working. That layer
 * double-fired submit buttons, fired disabled buttons and dropped propagation
 * guarantees. These tests pin the React Aria press contract that replaced it:
 * one activation per gesture for pointer, keyboard and assistive technology.
 */
import { Button, IconButton } from '@shared/ui/components/primitives'

import { fireEvent, render, screen } from '@testing-library/react'
import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'

function pressKey(button: HTMLElement, key: string) {
  fireEvent.keyDown(button, { key })
  fireEvent.keyUp(button, { key })
}

describe('Button', () => {
  it('calls onClick once for a mouse click', () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('calls onClick once for Enter', () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)

    pressKey(screen.getByRole('button', { name: 'Save' }), 'Enter')

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('calls onClick once for Space', () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)

    pressKey(screen.getByRole('button', { name: 'Save' }), ' ')

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('does not call onClick when disabled', () => {
    const onClick = vi.fn()
    render(
      <Button onClick={onClick} disabled>
        Save
      </Button>
    )
    const button = screen.getByRole('button', { name: 'Save' })

    fireEvent.click(button)
    pressKey(button, 'Enter')
    pressKey(button, ' ')

    expect(onClick).not.toHaveBeenCalled()
  })

  it('does not call onClick while pending', () => {
    const onClick = vi.fn()
    render(
      <Button onClick={onClick} isPending>
        Save
      </Button>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(onClick).not.toHaveBeenCalled()
  })

  it('passes the real button element to onClick', () => {
    let currentTarget: EventTarget | null = null
    let target: EventTarget | null = null
    const onClick = vi.fn((event: React.MouseEvent<HTMLButtonElement>) => {
      // React clears `currentTarget` after dispatch, so handlers must read it
      // synchronously; that is the contract the app's callbacks rely on.
      currentTarget = event.currentTarget
      target = event.target
      expect(event.preventDefault).toBeTypeOf('function')
      expect(event.stopPropagation).toBeTypeOf('function')
    })
    render(<Button onClick={onClick}>Save</Button>)
    const button = screen.getByRole('button', { name: 'Save' })

    fireEvent.click(button)

    expect(onClick).toHaveBeenCalledTimes(1)
    expect(currentTarget).toBe(button)
    expect(target).toBe(button)
  })

  it('stops the bubbled click from reaching a clickable parent row', () => {
    const onRowClick = vi.fn()
    const onButtonClick = vi.fn()
    render(
      <div onClick={onRowClick} role="presentation">
        <Button onClick={onButtonClick}>Delete</Button>
      </div>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(onButtonClick).toHaveBeenCalledTimes(1)
    // React Aria owns the press pipeline: a button inside a row must not also
    // activate the row (that would delete *and* open the item).
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('keeps the child and parent rows independent for keyboard activation', () => {
    const onRowSelect = vi.fn()
    const onClose = vi.fn()
    render(
      <div onKeyDown={onRowSelect} role="presentation">
        <IconButton aria-label="Close" onClick={onClose}>
          x
        </IconButton>
      </div>
    )

    pressKey(screen.getByRole('button', { name: 'Close' }), 'Enter')

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onRowSelect).not.toHaveBeenCalled()
  })

  it('submits a form through a submit button', () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit">Send</Button>
      </form>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('resets a form through a reset button', () => {
    render(
      <form>
        <input aria-label="Name" defaultValue="Ada" />
        <Button type="reset">Reset</Button>
      </form>
    )
    const input = screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Grace' } })
    expect(input.value).toBe('Grace')

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))

    expect(input.value).toBe('Ada')
  })

  it('forwards aria-* attributes to the DOM node', () => {
    render(
      <Button aria-pressed={false} aria-busy aria-current="page">
        Toggle
      </Button>
    )
    const button = screen.getByRole('button', { name: 'Toggle' })

    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toHaveAttribute('aria-current', 'page')
  })

  it('removes an aria-* attribute when the prop is dropped', () => {
    const { rerender } = render(<Button aria-current="page">Tab</Button>)
    const button = screen.getByRole('button', { name: 'Tab' })
    expect(button).toHaveAttribute('aria-current', 'page')

    rerender(<Button>Tab</Button>)

    expect(button).not.toHaveAttribute('aria-current')
  })

  it('forwards a ref to the underlying button', () => {
    const ref = React.createRef<HTMLButtonElement>()
    render(<Button ref={ref}>Ref</Button>)

    expect(ref.current).toBe(screen.getByRole('button', { name: 'Ref' }))
  })

  it('calls a caller-supplied onPress as well as onClick', () => {
    const onClick = vi.fn()
    const onPress = vi.fn()
    render(
      <Button onClick={onClick} onPress={onPress}>
        Both
      </Button>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Both' }))

    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})
