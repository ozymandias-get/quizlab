import SettingsModalHost from '@app/ui/SettingsModalHost'
import { useDialogBehavior, useIsAnyDialogOpen } from '@shared/hooks'

import { act, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface MockSettingsProps {
  isOpen: boolean
  onClose: () => void
  initialTab?: string
  onReady?: () => void
}

const settingsState = vi.hoisted(() => ({
  loaded: false,
  promise: Promise.resolve(),
  resolve: () => {}
}))

function resetSettingsLoad() {
  settingsState.loaded = false
  settingsState.promise = new Promise<void>((resolve) => {
    settingsState.resolve = resolve
  })
}

vi.mock('@features/settings', async () => {
  const React = await import('react')
  const { useDialogBehavior: useDialog } = await import('@shared/hooks')

  function ReadySettings({ isOpen, onClose, onReady }: MockSettingsProps) {
    const dialogRef = React.useRef<HTMLDivElement>(null)
    useDialog({ isOpen, onClose, dialogRef })
    React.useEffect(() => {
      if (isOpen) onReady?.()
    }, [isOpen, onReady])
    return React.createElement('div', { ref: dialogRef, 'data-testid': 'settings-ready' })
  }

  return {
    SettingsModal: (props: MockSettingsProps) => {
      if (!settingsState.loaded) throw settingsState.promise
      return React.createElement(ReadySettings, props)
    }
  }
})

function OcclusionProbe() {
  const isOccluded = useIsAnyDialogOpen()
  return <span data-testid="occluded">{String(isOccluded)}</span>
}

function OtherDialog({ isOpen }: { isOpen: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogBehavior({ isOpen, onClose: vi.fn(), dialogRef })
  return isOpen ? <div ref={dialogRef} data-testid="other-dialog" /> : null
}

function HostHarness({ isOpen, otherOpen = false }: { isOpen: boolean; otherOpen?: boolean }) {
  return (
    <>
      <OcclusionProbe />
      <OtherDialog isOpen={otherOpen} />
      <SettingsModalHost isOpen={isOpen} onClose={vi.fn()} />
    </>
  )
}

const occluded = () => screen.getByTestId('occluded')

describe('SettingsModalHost native view occlusion', () => {
  beforeEach(() => {
    resetSettingsLoad()
  })

  it('occludes native views while the lazy fallback is still visible', async () => {
    render(<HostHarness isOpen />)

    expect(await screen.findByText('Loading...')).toBeInTheDocument()
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))
    expect(screen.queryByTestId('settings-ready')).not.toBeInTheDocument()
  })

  it('keeps occlusion through the fallback-to-dialog handoff and releases on close', async () => {
    const { rerender } = render(<HostHarness isOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))

    await act(async () => {
      settingsState.loaded = true
      settingsState.resolve()
    })

    expect(await screen.findByTestId('settings-ready')).toBeInTheDocument()
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))

    rerender(<HostHarness isOpen={false} />)
    await waitFor(() => expect(occluded()).toHaveTextContent('false'))
  })

  it('does not leak ownership across repeated opens', async () => {
    const { rerender } = render(<HostHarness isOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))

    for (let i = 0; i < 3; i += 1) {
      rerender(<HostHarness isOpen={false} />)
      await waitFor(() => expect(occluded()).toHaveTextContent('false'))
      rerender(<HostHarness isOpen />)
      await waitFor(() => expect(occluded()).toHaveTextContent('true'))
    }

    rerender(<HostHarness isOpen={false} />)
    await waitFor(() => expect(occluded()).toHaveTextContent('false'))
  })

  it('leaves another open dialog’s occlusion intact when settings closes', async () => {
    const { rerender } = render(<HostHarness isOpen otherOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))

    rerender(<HostHarness isOpen={false} otherOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))

    rerender(<HostHarness isOpen={false} otherOpen={false} />)
    await waitFor(() => expect(occluded()).toHaveTextContent('false'))
  })
})
