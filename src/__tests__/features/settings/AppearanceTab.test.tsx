import AppearanceTab from '@features/settings/ui/AppearanceTab'

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSetThemeMode, mockSetSelectionColor, mockSetIsLayoutSwapped } = vi.hoisted(() => ({
  mockSetThemeMode: vi.fn(),
  mockSetSelectionColor: vi.fn(),
  mockSetIsLayoutSwapped: vi.fn()
}))

vi.mock('@app/providers', () => ({
  useAppearance: () => ({
    themeMode: 'dark',
    setThemeMode: mockSetThemeMode,
    selectionColor: '#00ff00',
    setSelectionColor: mockSetSelectionColor,
    isLayoutSwapped: false,
    setIsLayoutSwapped: mockSetIsLayoutSwapped
  })
}))

vi.mock('@ui/components/Icons', () => ({
  EyeIcon: () => <div data-testid="icon-eye" />,
  SelectionIcon: () => <div data-testid="icon-selection" />
}))

vi.mock('@features/settings/ui/ColorPicker', () => ({
  default: ({ label, color, onChange }: any) => (
    <div data-testid="color-picker">
      <label>{label}</label>
      <input
        type="text"
        value={color}
        onChange={(e) => onChange(e.target.value)}
        data-testid="color-input"
      />
    </div>
  )
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

describe('AppearanceTab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('only offers theme, panel layout and selection colour', () => {
    render(<AppearanceTab />)

    expect(screen.getByText('theme_mode')).toBeInTheDocument()
    expect(screen.getByText('panel_layout')).toBeInTheDocument()
    expect(screen.getByText('selection_color_settings')).toBeInTheDocument()
    // The dock opacity/scale sliders and the separate live-preview card are gone.
    expect(screen.queryByText('appearance_preview')).not.toBeInTheDocument()
    expect(screen.queryByText('bar_appearance')).not.toBeInTheDocument()
    expect(screen.queryByText('opacity')).not.toBeInTheDocument()
    expect(screen.queryByText('scale')).not.toBeInTheDocument()
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })

  it('changes the theme mode', () => {
    render(<AppearanceTab />)

    fireEvent.click(screen.getByRole('radio', { name: 'theme_light' }))

    expect(mockSetThemeMode).toHaveBeenCalledWith('light')
  })

  it('swaps the panel layout', () => {
    render(<AppearanceTab />)

    fireEvent.click(screen.getByRole('radio', { name: 'panel_layout_ai_left' }))

    expect(mockSetIsLayoutSwapped).toHaveBeenCalledWith(true)
  })

  it('updates the selection colour', async () => {
    render(<AppearanceTab />)

    const colorInput = await screen.findByDisplayValue('#00ff00')
    fireEvent.change(colorInput, { target: { value: '#ff0000' } })

    expect(mockSetSelectionColor).toHaveBeenCalledWith('#ff0000')
  })
})
