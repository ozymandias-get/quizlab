import { dialog } from 'electron'

import { Logger } from '../core/logger.js'

interface WindowLike {
  isDestroyed(): boolean
  isVisible(): boolean
  show(): void
  setIcon(icon: string): void
  setSkipTaskbar(skip: boolean): void
  once(event: 'ready-to-show', listener: () => void): this
  on(event: 'closed', listener: () => void): this
  webContents: {
    isLoadingMainFrame(): boolean
    once(event: 'dom-ready' | 'did-finish-load', listener: () => void): void
    on(
      event: 'did-fail-load',
      listener: (
        event: Electron.Event,
        errorCode: number,
        errorDescription: string,
        validatedURL: string,
        isMainFrame: boolean
      ) => void
    ): void
  }
}

interface ConfigureWindowRevealOptions {
  window: WindowLike
  /**
   * Re-applied right before the first show. The window is constructed hidden
   * with `skipTaskbar: true`, and Windows may resolve the taskbar button from
   * the process executable while creating it; setting the icon again at reveal
   * time makes the branded icon win over the generic Electron one.
   */
  iconPath?: string
  isDev: boolean
  devServerUrl: string
  revealTimeoutMs: number
  domReadyRevealDelayMs: number
  didFinishLoadRevealDelayMs: number
}

type RevealReason = 'dom-ready' | 'did-fail-load' | 'did-finish-load' | 'ready-to-show' | 'timeout'

export function configureWindowReveal(options: ConfigureWindowRevealOptions): () => void {
  const {
    window,
    iconPath,
    isDev,
    devServerUrl,
    revealTimeoutMs,
    domReadyRevealDelayMs,
    didFinishLoadRevealDelayMs
  } = options

  let revealTimer: NodeJS.Timeout | null = null
  const scheduledTimers = new Set<NodeJS.Timeout>()
  let hasRevealedMainWindow = false

  const clearRevealTimer = () => {
    if (revealTimer) {
      clearTimeout(revealTimer)
      revealTimer = null
    }
    for (const timer of scheduledTimers) {
      clearTimeout(timer)
    }
    scheduledTimers.clear()
  }

  const revealMainWindow = (reason: RevealReason) => {
    if (hasRevealedMainWindow) return
    hasRevealedMainWindow = true
    clearRevealTimer()
    if (window.isDestroyed()) return
    if (reason === 'timeout' && window.webContents.isLoadingMainFrame()) {
      Logger.warn(
        '[Window] Main window did not report readiness in time; revealing it as a fallback.'
      )
    }
    window.setSkipTaskbar(false)
    // Before the first `show()` the taskbar button does not exist yet, so this
    // is the last point where the icon can be attached to it reliably.
    if (iconPath) {
      window.setIcon(iconPath)
    }
    if (!window.isVisible()) {
      window.show()
    }
  }

  const scheduleReveal = (reason: 'dom-ready' | 'did-finish-load', delayMs: number) => {
    if (hasRevealedMainWindow) return
    const timer = setTimeout(() => {
      scheduledTimers.delete(timer)
      revealMainWindow(reason)
    }, delayMs)
    scheduledTimers.add(timer)
  }

  revealTimer = setTimeout(() => {
    revealMainWindow('timeout')
  }, revealTimeoutMs)

  window.once('ready-to-show', () => revealMainWindow('ready-to-show'))
  window.webContents.once('dom-ready', () => {
    scheduleReveal('dom-ready', domReadyRevealDelayMs)
  })
  window.webContents.once('did-finish-load', () => {
    scheduleReveal('did-finish-load', didFinishLoadRevealDelayMs)
  })
  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return
      Logger.error(
        `[Window] Failed to load ${validatedURL || 'main window'} (${errorCode}): ${errorDescription}`
      )
      revealMainWindow('did-fail-load')
      const isDevRendererFailure = isDev && (validatedURL || '').startsWith(devServerUrl)
      dialog.showErrorBox(
        isDevRendererFailure ? 'Renderer Dev Server Unavailable' : 'Load Error',
        isDevRendererFailure
          ? `Failed to load the renderer from ${validatedURL || devServerUrl}.\n\n` +
              `${errorDescription} (${errorCode})\n\n` +
              'Run `npm run dev` to start both Vite and Electron, or start Vite with `npm run dev:web` before `npm run dev:electron`.'
          : `Failed to load ${validatedURL || 'the main window'}.\n\n${errorDescription} (${errorCode})`
      )
    }
  )

  return clearRevealTimer
}
