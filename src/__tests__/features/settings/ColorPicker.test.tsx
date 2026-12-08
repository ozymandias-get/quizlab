import { reactI18nextMockFactory } from '../../reactI18nextMock'

import ColorPicker from '@features/settings/ui/ColorPicker'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => reactI18nextMockFactory())

describe('ColorPicker', () => {
  // The persisted contract is still a lowercase `#rrggbb` string. HeroUI owns
  // the color object, so the adapter at the edge has to keep that format.
  it('forwards a palette color selection as a hex string', () => {
    const onChange = vi.fn()
    render(<ColorPicker color="#ffffff" onChange={onChange} />)

    fireEvent.click(screen.getByRole('option', { name: 'select_color #8b5cf6' }))

    expect(onChange).toHaveBeenCalledWith('#8b5cf6')
  })

  it('forwards a typed color from the HeroUI color field', async () => {
    const onChange = vi.fn()
    render(<ColorPicker color="#ffffff" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: /#ffffff/ }))
    const field = await screen.findByRole('textbox')

    fireEvent.change(field, { target: { value: '#000000' } })
    fireEvent.blur(field)

    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange.mock.calls.at(-1)?.[0]).toBe('#000000')
  })

  // The settings dialog owns Escape at the window level. While the picker is
  // open, its popover must be marked so the first Escape dismisses only the
  // picker; once closed the marker must be gone.
  it('owns Escape only while the picker is open', async () => {
    const open = render(<ColorPicker color="#ffffff" onChange={vi.fn()} />)
    expect(document.querySelectorAll('[data-escape-owned]')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: /#ffffff/ }))

    await waitFor(() => {
      expect(document.querySelectorAll('[data-escape-owned]').length).toBeGreaterThanOrEqual(1)
    })

    open.unmount()
  })
})
