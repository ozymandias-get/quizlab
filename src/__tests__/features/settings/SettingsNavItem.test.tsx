import SettingsNavItem from '@features/settings/ui/shared/SettingsNavItem'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Gear } from '@phosphor-icons/react'
import { describe, expect, it, vi } from 'vitest'

describe('SettingsNavItem', () => {
  it('shows the full label on hover in the expanded rail', async () => {
    const label = 'Extension and site sessions'
    render(
      <SettingsNavItem
        label={label}
        icon={Gear}
        tabId="site-sessions"
        isActive={false}
        onSelect={vi.fn()}
      />
    )
    const button = screen.getByRole('button', { name: label })

    fireEvent.pointerDown(document.body)
    fireEvent.pointerEnter(button)

    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(label))
    expect(screen.getByRole('tooltip')).toHaveAttribute('data-placement', 'right')
  })
})
