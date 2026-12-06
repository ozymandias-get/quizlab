/**
 * The shell-integration IPC surface must stay behind the same trusted-sender
 * check as the rest of the app. This test registers the real handlers with a
 * mocked main window and proves an untrusted sender never reaches the manager.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { APP_CONFIG } from '../../../app/constants.js'

const handle = vi.fn()
const mainWebContents = {
  id: 1,
  getURL: () => 'file:///app/index.html',
  isDestroyed: () => false,
  mainFrame: { url: 'file:///app/index.html' }
}
const mainWindow = { webContents: mainWebContents }

const getStatus = vi.fn(async () => ({
  supported: true,
  installed: false,
  label: null,
  exePath: 'C:\\App\\Quizlab Reader.exe',
  state: 'disabled' as const,
  canModify: true
}))
const install = vi.fn(async () => ({ success: true }))
const remove = vi.fn(async () => ({ success: true }))

vi.mock('electron', () => ({
  ipcMain: { handle }
}))

vi.mock('../../../app/windowManager.js', () => ({
  getMainWindow: () => mainWindow
}))

vi.mock('../../../app/window/security.js', () => ({
  isAllowedMainFrameUrl: () => true
}))

vi.mock('../../../features/shell-open/shellIntegrationManager.js', () => ({
  getShellMenuLabel: (locale?: string) =>
    locale?.toLowerCase().startsWith('tr') ? 'QuizLab ile Aç' : 'Open with QuizLab',
  getShellIntegrationStatus: getStatus,
  installShellIntegration: install,
  removeShellIntegration: remove
}))

const { registerShellOpenHandlers } =
  await import('../../../features/shell-open/shellOpenHandlers.js')
registerShellOpenHandlers()

function handlerFor(channel: string) {
  const call = handle.mock.calls.find(([registered]) => registered === channel)
  if (!call) throw new Error(`handler not registered: ${channel}`)
  return call[1] as (event: unknown, ...args: unknown[]) => Promise<unknown>
}

describe('shellOpenHandlers', () => {
  beforeEach(() => {
    getStatus.mockClear()
    install.mockClear()
    remove.mockClear()
  })

  it('returns the status to the trusted main window', async () => {
    const handler = handlerFor(APP_CONFIG.IPC_CHANNELS.SHELL_INTEGRATION_STATUS)

    const result = await handler({
      sender: mainWebContents,
      senderFrame: mainWebContents.mainFrame
    })

    expect(result).toEqual({ ok: true, data: await getStatus() })
  })

  it('passes the installer label through on install', async () => {
    const handler = handlerFor(APP_CONFIG.IPC_CHANNELS.SHELL_INTEGRATION_INSTALL)

    await handler({ sender: mainWebContents, senderFrame: mainWebContents.mainFrame }, 'tr')

    expect(install).toHaveBeenCalledWith('QuizLab ile Aç')
  })

  it('rejects an untrusted sender before touching the registry', async () => {
    const handler = handlerFor(APP_CONFIG.IPC_CHANNELS.SHELL_INTEGRATION_INSTALL)

    const result = await handler(
      { sender: { id: 99 }, senderFrame: { url: 'https://evil.example' } },
      'en'
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Not authorized' }
    })
    expect(install).not.toHaveBeenCalled()
  })
})
