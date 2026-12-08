import { reactI18nextMockFactory } from '../../../reactI18nextMock'

import ExtensionPairingDialog from '@features/settings/ui/siteSessions/components/ExtensionPairingDialog'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const CODE = 'a'.repeat(64)
const copy = vi.fn()
const install = vi.hoisted(() => vi.fn())
const pairingState = vi.hoisted(() => ({ code: 'a'.repeat(64) as string | null, loading: false }))
const clipboardState = vi.hoisted(() => ({ copied: false }))

vi.mock('@platform/electron/api/useNativeMessagingApi', () => ({
  useNativeMessagingPairingCodeQuery: () => ({
    data: pairingState.code,
    isLoading: pairingState.loading
  }),
  useNativeMessagingStatusQuery: () => ({ data: { status: 'connected', paired: false } }),
  useInstallExtensionMutation: () => ({ mutateAsync: install, isPending: false })
}))

vi.mock('@shared/hooks/useClipboard', () => ({
  useClipboard: () => ({ copy, isCopied: clipboardState.copied })
}))

vi.mock('@shared/hooks', () => ({
  useDialogBehavior: () => undefined
}))

vi.mock('@shared/lib/electronApi', () => ({
  getElectronApi: () => ({ openExternal: vi.fn() })
}))

vi.mock('react-i18next', () => reactI18nextMockFactory({ includeI18n: false }))

describe('ExtensionPairingDialog', () => {
  beforeEach(() => {
    copy.mockReset()
    install.mockReset()
    install.mockResolvedValue({ path: '/data/ext', version: '1.4.0', refreshed: true })
    pairingState.code = CODE
    pairingState.loading = false
    clipboardState.copied = false
  })

  it('shows the pairing code and copies it', () => {
    render(<ExtensionPairingDialog open onClose={vi.fn()} />)

    expect(screen.getByText(CODE)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ws_extension_pairing_copy_btn' }))
    expect(copy).toHaveBeenCalledWith(CODE)
  })

  it('tells the user that a visible but unpaired extension is not ready', () => {
    render(<ExtensionPairingDialog open onClose={vi.fn()} />)

    // Two live regions exist (the pairing code and the connection status), so
    // target the status text itself rather than the role.
    expect(screen.getByText('ws_extension_pairing_status_unpaired')).toBeInTheDocument()
  })

  it('announces the pairing code while it loads and when it arrives', () => {
    pairingState.code = null
    pairingState.loading = true
    const { rerender } = render(<ExtensionPairingDialog open onClose={vi.fn()} />)

    const region = screen.getByTestId('pairing-code')
    expect(region).toHaveAttribute('aria-busy', 'true')
    expect(region).toHaveTextContent('loading')

    pairingState.code = CODE
    pairingState.loading = false
    rerender(<ExtensionPairingDialog open onClose={vi.fn()} />)

    expect(screen.getByTestId('pairing-code')).toHaveTextContent(CODE)
    expect(screen.getByTestId('pairing-code')).toHaveAttribute('aria-live', 'polite')
  })

  it('announces a successful copy through a live region', () => {
    clipboardState.copied = true
    render(<ExtensionPairingDialog open onClose={vi.fn()} />)

    expect(screen.getByTestId('pairing-copy-status')).toHaveTextContent(
      'ws_extension_pairing_copied'
    )
  })

  it('prepares the bundled extension and copies its folder path', async () => {
    render(<ExtensionPairingDialog open onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'ws_extension_install_btn' }))

    await waitFor(() => expect(install).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(copy).toHaveBeenCalledWith('/data/ext'))
    expect(screen.getByText('/data/ext')).toBeInTheDocument()
    expect(screen.getByText(/ws_extension_install_ready/)).toBeInTheDocument()
    // Files ready is not the same as connected: the extension is loaded but
    // still unpaired, and the new files may need a Chrome reload.
    expect(screen.getByText('ws_extension_install_status_unpaired')).toBeInTheDocument()
    expect(screen.getByText('ws_extension_install_reload_hint')).toBeInTheDocument()
  })
})
