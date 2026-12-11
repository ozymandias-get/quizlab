import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { existsSync, mkdirSync, promises as fs, writeFileSync } from 'fs'
import path from 'path'

import { registerCleanup, runCleanup } from '../core/appCleanup.js'
import { runStartupCleanup } from '../core/cacheCleanup/index.js'
import { startCacheScheduler, stopCacheScheduler } from '../core/cacheScheduler.js'
import { hasTrustedIpcSender } from '../core/ipcSecurity.js'
import { createIssueLogReport, flushToDisk, initLogger, Logger } from '../core/logger.js'
import { initUpdater } from '../core/updater.js'
import { disposeAiViewHandlers } from '../features/ai-view/aiViewHandlers.js'
import { destroyAllAiViews } from '../features/ai-view/aiWebContentsViewManager.js'
import {
  clearAllPdfPaths,
  registerPdfProtocol,
  registerPdfProtocolHandlers,
  registerPdfScheme,
  startPdfCleanupInterval,
  stopPdfCleanupInterval
} from '../features/pdf/pdfProtocol.js'
import { resetClipboardSnapshots } from '../features/screenshot/screenshotClipboardLedger.js'
import { extractShellPdfPaths } from '../features/shell-open/parseShellPdfPaths.js'
import { disposeToastOverlay } from '../features/toast-overlay/toastOverlayView.js'
import { APP_CONFIG } from './constants.js'
import { registerGeneralHandlers } from './ipcHandlers.js'
import { initializeNativeMessaging, shutdownNativeMessaging } from './ipcHandlers.js'
import { getProfileName, resolveUserDataProfile } from './userDataProfile.js'
import { createWindow, getMainWindow } from './windowManager.js'

if (process.platform === 'win32') {
  app.setAppUserModelId('com.quizlab.reader')
}

resolveUserDataProfile()

app.commandLine.appendSwitch(
  'disable-features',
  'StorageAccessAPI,AutofillServerCommunication,VaapiVideoDecoder,VaapiVideoEncoder,CalculateNativeWinOcclusion,Vulkan'
)
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization')

/** Pencere henüz hazır değilken gelen sağ-tık PDF yolları. */
const pendingShellPdfPaths: string[] = []
let isShellRendererReady = false
/** Set when the renderer signals readiness before the window was armed. */
let hasReceivedShellReadySignal = false
/** The flush callback of the currently armed window. */
let shellReadyFlush: (() => void) | null = null

function deliverShellPdfPaths(filePaths: string[]) {
  if (filePaths.length === 0) return
  const mainWindow = getMainWindow()
  if (
    isShellRendererReady &&
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents &&
    !mainWindow.webContents.isDestroyed() &&
    // A reload keeps the old readiness flag for a moment; the new document has
    // no listener yet, so queue instead of sending into the navigation.
    !mainWindow.webContents.isLoadingMainFrame()
  ) {
    // Uygulama zaten açıkken: her PDF yeni sekmede açılır (renderer tarafı),
    // pencere öne getirilir.
    for (const filePath of filePaths) {
      mainWindow.webContents.send(APP_CONFIG.IPC_CHANNELS.OPEN_PDF_FROM_SHELL, filePath)
    }
  } else {
    pendingShellPdfPaths.push(...filePaths)
  }
}

function flushPendingShellPdfPaths() {
  if (pendingShellPdfPaths.length === 0) return
  const paths = pendingShellPdfPaths.splice(0, pendingShellPdfPaths.length)
  deliverShellPdfPaths(paths)
}

function handleShellArgv(argv: string[]) {
  try {
    const pdfPaths = extractShellPdfPaths(argv, { existsSync })
    if (pdfPaths.length > 0) {
      deliverShellPdfPaths(pdfPaths)
    }
  } catch (error) {
    Logger.warn('[App] Shell argv parse failed:', error)
  }
}

/**
 * Arms shell-PDF delivery for one main window.
 *
 * `createWindow` awaits `loadFile`, so the renderer is loaded when this runs;
 * it still has not subscribed to the shell channel until React mounts. The
 * delayed flush covers that gap. The same helper is used when macOS recreates
 * the window, and closing it clears the readiness flag so queued paths wait
 * for the next renderer instead of being sent into a destroyed one.
 */
