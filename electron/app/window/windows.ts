import { app, BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'

import { APP_CONFIG } from '../constants.js'
import type { WindowState } from './state.js'

const getAppPath = (...parts: string[]) => {
  return path.join(app.getAppPath(), ...parts)
}

/**
 * Native window colours per resolved renderer theme.
 *
 * The renderer owns the visual theme, so the main process must follow it.
 * `nativeTheme.themeSource` is deliberately left at `system`: changing it would
 * also change `prefers-color-scheme` inside the external AI sites, overriding
 * the theme the user picked on those sites. Only the window surface and the
 * Windows caption glyphs are touched here.
 *
 * The light symbol colour is a dark neutral so the caption buttons keep a
 * legible contrast over the light title bar (the dark-theme grey sits around
 * 2.4:1 on `--background`, below the 3:1 non-text minimum).
 */
export const WINDOW_CHROME = {
  dark: { background: '#060608', symbolColor: '#a1a1aa' },
  light: { background: '#f7f7f8', symbolColor: '#3f3f46' }
} as const

const TITLEBAR_OVERLAY_HEIGHT = 44

export function applyWindowChromeTheme(win: BrowserWindow, theme: 'dark' | 'light'): void {
  if (win.isDestroyed()) return
  const chrome = WINDOW_CHROME[theme]
  win.setBackgroundColor(chrome.background)
  if (process.platform === 'win32') {
    win.setTitleBarOverlay({
      color: '#00000000',
      symbolColor: chrome.symbolColor,
      height: TITLEBAR_OVERLAY_HEIGHT
    })
  }
}

export function resolveIconPath() {
  const extension = process.platform === 'win32' ? 'ico' : 'png'
  const iconName = `icon.${extension}`
  const candidates = [
    path.join(process.resourcesPath, 'resources', iconName),
    getAppPath('resources', iconName),
    path.join(app.getAppPath(), '..', 'resources', iconName)
  ]

  return candidates.find((iconPath) => fs.existsSync(iconPath)) ?? candidates[0]
}

/**
 * Resolve the icon path for picker windows (display media, etc.).
 * Shared resolution logic used by both main window and picker windows.
 */
export function resolvePickerIconPath(): string | undefined {
  return resolveIconPath()
}

export function createMainBrowserWindow(windowState: WindowState): BrowserWindow {
  const isWindows = process.platform === 'win32'
  const isMac = process.platform === 'darwin'

  return new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    x: windowState.x,
    y: windowState.y,
    minWidth: APP_CONFIG.WINDOW.MIN_WIDTH,
    minHeight: APP_CONFIG.WINDOW.MIN_HEIGHT,
    icon: resolveIconPath(),
    autoHideMenuBar: true,
    backgroundColor: WINDOW_CHROME.dark.background,
    paintWhenInitiallyHidden: true,
    show: false,
    skipTaskbar: true,
    // The app draws its own chrome so the zinc surface reaches the window edge.
    // Linux keeps the native frame: a hidden bar without overlay controls would
    // leave the window unclosable there.
    ...(isWindows || isMac ? { titleBarStyle: 'hidden' as const } : {}),
    ...(isWindows
      ? {
          // The caption buttons are drawn by Windows over the renderer, so an
          // opaque strip here becomes a solid rectangle pasted over the panels:
          // it squares off the AI/PDF panel's rounded top corner and cuts the
          // tab strip at its own height. A transparent overlay leaves the app's
          // own surface (tab strip, panel border, window gutter) visible and
          // keeps the native hover/close states working on top of it.
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: WINDOW_CHROME.dark.symbolColor,
            height: TITLEBAR_OVERLAY_HEIGHT
          }
        }
      : {}),
    ...(isMac ? { trafficLightPosition: { x: 16, y: 14 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // Remote sites are main-process owned WebContentsViews; the renderer has
      // no reason to instantiate an embedded browser of its own.
      webviewTag: false,
      webSecurity: true,
      spellcheck: false,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      backgroundThrottling: false
    }
  })
}
