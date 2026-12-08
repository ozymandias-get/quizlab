/**
 * About is one compact metadata surface. These tests render the real children
 * (not DOM stand-ins) so a regression in the row structure, the copy flow or
 * the Windows switch is visible here rather than only in a child's own test.
 */
import AboutTab from '@features/settings/ui/AboutTab'

import { APP_CONSTANTS } from '@shared/constants/appConstants'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const copyMock = vi.fn(async () => true)
const showSuccessMock = vi.fn()
const showErrorMock = vi.fn()
const installMock = vi.fn(
  async (_locale?: string): Promise<{ success: boolean; error?: string }> => ({ success: true })
)
const removeMock = vi.fn(async (): Promise<{ success: boolean; error?: string }> => ({
  success: true
}))
const refetchMock = vi.fn(async () => undefined)
const createReportMock = vi.fn(() => 'REPORT')

let platform = 'win32'
let shellState: Record<string, unknown>

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))

vi.mock('@shared/lib/electronApi', () => ({
  getElectronApi: () => ({ platform }),
  hasElectronApi: () => true
}))

vi.mock('@shared/hooks/useClipboard', () => ({
  useClipboard: () => ({ copy: copyMock, isCopied: false })
}))

vi.mock('@shared/stores/toastStore', () => ({
  useToastActions: () => ({ showSuccess: showSuccessMock, showError: showErrorMock })
}))

vi.mock('@shared/lib/logger', () => ({
  createIssueLogReport: () => createReportMock()
}))

vi.mock('@platform/electron/api/useShellIntegrationApi', () => ({
  useShellIntegrationStatus: () => shellState,
  useShellIntegrationInstall: () => ({ mutateAsync: installMock, isPending: false }),
  useShellIntegrationRemove: () => ({ mutateAsync: removeMock, isPending: false })
}))

vi.mock('@platform/electron/api/useSettingsSystemApi', () => ({
  useCacheInfo: () => ({
    data: { breakdown: { total: 1536 }, lastCleanup: null },
    isLoading: false,
    isError: false
  }),
  useClearCache: () => ({
    mutate: vi.fn(),
    isPending: false,
    data: undefined,
    error: null
  })
}))

function idleShellState(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      supported: true,
      installed: false,
      label: null,
      exePath: 'C:\\Apps\\Quizlab Reader.exe',
      state: 'disabled',
      canModify: true
    },
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: refetchMock,
    ...overrides
  }
}

function renderAbout(overrides: Partial<ComponentProps<typeof AboutTab>> = {}) {
  return render(
    <AboutTab
      appVersion="7.6.1"
      updateStatus="idle"
      updateInfo={null}
      checkForUpdates={vi.fn(async () => undefined)}
      openReleasesPage={vi.fn(async () => undefined)}
      {...overrides}
    />
  )
}