function armShellPdfDelivery(window: BrowserWindow | null): void {
  if (!window || window.isDestroyed()) return
  isShellRendererReady = false
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null

  const flush = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
    if (window.isDestroyed() || window.webContents.isDestroyed()) return
    isShellRendererReady = true
    flushPendingShellPdfPaths()
  }
  shellReadyFlush = flush

  const armFallback = () => {
    if (fallbackTimer) clearTimeout(fallbackTimer)
    fallbackTimer = setTimeout(flush, 3000)
  }

  // A full reload destroys the document that owned the listener; its paths
  // must wait for the next document's ready signal instead of being sent into
  // the navigation. The fallback belongs to a document, so it is restarted
  // when the next one finishes loading.
  window.webContents.on('did-start-loading', () => {
    isShellRendererReady = false
    if (fallbackTimer) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
  })
  window.webContents.on('did-finish-load', () => {
    if (!isShellRendererReady) armFallback()
  })
  window.webContents.on('did-stop-loading', () => {
    // If SHELL_PDF_READY arrived before loading finished, deliverShellPdfPaths
    // re-queued the paths; flush them as soon as the main frame stops loading.
    if (isShellRendererReady) flushPendingShellPdfPaths()
  })

  // The renderer sends the ready signal from the effect that installs the
  // listener, so this is the real guarantee. The timer is only a fallback for
  // a renderer that never signals; it is no longer the first-delivery path.
  if (hasReceivedShellReadySignal) {
    hasReceivedShellReadySignal = false
    flush()
  } else {
    armFallback()
  }

  window.once('closed', () => {
    isShellRendererReady = false
    hasReceivedShellReadySignal = false
    if (shellReadyFlush === flush) shellReadyFlush = null
    if (fallbackTimer) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
    // A crashed/reloaded renderer cannot run its clipboard `finally`; release
    // any images it left behind before the next window inherits the ledger.
    void resetClipboardSnapshots()
    // On macOS closing the main window does not trigger `before-quit`; destroy
    // managed guest views so they do not stay alive until the next activate.
    void destroyAllAiViews()
  })
}

// The renderer's subscription is the readiness boundary. A sender other than
// the current main window is ignored so a managed view cannot mark the shell
// listener ready on the window's behalf.
ipcMain.on(APP_CONFIG.IPC_CHANNELS.SHELL_PDF_READY, (event) => {
  if (!hasTrustedIpcSender(event)) {
    return
  }
  if (shellReadyFlush) {
    shellReadyFlush()
  } else {
    hasReceivedShellReadySignal = true
  }
})

if (getProfileName() === 'stable') {
  const hasGottenTheLock = app.requestSingleInstanceLock()
  if (!hasGottenTheLock) {
    app.quit()
    process.exit(0)
  }

  app.on('second-instance', (_event, argv) => {
    const mainWindow = getMainWindow()
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
    handleShellArgv(argv)
  })
}

// macOS: Finder'dan "Birlikte Aç" ile gelen dosya.
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  handleShellArgv([process.execPath, filePath])
})

registerPdfScheme()

app.commandLine.appendSwitch('enable-gpu-rasterization')
app.commandLine.appendSwitch('enable-accelerated-2d-canvas')
app.commandLine.appendSwitch('enable-zero-copy')
// Note: ignore-gpu-blocklist omitted intentionally — it causes
// SharedImageManager::ProduceSkia mailbox errors on Linux/ANGLE
app.commandLine.appendSwitch('enable-parallel-downloading')
app.commandLine.appendSwitch('enable-quic')
app.commandLine.appendSwitch('disable-gpu-process-crash-limit')

if (process.env.QUIZLAB_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration()
}

app.commandLine.appendSwitch('log-level', '3')

app.commandLine.appendSwitch('high-dpi-support', '1')

let shouldQuitAfterCleanup = false
let isQuitRequested = false

