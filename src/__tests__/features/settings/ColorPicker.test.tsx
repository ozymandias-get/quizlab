import ColorPicker from '@features/settings/ui/ColorPicker'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

vi.mock('react-colorful', () => ({
  HexColorPicker: ({ color, onChange }: any) => (
    <input
      data-testid="hex-color-picker"
      value={color}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}))

const headlessState = vi.hoisted(() => ({ open: true }))

vi.mock('@headlessui/react', () => {
  return {
    Popover: ({ children }: any) => (
      <div>
        {typeof children === 'function' ? children({ open: headlessState.open }) : children}
      </div>
    ),
    PopoverButton: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    PopoverPanel: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Transition: ({ children }: any) => <div>{children}</div>
  }
})

describe('ColorPicker', () => {
  // The component's only contract is forwarding the react-colorful selection to
  // the caller's onChange; everything else is presentational.
  it('calls onChange when a color is picked', () => {
    const onChange = vi.fn()
    render(<ColorPicker color="#ffffff" onChange={onChange} />)

    const picker = screen.getByTestId('hex-color-picker')
    fireEvent.change(picker, { target: { value: '#000000' } })

    expect(onChange).toHaveBeenCalledWith('#000000')
  })

  // The settings dialog owns Escape at the window level. While the picker is
  // open, both the trigger and the panel must be marked so the first Escape
  // dismisses only the picker; once closed the marker must be gone.
  it('owns Escape only while the picker is open', () => {
    headlessState.open = true
    const open = render(<ColorPicker color="#ffffff" onChange={vi.fn()} />)
    expect(open.container.querySelectorAll('[data-escape-owned]')).toHaveLength(2)
    open.unmount()

    headlessState.open = false
    const closed = render(<ColorPicker color="#ffffff" onChange={vi.fn()} />)
    expect(closed.container.querySelectorAll('[data-escape-owned]')).toHaveLength(0)
    closed.unmount()
    headlessState.open = true
  })
})
