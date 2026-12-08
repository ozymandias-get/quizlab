import { reactI18nextMockFactory } from '../../reactI18nextMock'

import SettingsModalContent from '@features/settings/ui/modal/SettingsModalContent'

import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => reactI18nextMockFactory())

vi.mock('@features/settings/ui/modal/settingsTabComponents', () => ({
  SETTINGS_TAB_COMPONENTS: {
    prompts: function PromptsTab() {
      const [value, setValue] = useState('')
      return (
        <input
          aria-label="prompts-draft"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      )
    },
    models: function ModelsTab() {
      return <span>models tab</span>
    }
  }
}))

describe('SettingsModalContent', () => {
  it('keeps a visited tab mounted so its draft survives switching away and back', () => {
    const { rerender } = render(
      <SettingsModalContent activeTab="prompts" onClose={vi.fn()} setActiveTab={vi.fn()} />
    )

    fireEvent.change(screen.getByLabelText('prompts-draft'), {
      target: { value: 'unsaved draft' }
    })
    expect(screen.getByLabelText('prompts-draft')).toHaveValue('unsaved draft')

    rerender(<SettingsModalContent activeTab="models" onClose={vi.fn()} setActiveTab={vi.fn()} />)

    expect(screen.queryByLabelText('prompts-draft')).not.toBeVisible()
    expect(screen.getByText('models tab')).toBeInTheDocument()

    rerender(<SettingsModalContent activeTab="prompts" onClose={vi.fn()} setActiveTab={vi.fn()} />)

    expect(screen.getByLabelText('prompts-draft')).toHaveValue('unsaved draft')
  })

  it('shows the tab picker instead of an empty panel for a stale tab id', () => {
    // `notifications` was removed; an old entry point resolving to null must
    // land on the picker, not a blank settings pane.
    render(<SettingsModalContent activeTab={null} onClose={vi.fn()} setActiveTab={vi.fn()} />)

    expect(screen.getByText('select_setting_from_list')).toBeInTheDocument()
  })
})
