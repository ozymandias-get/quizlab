import { ipcMain } from 'electron'

import { IPC_CHANNELS } from '../../../shared/constants/ipcChannels.js'
import { isAllowedMainFrameUrl } from '../../app/window/security.js'
import { requireTrustedIpcSender } from '../../core/ipcSecurity.js'
import { Logger } from '../../core/logger.js'
import {
  forwardToastOverlayIntent,
  forwardToastOverlayInteraction,
  getToastOverlayWebContents,
  requestToastOverlayState,
  resizeToastOverlay,
  syncToastOverlayState
} from './toastOverlayView.js'

/**
 * The overlay is a second renderer, but not a second main renderer.
 *
 * `requireTrustedIpcSender` deliberately accepts only the main window's
 * `webContents`; the overlay therefore needs its own identity check. Both the
 * object identity and the current page URL are verified, so a navigation to a
 * remote origin (even inside the overlay's own process) cannot keep using the
 * privileged channel.
 */
function requireTrustedToastOverlaySender(event: { sender: Electron.WebContents }): boolean {
  const overlay = getToastOverlayWebContents()
  if (!overlay || event.sender !== overlay) return false
  const currentUrl = typeof event.sender.getURL === 'function' ? event.sender.getURL() : ''
  if (!isAllowedMainFrameUrl(currentUrl)) {
    Logger.warn('[ToastOverlay] Blocked sender from an untrusted overlay origin')
    return false
  }
  return true
}

let handlersRegistered = false

export function registerToastOverlayHandlers(): void {
  if (handlersRegistered) return
  handlersRegistered = true

  ipcMain.on(IPC_CHANNELS.TOAST_OVERLAY_SYNC, (event, state: unknown) => {
    if (!requireTrustedIpcSender(event)) return
    syncToastOverlayState(state)
  })

  ipcMain.on(IPC_CHANNELS.TOAST_OVERLAY_RESIZE, (event, height: unknown) => {
    if (!requireTrustedToastOverlaySender(event)) return
    resizeToastOverlay(height)
  })

  ipcMain.on(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, (event, paused: unknown) => {
    if (!requireTrustedToastOverlaySender(event)) return
    forwardToastOverlayInteraction(paused === true)
  })

  ipcMain.on(IPC_CHANNELS.TOAST_OVERLAY_INTENT, (event, intent: unknown) => {
    if (!requireTrustedToastOverlaySender(event)) return
    forwardToastOverlayIntent(intent)
  })

  ipcMain.on(IPC_CHANNELS.TOAST_OVERLAY_REQUEST_STATE, (event) => {
    if (!requireTrustedToastOverlaySender(event)) return
    requestToastOverlayState()
  })
}