describe('AboutTab', () => {
  beforeEach(() => {
    platform = 'win32'
    shellState = idleShellState()
    copyMock.mockClear()
    showSuccessMock.mockClear()
    showErrorMock.mockClear()
    installMock.mockClear()
    removeMock.mockClear()
    refetchMock.mockClear()
    createReportMock.mockClear()
  })

  it('shows the app name, the real version and a copy action', () => {
    renderAbout()

    expect(screen.getByText('app_name')).toBeInTheDocument()
    const copyButton = screen.getByRole('button', { name: 'copy_version' })
    expect(copyButton).toHaveTextContent('7.6.1')

    fireEvent.click(copyButton)
    expect(copyMock).toHaveBeenCalledWith('7.6.1')
  })

  it('does not invent a version before it is available', () => {
    renderAbout({ appVersion: null })

    const copyButton = screen.getByRole('button', { name: 'copy_version' })
    expect(copyButton).toBeDisabled()
    expect(copyButton).toHaveTextContent('loading')
    expect(screen.queryByText('1.0.0')).not.toBeInTheDocument()
  })

  it('links to the real repository with a safe external link', () => {
    renderAbout()

    const link = screen.getByRole('link', { name: 'github_repository' })
    expect(link).toHaveAttribute('href', APP_CONSTANTS.GITHUB_REPO_URL)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('shows storage once in About without the removed duplicate controls', () => {
    renderAbout()

    expect(screen.getByText('storage')).toBeInTheDocument()
    expect(screen.getAllByText('clear_cache')).toHaveLength(1)
    expect(screen.queryByText('deep_clean')).not.toBeInTheDocument()
    expect(screen.queryByText('smart_clean_cold')).not.toBeInTheDocument()
  })

  it('installs the right-click entry when the switch is turned on', async () => {
    renderAbout()

    const toggle = screen.getByRole('switch', { name: 'shell_integration_title' })
    expect(toggle).not.toBeChecked()

    fireEvent.click(toggle)

    await waitFor(() => expect(installMock).toHaveBeenCalledTimes(1))
    expect(removeMock).not.toHaveBeenCalled()
    await waitFor(() => expect(showSuccessMock).toHaveBeenCalled())
  })

  it('removes the right-click entry when the switch is turned off', async () => {
    shellState = idleShellState({
      data: {
        supported: true,
        installed: true,
        label: 'Open with QuizLab',
        exePath: 'C:\\Apps\\Quizlab Reader.exe',
        state: 'enabled',
        canModify: true
      }
    })
    renderAbout()

    const toggle = screen.getByRole('switch', { name: 'shell_integration_title' })
    expect(toggle).toBeChecked()

    fireEvent.click(toggle)

    await waitFor(() => expect(removeMock).toHaveBeenCalledTimes(1))
    expect(installMock).not.toHaveBeenCalled()
    await waitFor(() => expect(showSuccessMock).toHaveBeenCalled())
  })

  it('reports a failed mutation without claiming success', async () => {
    installMock.mockResolvedValueOnce({ success: false, error: 'registry_write_failed' })
    renderAbout()

    fireEvent.click(screen.getByRole('switch', { name: 'shell_integration_title' }))

    await waitFor(() => expect(showErrorMock).toHaveBeenCalled())
    expect(showSuccessMock).not.toHaveBeenCalled()
  })

  it('offers repair only when the registry entry is actually broken', async () => {
    shellState = idleShellState({
      data: {
        supported: true,
        installed: true,
        label: 'Open with QuizLab',
        exePath: 'C:\\Apps\\Quizlab Reader.exe',
        state: 'repair',
        canModify: true
      }
    })
    renderAbout()

    expect(screen.getByText('shell_integration_repair_needed')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'shell_integration_repair' }))

    await waitFor(() => expect(installMock).toHaveBeenCalledTimes(1))
  })

  it('does not render a misleading off switch while the first query loads', () => {
    shellState = idleShellState({ data: undefined, isLoading: true })
    renderAbout()

    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByText('shell_integration_section')).toBeInTheDocument()
  })

  it('does not present a query error as a disabled integration', () => {
    shellState = idleShellState({ data: undefined, isError: true })
    renderAbout()

    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByText('shell_integration_unknown')).toBeInTheDocument()
  })

  it('does not present an unreadable registry state as a disabled integration', () => {
    shellState = idleShellState({
      data: {
        supported: true,
        installed: false,
        label: null,
        exePath: 'C:\\Apps\\Quizlab Reader.exe',
        state: 'unknown',
        canModify: true
      }
    })
    renderAbout()

    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByText('shell_integration_unknown')).toBeInTheDocument()
  })

  it('does not show an editable switch in an unpackaged DEV build', () => {
    shellState = idleShellState({
      data: {
        supported: true,
        installed: true,
        label: 'Open with QuizLab',
        exePath: 'C:\\dev\\electron.exe',
        state: 'enabled',
        canModify: false
      }
    })
    renderAbout()

    expect(screen.getByRole('switch', { name: 'shell_integration_title' })).toBeDisabled()
    expect(screen.getByText('shell_integration_dev_read_only')).toBeInTheDocument()
  })

  it('hides the Windows section outside Windows', () => {
    platform = 'darwin'
    renderAbout()

    expect(screen.queryByText('shell_integration_section')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  })

  it('shows the not-checked update state instead of claiming the latest version', () => {
    renderAbout({ updateStatus: 'idle' })

    expect(screen.getByText('update_not_checked')).toBeInTheDocument()
    expect(screen.queryByText('you_have_latest')).not.toBeInTheDocument()
  })
})
