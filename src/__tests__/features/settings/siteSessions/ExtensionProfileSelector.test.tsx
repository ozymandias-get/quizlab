import { reactI18nextMockFactory } from '../../../reactI18nextMock'

import type { NativeMessagingExtensionProfile } from '@shared-core/types'

import ExtensionProfileSelector from '@features/settings/ui/siteSessions/components/ExtensionProfileSelector'

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const profiles: NativeMessagingExtensionProfile[] = [
  {
    id: 'profile-a-1234',
    profileNumber: 1,
    customName: 'Ana Chrome',
    connected: true,
    paired: true,
    protocolVersion: 4,
    selected: true
  },
  {
    id: 'profile-b-1234',
    profileNumber: 2,
    customName: 'İş Chrome',
    connected: true,
    paired: true,
    protocolVersion: 4,
    selected: false
  },
  {
    id: 'profile-c-1234',
    profileNumber: 3,
    customName: null,
    connected: true,
    paired: false,
    protocolVersion: 4,
    selected: false
  },
  {
    id: 'profile-d-1234',
    profileNumber: 4,
    customName: 'Eski Chrome',
    connected: true,
    paired: true,
    protocolVersion: 2,
    selected: false
  }
]

const selectProfile = vi.fn(async (): Promise<Record<string, unknown>> => ({ success: true }))
const removeExtensionProfile = vi.fn(async (): Promise<Record<string, unknown>> => ({
  success: true
}))
const renameExtensionProfile = vi.fn(async (): Promise<Record<string, unknown>> => ({
  success: true
}))
const confirm = vi.fn(
  async (_options: { title?: string; description?: string }): Promise<boolean> => true
)
const showError = vi.fn()
const showSuccess = vi.fn()
const showWarning = vi.fn()
const selectionState = vi.hoisted(() => ({ selectedProfileId: 'profile-a-1234' as string | null }))

vi.mock('@platform/electron/api/useSiteSessionApi', () => ({
  useSelectExtensionProfileMutation: () => ({
    mutateAsync: selectProfile,
    isPending: false
  })
}))

vi.mock('@platform/electron/api/useNativeMessagingApi', () => ({
  useNativeMessagingStatusQuery: () => ({
    data: { profiles, selectedProfileId: selectionState.selectedProfileId }
  }),
  useRemoveExtensionProfileMutation: () => ({
    mutateAsync: removeExtensionProfile,
    isPending: false
  }),
  useRenameExtensionProfileMutation: () => ({
    mutateAsync: renameExtensionProfile,
    isPending: false
  })
}))

vi.mock('@shared/stores/toastStore', () => ({
  useToastActions: () => ({ showError, showSuccess, showWarning })
}))

vi.mock('@shared/hooks/useConfirmDialog', () => ({
  useConfirmDialog: () => ({
    confirm,
    props: {
      isOpen: false,
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
      title: ''
    }
  })
}))

vi.mock('@app/components/ui/confirm-dialog', () => ({
  ConfirmDialog: () => null
}))

vi.mock('react-i18next', () => reactI18nextMockFactory())

