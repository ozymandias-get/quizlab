/**
 * The section header chip and the standalone settings-row tile are one shared
 * recipe (`SettingsRowIcon`). These tests pin that the section header renders
 * exactly that tile, so the two leading-icon scales cannot drift apart again.
 */
import { SettingsRowIcon } from '@shared/ui/components/primitives/SettingsRow'
import SettingsSection from '@shared/ui/components/primitives/SettingsSection'

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

describe('SettingsSection', () => {
  it('renders its header icon in the shared SettingsRowIcon tile', () => {
    render(
      <>
        <SettingsSection title="General" icon={<span data-testid="section-icon">G</span>}>
          Body
        </SettingsSection>
        <SettingsRowIcon>
          <span data-testid="row-icon">R</span>
        </SettingsRowIcon>
      </>
    )

    const sectionTile = screen.getByTestId('section-icon').parentElement
    const rowTile = screen.getByTestId('row-icon').parentElement

    expect(sectionTile).not.toBeNull()
    expect(sectionTile?.className).toBe(rowTile?.className)
    expect(sectionTile).toHaveAttribute('aria-hidden', 'true')
    expect(sectionTile?.tagName).toBe('DIV')
  })

  it('renders no tile when no icon is given', () => {
    render(<SettingsSection title="General">Body</SettingsSection>)

    expect(screen.getByText('Body')).toBeInTheDocument()
    expect(screen.getByText('General').closest('[aria-hidden]')).toBeNull()
  })
})

describe('SettingsRowIcon', () => {
  it('merges a caller className onto the shared tile recipe', () => {
    render(
      <SettingsRowIcon className="extra-tile">
        <span data-testid="row-icon">R</span>
      </SettingsRowIcon>
    )

    const tile = screen.getByTestId('row-icon').parentElement
    expect(tile).toHaveClass('size-8')
    expect(tile).toHaveClass('extra-tile')
    expect(tile).toHaveAttribute('aria-hidden', 'true')
  })
})
