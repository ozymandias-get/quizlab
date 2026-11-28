import SelectorCardDetails from '@features/settings/ui/selectors/components/SelectorCardDetails'

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

function renderDetails() {
  return render(
    <SelectorCardDetails
      savedHost="very-long-subdomain.example.com"
      existingTab={false}
      selectorHealth="ready"
      canTestOnCurrentTab
      submitMode="mixed"
      hasSelectors
      isSaving={false}
      selectorConfig={null}
      selectorEntry={null}
      onSubmitModeChange={vi.fn()}
      t={(key) => key}
    />
  )
}

describe('SelectorCardDetails', () => {
  // The settings column is capped and narrows with the sidebar; a window-based
  // `md:` breakpoint forced two columns inside a narrow panel.
  it('lays the summary out from the panel container, not the window', () => {
    renderDetails()
    const host = screen.getByText('very-long-subdomain.example.com')
    const grid = host.closest('.grid') as HTMLElement

    expect(grid.className).toContain('@min-[640px]:grid-cols-2')
    expect(grid.className).not.toContain('md:grid-cols-2')
  })

  it('exposes the full saved host when the label is truncated', () => {
    renderDetails()

    expect(screen.getByText('very-long-subdomain.example.com')).toHaveAttribute(
      'title',
      'very-long-subdomain.example.com'
    )
  })
})
