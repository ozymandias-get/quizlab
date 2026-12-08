/**
 * Regression tests for the shared Switch primitive.
 *
 * The wrapper maps the app's `checked` / `onCheckedChange` / `disabled` names
 * onto HeroUI's switch and mirrors `id` + the checked state onto the native
 * input, so a `<label htmlFor>` and assistive technology see the real control.
 */
import { Switch } from '@app/components/ui/switch'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

function nativeInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input')
  if (!input) throw new Error('the switch rendered no native input')
  return input
}

describe('Switch', () => {
  it('mirrors the id and checked state onto the native input', () => {
    render(<Switch id="auto-send" checked onCheckedChange={() => {}} aria-label="Auto send" />)

    const input = nativeInput()
    expect(input.id).toBe('auto-send')
    expect(input.getAttribute('aria-checked')).toBe('true')
  })

  it('reports a toggle through onCheckedChange', () => {
    const onCheckedChange = vi.fn()
    render(<Switch checked={false} onCheckedChange={onCheckedChange} aria-label="Auto send" />)

    fireEvent.click(screen.getByRole('switch'))

    expect(onCheckedChange).toHaveBeenCalledTimes(1)
  })

  it('does not report a toggle while disabled', () => {
    const onCheckedChange = vi.fn()
    render(
      <Switch checked={false} onCheckedChange={onCheckedChange} disabled aria-label="Auto send" />
    )

    fireEvent.click(screen.getByRole('switch'))

    expect(onCheckedChange).not.toHaveBeenCalled()
  })
})
