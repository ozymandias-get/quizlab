import UpdatesCard from '@features/settings/ui/about/UpdatesCard'

import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

describe('UpdatesCard', () => {
  const createProps = (overrides: Partial<ComponentProps<typeof UpdatesCard>> = {}) => ({
    updateStatus: 'idle' as const,
    updateInfo: null,
    t: (key: string) => key,
    checkForUpdates: vi.fn(async () => undefined),
    openReleasesPage: vi.fn(async () => undefined),
    ...overrides
  })

  it('does not claim the latest version before a check has finished', () => {
    render(<UpdatesCard {...createProps()} />)

    expect(screen.getByText('update_not_checked')).toBeInTheDocument()
    expect(screen.queryByText('you_have_latest')).not.toBeInTheDocument()
  })

  it('disables the check action while checking and never starts a duplicate request', () => {
    const props = createProps({ updateStatus: 'checking' })
    render(<UpdatesCard {...props} />)

    expect(screen.getByText('checking_updates')).toBeInTheDocument()
    expect(screen.getAllByRole('status')).toHaveLength(1)

    const button = screen.getByRole('button', { name: /check_for_updates/i })
    expect(button).toBeDisabled()
    fireEvent.click(button)

    expect(props.checkForUpdates).not.toHaveBeenCalled()
  })

  it('shows the latest status and keeps the refresh action callable', () => {
    const props = createProps({ updateStatus: 'latest' })
    render(<UpdatesCard {...props} />)

    expect(screen.getByText('you_have_latest')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /check_for_updates/i }))

    expect(props.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('shows the available version and opens the releases page', () => {
    const props = createProps({
      updateStatus: 'available',
      updateInfo: { available: true, version: '2.0.0', releaseName: 'Launch Notes' }
    })

    render(<UpdatesCard {...props} />)

    expect(screen.getByText('2.0.0')).toBeInTheDocument()
    expect(screen.getByText('\u201cLaunch Notes\u201d')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /check_for_updates/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /download_from_github/i }))

    expect(props.openReleasesPage).toHaveBeenCalledTimes(1)
  })

  it('shows an error status without hiding the retry action', () => {
    const props = createProps({ updateStatus: 'error' })
    render(<UpdatesCard {...props} />)

    expect(screen.getByText('update_error')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /check_for_updates/i }))

    expect(props.checkForUpdates).toHaveBeenCalledTimes(1)
  })
})