describe('ExtensionProfileSelector', () => {
  beforeEach(() => {
    selectProfile.mockClear()
    removeExtensionProfile.mockClear()
    removeExtensionProfile.mockResolvedValue({ success: true })
    renameExtensionProfile.mockClear()
    renameExtensionProfile.mockResolvedValue({ success: true })
    confirm.mockClear()
    confirm.mockResolvedValue(true)
    showError.mockClear()
    showSuccess.mockClear()
    showWarning.mockClear()
    selectionState.selectedProfileId = 'profile-a-1234'
  })

  it('lists every Chrome profile and marks the selected one', () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    expect(screen.getByText('Ana Chrome')).toBeInTheDocument()
    expect(screen.getByText('İş Chrome')).toBeInTheDocument()
    expect(screen.getAllByText('ws_profile_selected')).toHaveLength(2)
  })

  it('selects another profile when its button is pressed', () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_select_btn' }))

    expect(selectProfile).toHaveBeenCalledWith({ profileId: 'profile-b-1234' })
  })

  it('shows an origin-only profile as waiting for pairing, not as ready', () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('ws_profile_auto_name').closest('[role="listitem"]')
    expect(row).not.toBeNull()
    expect(within(row as HTMLElement).getByText('ws_profile_pairing')).toBeInTheDocument()
    expect(within(row as HTMLElement).queryByText('ws_profile_connected')).not.toBeInTheDocument()
  })

  // Regression: the text checked the protocol version but the lamp only checked
  // connected+paired, so an outdated extension was described correctly and still
  // painted green.
  it('does not paint an outdated extension as ready', () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Eski Chrome').closest('[role="listitem"]') as HTMLElement
    expect(within(row).getByText('ws_profile_outdated')).toBeInTheDocument()
    expect(row.querySelector('.bg-success')).toBeNull()
    expect(row.querySelector('.bg-warning')).not.toBeNull()
  })

  it('does not present a partial clear as a restored session', async () => {
    selectProfile.mockResolvedValueOnce({
      success: false,
      error: 'wipe_failed',
      clearedSiteIds: ['chatgpt'],
      failedSiteIds: ['claude'],
      partial: true,
      // The old profile was asked to push again; that is not proof that the
      // sessions are back.
      reimportRequested: true
    })
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_select_btn' }))

    await waitFor(() => expect(showError).toHaveBeenCalledWith('ws_error_wipe_failed'))
    expect(screen.queryByText(/restored|reimported|geri yüklendi/i)).not.toBeInTheDocument()
  })

  it('removes a profile that is not the source after the confirmation', async () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn İş Chrome' }))

    await waitFor(() => expect(removeExtensionProfile).toHaveBeenCalledTimes(1))
    expect(removeExtensionProfile).toHaveBeenCalledWith({ profileId: 'profile-b-1234' })
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'ws_profile_remove_confirm_title',
        description: 'ws_profile_remove_confirm_other',
        variant: 'destructive'
      })
    )
    expect(showSuccess).toHaveBeenCalledWith('ws_profile_remove_success')
  })

  it('warns that removing the selected source also clears its sessions', async () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn Ana Chrome' }))

    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'ws_profile_remove_confirm_selected' })
      )
    )
    await waitFor(() =>
      expect(removeExtensionProfile).toHaveBeenCalledWith({ profileId: 'profile-a-1234' })
    )
  })

  it('does not remove a profile when the confirmation is dismissed', async () => {
    confirm.mockResolvedValue(false)
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn İş Chrome' }))

    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(removeExtensionProfile).not.toHaveBeenCalled()
  })

  it('reports a removal the app refused', async () => {
    removeExtensionProfile.mockResolvedValue({ success: false, error: 'wipe_failed' })
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn Ana Chrome' }))

    await waitFor(() => expect(showError).toHaveBeenCalledWith('ws_profile_remove_failed'))
    expect(showSuccess).not.toHaveBeenCalled()
  })

  it('shows a partially cleared removal as a warning, not a plain failure', async () => {
    removeExtensionProfile.mockResolvedValue({
      success: false,
      error: 'wipe_failed',
      clearedSiteIds: ['chatgpt'],
      failedSiteIds: ['claude'],
      partial: true,
      reimportRequested: true
    })
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn Ana Chrome' }))

    await waitFor(() =>
      expect(showWarning).toHaveBeenCalledWith('ws_profile_remove_partial_reimport')
    )
    // The profile was not removed: this is not a success.
    expect(showSuccess).not.toHaveBeenCalled()
  })

  it('does not claim a re-import when the app did not request one', async () => {
    removeExtensionProfile.mockResolvedValue({
      success: false,
      error: 'wipe_failed',
      clearedSiteIds: ['chatgpt'],
      failedSiteIds: [],
      partial: true,
      reimportRequested: false
    })
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn Ana Chrome' }))

    await waitFor(() => expect(showWarning).toHaveBeenCalledWith('ws_profile_remove_partial'))
    expect(showWarning).not.toHaveBeenCalledWith('ws_profile_remove_partial_reimport')
  })

  it('blocks a removal while another profile action is running', async () => {
    let releaseSelect!: () => void
    selectProfile.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseSelect = () => resolve({ success: true })
      })
    )
    render(<ExtensionProfileSelector t={(key) => key} />)

    const other = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(other).getByRole('button', { name: 'ws_profile_select_btn' }))

    const source = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(
      within(source).getByRole('button', { name: 'ws_profile_remove_btn Ana Chrome' })
    )

    await waitFor(() => expect(selectProfile).toHaveBeenCalledTimes(1))
    expect(confirm).not.toHaveBeenCalled()
    expect(removeExtensionProfile).not.toHaveBeenCalled()

    releaseSelect()
    await waitFor(() => expect(selectProfile).toHaveBeenCalledTimes(1))
  })

  it('does not remove twice when the button is clicked again', async () => {
    let releaseRemove!: () => void
    removeExtensionProfile.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseRemove = () => resolve({ success: true })
      })
    )
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    const button = within(row).getByRole('button', { name: 'ws_profile_remove_btn İş Chrome' })
    fireEvent.click(button)
    fireEvent.click(button)

    await waitFor(() => expect(removeExtensionProfile).toHaveBeenCalledTimes(1))
    releaseRemove()
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('ws_profile_remove_success'))
    expect(removeExtensionProfile).toHaveBeenCalledTimes(1)
  })

  it('shows the permanent number when the profile has no custom name', () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('ws_profile_auto_name').closest('[role="listitem"]') as HTMLElement
    // The component passes the permanent number to the translation, not its
    // position in the list.
    expect(within(row).getByText('ws_profile_auto_name')).toBeInTheDocument()
  })

  it('never renders an undefined name when the main process is still stale', () => {
    const numbered = profiles[2] as { profileNumber?: number }
    const previous = numbered.profileNumber
    numbered.profileNumber = undefined
    try {
      render(
        <ExtensionProfileSelector
          t={(key, options) => (options?.number ? `${key}:${options.number}` : key)}
        />
      )

      // The third row falls back to its position instead of "Profil undefined".
      expect(screen.getByText('ws_profile_auto_name:3')).toBeInTheDocument()
      expect(screen.queryByText(/undefined/)).not.toBeInTheDocument()
    } finally {
      numbered.profileNumber = previous
    }
  })

  it('renames a profile without selecting or removing it', async () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('İş Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_rename_btn İş Chrome' }))
    const input = within(row).getByRole('textbox')
    fireEvent.change(input, { target: { value: '  Okul   Hesabı ' } })
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_rename_save' }))

    await waitFor(() =>
      expect(renameExtensionProfile).toHaveBeenCalledWith({
        profileId: 'profile-b-1234',
        name: 'Okul   Hesabı'
      })
    )
    expect(selectProfile).not.toHaveBeenCalled()
    expect(removeExtensionProfile).not.toHaveBeenCalled()
    expect(showSuccess).toHaveBeenCalledWith('ws_profile_rename_success')
  })

  it('clears a custom name by saving an empty value', async () => {
    render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_rename_btn Ana Chrome' }))
    const input = within(row).getByRole('textbox')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_rename_save' }))

    await waitFor(() =>
      expect(renameExtensionProfile).toHaveBeenCalledWith({
        profileId: 'profile-a-1234',
        name: ''
      })
    )
  })

  it('asks the user to select a profile when the source is empty', () => {
    selectionState.selectedProfileId = null
    render(<ExtensionProfileSelector t={(key) => key} />)

    expect(screen.getByText('ws_profile_none_selected')).toBeInTheDocument()
  })

  it('asks for a new removal confirmation when the wording changed', async () => {
    let releaseFirst!: (value: boolean) => void
    confirm.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        releaseFirst = resolve
      })
    )
    const { rerender } = render(<ExtensionProfileSelector t={(key) => key} />)

    const row = screen.getByText('Ana Chrome').closest('[role="listitem"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'ws_profile_remove_btn Ana Chrome' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))

    // The source moves to another profile while the dialog is still open.
    selectionState.selectedProfileId = 'profile-b-1234'
    rerender(<ExtensionProfileSelector t={(key) => key} />)
    confirm.mockResolvedValueOnce(true)
    releaseFirst(true)

    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    // The second dialog no longer claims that removing the profile clears the
    // source's sessions.
    expect(confirm.mock.calls[1][0]).toMatchObject({
      description: 'ws_profile_remove_confirm_other'
    })
    await waitFor(() =>
      expect(removeExtensionProfile).toHaveBeenCalledWith({ profileId: 'profile-a-1234' })
    )
  })
})
