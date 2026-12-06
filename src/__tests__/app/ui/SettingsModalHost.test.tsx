import SettingsModalHost from '@app/ui/SettingsModalHost'
import { useDialogBehavior, useIsAnyDialogOpen } from '@shared/hooks'

import { act, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface MockSettingsProps {
  isOpen: boolean
  onClose: () => void
  initialTab?: string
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

  function ReadySettings({ isOpen, onClose }: MockSettingsProps) {
    const dialogRef = React.useRef<HTMLDivElement>(null)
    useDialog({ isOpen, onClose, dialogRef })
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
    document.body.style.overflow = ''
  })

  it('occludes native views while the lazy fallback is still visible', async () => {
    render(<HostHarness isOpen />)

    expect(await screen.findByText('Loading...')).toBeInTheDocument()
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))
    expect(screen.queryByTestId('settings-ready')).not.toBeInTheDocument()
  })

  it('does not lock body scroll while only the fallback occluder is active', async () => {
    document.body.style.overflow = 'auto'
    render(<HostHarness isOpen />)

    expect(await screen.findByText('Loading...')).toBeInTheDocument()
    expect(document.body.style.overflow).toBe('auto')
  })

  it.each(['', 'auto', 'scroll', 'hidden'])(
    'restores the pre-existing body overflow (%s) after the real dialog closes',
    async (initialOverflow) => {
      document.body.style.overflow = initialOverflow
      const { rerender } = render(<HostHarness isOpen />)
      await waitFor(() => expect(occluded()).toHaveTextContent('true'))
      expect(document.body.style.overflow).toBe(initialOverflow)

      await act(async () => {
        settingsState.loaded = true
        settingsState.resolve()
      })

      expect(await screen.findByTestId('settings-ready')).toBeInTheDocument()
      await waitFor(() => expect(document.body.style.overflow).toBe('hidden'))

      rerender(<HostHarness isOpen={false} />)
      await waitFor(() => expect(document.body.style.overflow).toBe(initialOverflow))
      expect(occluded()).toHaveTextContent('false')
    }
  )

  it('releases occlusion when settings closes before the lazy module loads', async () => {
    document.body.style.overflow = 'auto'
    const { rerender } = render(<HostHarness isOpen />)
    expect(await screen.findByText('Loading...')).toBeInTheDocument()

    rerender(<HostHarness isOpen={false} />)

    await waitFor(() => expect(occluded()).toHaveTextContent('false'))
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe('auto')
  })

  it('does not leak occlusion or scroll-lock ownership across repeated opens', async () => {
    document.body.style.overflow = 'auto'
    const { rerender } = render(<HostHarness isOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))
    expect(document.body.style.overflow).toBe('auto')

    for (let i = 0; i < 3; i += 1) {
      rerender(<HostHarness isOpen={false} />)
      await waitFor(() => expect(occluded()).toHaveTextContent('false'))
      expect(document.body.style.overflow).toBe('auto')
      rerender(<HostHarness isOpen />)
      await waitFor(() => expect(occluded()).toHaveTextContent('true'))
      expect(document.body.style.overflow).toBe('auto')
    }

    rerender(<HostHarness isOpen={false} />)
    await waitFor(() => expect(occluded()).toHaveTextContent('false'))
    expect(document.body.style.overflow).toBe('auto')
  })

  it('leaves another open dialog’s occlusion and scroll lock intact when settings closes', async () => {
    document.body.style.overflow = 'auto'
    const { rerender } = render(<HostHarness isOpen otherOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))
    expect(document.body.style.overflow).toBe('hidden')

    rerender(<HostHarness isOpen={false} otherOpen />)
    await waitFor(() => expect(occluded()).toHaveTextContent('true'))
    expect(document.body.style.overflow).toBe('hidden')

    rerender(<HostHarness isOpen={false} otherOpen={false} />)
    await waitFor(() => expect(occluded()).toHaveTextContent('false'))
    expect(document.body.style.overflow).toBe('auto')
  })
})
