import UpdatesCard from '@features/settings/ui/about/UpdatesCard'

import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

// Only the tooltip is stubbed: it renders through a portal, so a click on the
// wrapped control never reaches the trigger from this test. The primitive barrel
// re-exports this module, so the stub defines every name it exports —
// `WithTooltip` included — or the barrel's own initialisation fails.
vi.mock('@shared/ui/components/primitives/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children, ...props }: any) => <span {...props}>{children}</span>,
  TooltipContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  WithTooltip: ({ children }: { children: ReactNode }) => <>{children}</>
}))

describe('UpdatesCard', () => {
  const createProps = (overrides: Partial<ComponentProps<typeof UpdatesCard>> = {}) => ({
    updateStatus: 'idle' as const,
    updateInfo: null,
    t: (key: string) => key,
    checkForUpdates: vi.fn(async () => undefined),
    openReleasesPage: vi.fn(async () => undefined),
    ...overrides
  })

  it('shows the available status and opens the releases page', () => {
    const props = createProps({
      updateStatus: 'available',
      updateInfo: { available: true, version: '2.0.0', releaseName: 'Launch Notes' }
    })

    render(<UpdatesCard {...props} />)

    expect(screen.getByText('update_available')).toBeInTheDocument()
    expect(screen.getByText('2.0.0')).toBeInTheDocument()
    expect(screen.getByText('\u201cLaunch Notes\u201d')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /check_for_updates/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /download_from_github/i }))

    expect(props.openReleasesPage).toHaveBeenCalledTimes(1)
  })

  it('keeps the refresh action callable for latest status', () => {
    const props = createProps({ updateStatus: 'latest' })

    render(<UpdatesCard {...props} />)

    expect(screen.getByText('you_have_latest')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /check_for_updates/i }))

    expect(props.checkForUpdates).toHaveBeenCalledTimes(1)
  })
})
