import { QuickPresetEditorCard } from '@features/settings/ui/prompts/QuickPresetEditorCard'

import { fireEvent, render, screen } from '@testing-library/react'
import { Sparkle } from '@phosphor-icons/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}))

const preset = {
  key: 'explain' as const,
  label: 'Explain',
  value: 'Explain this content',
  defaultLabel: 'Explain',
  defaultValue: 'Explain this content',
  isCustomized: false,
  isPrimary: true,
  icon: Sparkle
}

describe('QuickPresetEditorCard', () => {
  it('does not close the editor while the label is empty', () => {
    const { rerender } = render(
      <QuickPresetEditorCard preset={preset} onUpdate={vi.fn()} onReset={vi.fn()} />
    )

    fireEvent.click(screen.getByRole('button', { name: 'preset_edit' }))
    rerender(
      <QuickPresetEditorCard
        preset={{ ...preset, label: '  ' }}
        onUpdate={vi.fn()}
        onReset={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'preset_done' }))

    expect(screen.getByRole('button', { name: 'preset_done' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('error_name_required')
  })

  it('closes the editor when the label is valid', () => {
    render(<QuickPresetEditorCard preset={preset} onUpdate={vi.fn()} onReset={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'preset_edit' }))
    fireEvent.click(screen.getByRole('button', { name: 'preset_done' }))

    expect(screen.queryByRole('button', { name: 'preset_done' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'preset_edit' })).toBeInTheDocument()
  })
})