async function initializeApp() {
  initLogger({ userDataPath: app.getPath('userData'), logToDisk: true })

  // QuizLab UI 2.0 supports dark, light and system themes in the renderer. The
  // native source follows the OS so `prefers-color-scheme` (used by the
  // `system` option) is truthful, and so native menus/scrollbars match the
  // desktop. The app chrome itself is driven by the renderer's theme class, and
  // an embedded AI site may follow the OS independently — that is expected: it
  // is a website, not app chrome.
  nativeTheme.themeSource = 'system'

  registerGeneralHandlers()

  // Register the shared cleanup function so the `before-quit` path runs
  // the orderly shutdown sequence before the process terminates.
  registerCleanup(async () => {
    stopPdfCleanupInterval()
    stopCacheScheduler()
    clearAllPdfPaths()
    await disposeAiViewHandlers()
    disposeToastOverlay()
    await shutdownNativeMessaging()
    await flushToDisk()
  })

  registerPdfProtocol()
  registerPdfProtocolHandlers()

  startPdfCleanupInterval()

  await initializeNativeMessaging()
  await createWindow()

  // İlk açılışta sağ-tık ile gelen PDF varsa pencere hazır olunca ilet.
  armShellPdfDelivery(getMainWindow())
  handleShellArgv(process.argv)

  initUpdater()

  setTimeout(async () => {
    await runStartupCleanup().catch((error) => {
      Logger.error('[App] Startup cache cleanup failed:', error)
    })

    // Migration: Eski Playwright profil dizinini temizle (artık kullanılmıyor)
    const oldPlaywrightProfile = path.join(app.getPath('userData'), 'gemini-web-login-browser')
    await fs.rm(oldPlaywrightProfile, { recursive: true, force: true }).catch(() => {})
  }, 5000)

  // Periyodik önbellek temizliği: foreground 15dk, idle 30dk tekrar
  startCacheScheduler()
}

app.whenReady().then(() => {
  void initializeApp().catch((error) => {
    handleSeriousError('Startup Failure', error)
    app.quit()
  })
})

app.on('activate', async () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    try {
      const mw = await createWindow()
      armShellPdfDelivery(mw)
      mw?.show()
    } catch (error) {
      handleSeriousError('Window Activation Failure', error)
    }
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || (isQuitRequested && shouldQuitAfterCleanup)) {
    app.quit()
  }
})

app.on('before-quit', (event) => {
  isQuitRequested = true
  if (shouldQuitAfterCleanup) return
  event.preventDefault()
  void (async () => {
    try {
      // `runCleanup` already logs its own failure: it must not leave the app
      // half-quit with no way out, so the quit still runs in `finally`.
      await runCleanup()
    } finally {
      shouldQuitAfterCleanup = true
      app.quit()
    }
  })()
})

function handleSeriousError(type: string, error: unknown) {
  Logger.error(type, error)

  // Flush logs to disk before showing error dialog
  flushToDisk().catch(() => {})

  saveCrashReport(type, error).catch(() => {})

  if (app.isReady()) {
    const message = error instanceof Error ? error.message : String(error)
    dialog.showErrorBox(
      type,
      ` The app encountered a critical error.\n\n` + `Error: ${message.slice(0, 500)}`
    )
  }
}

async function saveCrashReport(type: string, error: unknown): Promise<void> {
  const userDataPath = app.getPath('userData')
  const logsDir = path.join(userDataPath, 'logs')
  // The report must be on disk before the quit/dialog path continues; an async
  // fire-and-forget write could lose it when a startup failure quits at once.
  mkdirSync(logsDir, { recursive: true })

  const errorMessage = error instanceof Error ? error.message : String(error)
  const errorStack = error instanceof Error ? error.stack : ''
  const now = new Date().toISOString()

  const report = createIssueLogReport({
    appVersion: app.getVersion(),
    language: app.getLocale()
  })

  const crashReport = [
    `# Crash Report: ${type}`,
    `- Timestamp: ${now}`,
    `- Error: ${errorMessage}`,
    errorStack ? `\`\`\`\n${errorStack}\n\`\`\`` : '',
    '',
    '## App Logs',
    report
  ].join('\n')

  const crashFile = path.join(logsDir, `crash-${now.replaceAll(/[.:]/g, '-')}.md`)
  writeFileSync(crashFile, crashReport, 'utf-8')
}

function isRemoteNavigationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = 'code' in error ? (error as NodeJS.ErrnoException).code : undefined
  if (code === 'ERR_ABORTED') return true
  const errno = 'errno' in error ? (error as NodeJS.ErrnoException).errno : undefined
  if (errno === -3) return true
  const message = error instanceof Error ? error.message : ''
  return (
    message.includes('GUEST_VIEW_MANAGER_CALL') ||
    message.includes('Render frame was disposed before WebFrameMain could be accessed')
  )
}

process.on('uncaughtException', (err: unknown) => {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? (err as NodeJS.ErrnoException).code
      : undefined
  if (code === 'EPIPE') return
  if (isRemoteNavigationError(err)) {
    Logger.warn('[App] Suppressed remote view navigation error:', err)
    return
  }
  handleSeriousError('Uncaught Exception', err)
})

process.on('unhandledRejection', (reason: unknown) => {
  if (isRemoteNavigationError(reason)) {
    Logger.warn('[App] Suppressed remote view navigation rejection:', reason)
    return
  }
  handleSeriousError('Unhandled Rejection', reason)
})
