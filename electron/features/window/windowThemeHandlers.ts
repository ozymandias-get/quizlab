import { BrowserWindow } from 'electron'

import { failure, success } from '../../../shared/lib/typedIpc.js'
import { APP_CONFIG } from '../../app/constants.js'
import { applyWindowChromeTheme } from '../../app/window/windows.js'
import { requireTrustedIpcSender } from '../../core/ipcSecurity.js'
import { registerIpcHandler } from '../../core/typedIpcMain.js'

/**
 * Narrow, typed bridge for the native window chrome. The renderer resolves the
 * effective theme (dark/light, including `system`) and reports it here so the
 * pre-paint window background and the Windows caption glyph colour match the
 * UI. No other native-theme state is changed; in particular `themeSource` stays
 * `system` so external AI sites keep their own `prefers-color-scheme`.
 *
 * SECURITY: only the trusted main window may call this, and the payload is
 * validated to the two supported values before it reaches the window.
 */
let isHandlersRegistered = false

export function registerWindowThemeHandlers(): void {
  if (isHandlersRegistered) return
  isHandlersRegistered = true

  const { IPC_CHANNELS } = APP_CONFIG

  registerIpcHandler(
    IPC_CHANNELS.SET_WINDOW_THEME,
    async (event, theme: unknown) => {
      if (theme !== 'dark' && theme !== 'light') return success(false)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return success(false)
      applyWindowChromeTheme(win, theme)
      return success(true)
    },
    requireTrustedIpcSender,
    failure('unauthorized', 'Not authorized')
  )
}
