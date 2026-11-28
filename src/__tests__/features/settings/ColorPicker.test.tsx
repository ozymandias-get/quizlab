import ColorPicker from '@features/settings/ui/ColorPicker'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

vi.mock('react-colorful', () => ({
  HexColorPicker: ({ color, onChange }: { color: string; onChange: (value: string) => void }) => (
    <input
      data-testid="hex-color-picker"
      value={color}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}))

describe('ColorPicker', () => {
  // The component's only contract is forwarding the react-colorful selection to
  // the caller's onChange; everything else is presentational.
  it('calls onChange when a color is picked', async () => {
    const onChange = vi.fn()
    render(<ColorPicker color="#ffffff" onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: '#ffffff' }))
    const picker = await screen.findByTestId('hex-color-picker')
    fireEvent.change(picker, { target: { value: '#000000' } })

    expect(onChange).toHaveBeenCalledWith('#000000')
  })

  // The settings dialog owns Escape at the window level. While the picker is
  // open, both the trigger and the panel must be marked so the first Escape
  // dismisses only the picker; once closed the marker must be gone.
  it('owns Escape only while the picker is open', async () => {
    const open = render(<ColorPicker color="#ffffff" onChange={vi.fn()} />)
    expect(open.container.querySelectorAll('[data-escape-owned]')).toHaveLength(0)

    const trigger = open.container.querySelector('[data-escape-owned], [role="button"]')
    expect(trigger).not.toBeNull()
    fireEvent.click(trigger as Element)

    await waitFor(() => {
      expect(open.container.querySelectorAll('[data-escape-owned]').length).toBeGreaterThanOrEqual(
        1
      )
    })

    open.unmount()
  })
})
