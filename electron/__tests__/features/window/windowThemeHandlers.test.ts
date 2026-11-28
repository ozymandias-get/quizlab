import { beforeEach, describe, expect, it, vi } from 'vitest'

import { APP_CONFIG } from '../../../app/constants.js'

const ipcHandle = vi.fn()
const applyWindowChromeTheme = vi.fn()
const trustedSender = { id: 1, getURL: vi.fn(() => 'http://localhost:5173') }
const trustedEvent = { sender: trustedSender, type: 'invoke' }

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/tmp/quizlab-test',
    getPath: () => '/tmp/quizlab-test'
  },
  BrowserWindow: {
    fromWebContents: (sender: unknown) => (sender === trustedSender ? { id: 'main-window' } : null)
  },
  ipcMain: {
    handle: ipcHandle
  }
}))

vi.mock('../../../app/windowManager', () => ({
  getMainWindow: vi.fn(() => ({
    webContents: trustedSender,
    isDestroyed: () => false,
    mainFrame: {}
  }))
}))

vi.mock('../../../app/window/windows', () => ({
  applyWindowChromeTheme
}))

function getHandler(channel: string) {
  return ipcHandle.mock.calls.find(([registeredChannel]) => registeredChannel === channel)?.[1]
}

describe('windowThemeHandlers', () => {
  beforeEach(() => {
    vi.resetModules()
    ipcHandle.mockReset()
    applyWindowChromeTheme.mockReset()
  })

  it('applies a supported theme to the sender window', async () => {
    const { registerWindowThemeHandlers } =
      await import('../../../features/window/windowThemeHandlers.js')
    registerWindowThemeHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.SET_WINDOW_THEME)

    await expect(handler?.(trustedEvent, 'light')).resolves.toEqual({ ok: true, data: true })
    expect(applyWindowChromeTheme).toHaveBeenCalledWith({ id: 'main-window' }, 'light')
  })

  it('rejects an unsupported theme value instead of forwarding it', async () => {
    const { registerWindowThemeHandlers } =
      await import('../../../features/window/windowThemeHandlers.js')
    registerWindowThemeHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.SET_WINDOW_THEME)
    const result = await handler?.(trustedEvent, 'solarized')

    expect(result).toEqual({ ok: true, data: false })
    expect(applyWindowChromeTheme).not.toHaveBeenCalled()
  })

  it('rejects an untrusted sender', async () => {
    const { registerWindowThemeHandlers } =
      await import('../../../features/window/windowThemeHandlers.js')
    registerWindowThemeHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.SET_WINDOW_THEME)
    const result = await handler?.({ sender: { id: 2, getURL: () => 'https://evil.test' } }, 'dark')

    expect(result).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Not authorized' }
    })
    expect(applyWindowChromeTheme).not.toHaveBeenCalled()
  })
})
