import { BrowserWindow } from 'electron'

/** Sends a native-messaging invalidation to every live renderer window. */
export function broadcastNativeMessaging(channel: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel)
  }
}
