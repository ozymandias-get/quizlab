import { reactI18nextMockFactory } from '../../reactI18nextMock'

import GeneralTab from '@features/settings/ui/GeneralTab'

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSetThemeMode, mockSetSelectionColor, mockSetIsLayoutSwapped, mockSetLanguage } =
  vi.hoisted(() => ({
    mockSetThemeMode: vi.fn(),
    mockSetSelectionColor: vi.fn(),
    mockSetIsLayoutSwapped: vi.fn(),
    mockSetLanguage: vi.fn()
  }))

vi.mock('@app/providers', () => ({
  useAppearance: () => ({
    themeMode: 'dark',
    setThemeMode: mockSetThemeMode,
    selectionColor: '#00ff00',
    setSelectionColor: mockSetSelectionColor,
    isLayoutSwapped: false,
    setIsLayoutSwapped: mockSetIsLayoutSwapped
  }),
  useLanguage: (selector: (state: unknown) => unknown) =>
    selector({
      setLanguage: mockSetLanguage,
      languages: {
        en: { code: 'en', name: 'English', nativeName: 'English', flag: '\u{1F1FA}\u{1F1F8}' },
        tr: { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', flag: '\u{1F1F9}\u{1F1F7}' }
      }
    })
}))

vi.mock('@ui/components/Icons', () => ({
  SelectionIcon: () => <div data-testid="icon-selection" />,
  LanguageIcon: () => <div data-testid="icon-language" />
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

vi.mock('react-i18next', () => reactI18nextMockFactory())

describe('GeneralTab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('offers theme, panel layout, selection colour and language', () => {
    render(<GeneralTab />)

    expect(screen.getByText('theme_mode')).toBeInTheDocument()
    expect(screen.getByText('panel_layout')).toBeInTheDocument()
    expect(screen.getByText('selection_color_settings')).toBeInTheDocument()
    expect(screen.getByText('language')).toBeInTheDocument()
    // The dock opacity/scale sliders and the separate live-preview card are gone.
    expect(screen.queryByText('appearance_preview')).not.toBeInTheDocument()
    expect(screen.queryByText('bar_appearance')).not.toBeInTheDocument()
    expect(screen.queryByText('opacity')).not.toBeInTheDocument()
    expect(screen.queryByText('scale')).not.toBeInTheDocument()
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })

  it('changes the theme mode', () => {
    render(<GeneralTab />)

    fireEvent.click(screen.getByRole('radio', { name: 'theme_light' }))

    expect(mockSetThemeMode).toHaveBeenCalledWith('light')
  })

  it('swaps the panel layout', () => {
    render(<GeneralTab />)

    fireEvent.click(screen.getByRole('radio', { name: 'panel_layout_ai_left' }))

    expect(mockSetIsLayoutSwapped).toHaveBeenCalledWith(true)
  })

  it('updates the selection colour', async () => {
    render(<GeneralTab />)

    const colorInput = await screen.findByDisplayValue('#00ff00')
    fireEvent.change(colorInput, { target: { value: '#ff0000' } })

    expect(mockSetSelectionColor).toHaveBeenCalledWith('#ff0000')
  })

  it('shows the current language and switches on click', () => {
    render(<GeneralTab />)

    expect(screen.getByText(/current_language/)).toBeInTheDocument()

    fireEvent.click(screen.getByText('Türkçe'))

    expect(mockSetLanguage).toHaveBeenCalledWith('tr')
  })
})
