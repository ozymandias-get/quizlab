import path from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { APP_CONFIG } from '../../../app/constants.js'

const ipcHandle = vi.fn()
const showOpenDialog = vi.fn()
const getPath = vi.fn()
const setItem = vi.fn()
const read = vi.fn()
const existsSync = vi.fn()
const stat = vi.fn()
const open = vi.fn()
const close = vi.fn()
const readPdfHead = vi.fn()
const hasTrustedIpcSender = vi.fn()

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn()
  },
  ipcMain: {
    handle: ipcHandle
  },
  dialog: {
    showOpenDialog
  },
  app: {
    getPath,
    getAppPath: () => '/app'
  }
}))

vi.mock('../../../core/configManager', () => {
  class MockConfigManager {
    setItem = setItem
    read = read
  }
  return {
    ConfigManager: MockConfigManager
  }
})

vi.mock('../../../core/ipcSecurity', () => ({
  hasTrustedIpcSender
}))

vi.mock('fs', () => ({
  default: {
    existsSync,
    promises: {
      stat,
      access: vi.fn(),
      open
    },
    createReadStream: vi.fn()
  }
}))

function getHandler(channel: string) {
  return ipcHandle.mock.calls.find(([registeredChannel]) => registeredChannel === channel)?.[1]
}

describe('pdfProtocol handlers', () => {
  beforeEach(() => {
    vi.resetModules()
    ipcHandle.mockReset()
    showOpenDialog.mockReset()
    getPath
      .mockReset()
      .mockImplementation((name: string) =>
        name === 'documents' ? '/home/u/Documents' : '/app/userData'
      )
    setItem.mockReset().mockResolvedValue(undefined)
    read.mockReset().mockResolvedValue({})
    existsSync.mockReset().mockReturnValue(true)
    stat.mockReset().mockResolvedValue({ size: 512, mtimeMs: 1700000000000 })
    open.mockReset().mockImplementation(async () => ({
      fd: 7,
      stat,
      read: readPdfHead,
      close
    }))
    close.mockReset().mockResolvedValue(undefined)
    readPdfHead.mockReset().mockImplementation(async (buffer: Buffer) => {
      Buffer.from('%PDF-1.7').copy(buffer)
      return { bytesRead: 8 }
    })
    hasTrustedIpcSender.mockReset().mockReturnValue(true)
  })

  it('blocks getPdfStreamUrl when file path is not allowlisted', async () => {
    // Dynamic import of the shim AFTER vi.resetModules() so we share the same
    // log-buffer instance as the handler we'll register below. A static import
    // at the top of the file would capture the pre-reset instance and miss
    // any entries the handler writes.
    const { getRecentElectronLogs } = await import('../../../core/logger.js')
    const lengthBefore = getRecentElectronLogs().length
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.GET_PDF_STREAM_URL)
    const result = await handler?.({ sender: {} }, '/outside/secret.pdf')

    expect(result).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Pdf not in allowlist' }
    })
    // Security warning is routed through the shared Logger (dev only console
    // output, always buffered). Verify the buffer grew with the warning.
    const logs = getRecentElectronLogs()
    const last = logs[logs.length - 1]
    expect(logs.length).toBe(lengthBefore + 1)
    expect(last?.message).toContain('Unauthoriz')
    expect(last?.message).toContain(path.join('outside', 'secret.pdf'))
  })

  it('allowlists selected PDF and returns stream URL payload', async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: ['/outside/document.pdf']
    })
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.SELECT_PDF)
    const result = await handler?.({ sender: {} }, {})

    expect(setItem).toHaveBeenCalledWith(path.normalize('/outside/document.pdf'), {
      allowed: true,
      size: 512,
      mtimeMs: 1700000000000
    })
    expect(result?.data.path).toBe('/outside/document.pdf')
    expect(result?.data.streamUrl).toContain('local-pdf://')
  })

  it('keeps the permission of a live PDF when an idle entry expires', async () => {
    // The registry stores the case-preserved path while the allowlist is keyed
    // by its lower-cased form on Windows. Comparing the two representations
    // directly made every live entry look dead, so the cleanup dropped the
    // permission of a document that was still open.
    const HOUR = 60 * 60 * 1000
    const CLEANUP_TICK = 10 * 60 * 1000
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(0))
      const { registerPdfProtocolHandlers, startPdfCleanupInterval } =
        await import('../../../features/pdf/pdfProtocol.js')
      registerPdfProtocolHandlers()
      const select = getHandler(APP_CONFIG.IPC_CHANNELS.SELECT_PDF)
      const stream = getHandler(APP_CONFIG.IPC_CHANNELS.GET_PDF_STREAM_URL)

      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/Outside/Stale.pdf'] })
      await select?.({ sender: {} }, {})

      // A day later: the first document is idle past the 24 h ceiling, the
      // second one was just opened.
      vi.setSystemTime(new Date(23 * HOUR))
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/Outside/Live.PDF'] })
      await select?.({ sender: {} }, {})

      vi.setSystemTime(new Date(25 * HOUR))
      startPdfCleanupInterval()
      await vi.advanceTimersByTimeAsync(CLEANUP_TICK)

      const live = await stream?.({ sender: {} }, '/Outside/Live.PDF')
      expect(live?.ok).toBe(true)

      const stale = await stream?.({ sender: {} }, '/Outside/Stale.pdf')
      expect(stale).toEqual({
        ok: false,
        error: { code: 'unauthorized', message: 'Pdf not in allowlist' }
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('accepts a valid PDF with a UTF-8 BOM before the header', async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: ['/outside/bom.pdf']
    })
    readPdfHead.mockImplementationOnce(async (buffer: Buffer) => {
      const bom = Buffer.from([0xef, 0xbb, 0xbf])
      bom.copy(buffer)
      Buffer.from('%PDF-1.7').copy(buffer, bom.length)
      return { bytesRead: bom.length + 8 }
    })
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.SELECT_PDF)
    const result = await handler?.({ sender: {} }, {})

    expect(result?.data.path).toBe('/outside/bom.pdf')
    expect(result?.data.streamUrl).toContain('local-pdf://')
  })

  it('refuses a .pdf file that does not start with a PDF header', async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: ['/outside/document.pdf']
    })
    readPdfHead.mockImplementationOnce(async (buffer: Buffer) => {
      Buffer.from('not a pdf').copy(buffer)
      return { bytesRead: 9 }
    })
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.SELECT_PDF)
    const result = await handler?.({ sender: {} }, {})

    expect(result).toEqual({
      ok: false,
      error: { code: 'invalid_input', message: 'Not a PDF file' }
    })
    expect(setItem).not.toHaveBeenCalled()
  })

  it('invalidates a persistent permission when the file identity changed', async () => {
    const normalized = path.normalize('/outside/document.pdf')
    read.mockResolvedValue({
      [normalized]: { allowed: true, size: 512, mtimeMs: 100 }
    })
    stat.mockResolvedValue({ size: 512, mtimeMs: 200 })
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.GET_PDF_STREAM_URL)
    const result = await handler?.({ sender: {} }, normalized)

    expect(result).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Pdf not in allowlist' }
    })
  })

  it('does not trust legacy boolean allowlist entries', async () => {
    const normalized = path.normalize('/outside/legacy.pdf')
    read.mockResolvedValue({ [normalized]: true })
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const handler = getHandler(APP_CONFIG.IPC_CHANNELS.GET_PDF_STREAM_URL)
    const result = await handler?.({ sender: {} }, normalized)

    expect(result).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Pdf not in allowlist' }
    })
  })

  // NOTE: the "picker opens in Documents, then reopens where it last was"
  // behaviour is asserted once, in pdfProtocolHandler.test.ts
  // ("starts in the documents directory and reopens the last used one").
  // It drove the same rememberDialogDirectory branch from both files.

  it('returns null for untrusted IPC senders', async () => {
    hasTrustedIpcSender.mockReturnValue(false)
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const selectHandler = getHandler(APP_CONFIG.IPC_CHANNELS.SELECT_PDF)
    const getUrlHandler = getHandler(APP_CONFIG.IPC_CHANNELS.GET_PDF_STREAM_URL)
    const registerHandler = getHandler(APP_CONFIG.IPC_CHANNELS.PDF_REGISTER_PATH)

    expect(await selectHandler?.({ sender: {} }, {})).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Not authorized' }
    })
    expect(await getUrlHandler?.({ sender: {} }, '/x/y.pdf')).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Not authorized' }
    })
    expect(await registerHandler?.({ sender: {} }, '/x/y.pdf')).toEqual({
      ok: false,
      error: { code: 'unauthorized', message: 'Not authorized' }
    })
  })

  it('register path grants session-only access without a permanent allowlist entry', async () => {
    const { registerPdfProtocolHandlers } = await import('../../../features/pdf/pdfProtocol.js')
    registerPdfProtocolHandlers()

    const registerHandler = getHandler(APP_CONFIG.IPC_CHANNELS.PDF_REGISTER_PATH)
    const result = await registerHandler?.({ sender: {} }, '/outside/dropped.pdf')

    // SECURITY: A renderer-supplied path (drag/drop, shell open, resume) is
    // enough for this session but must not survive a restart as a permission.
    expect(setItem).not.toHaveBeenCalled()
    expect(result?.data.path).toBe(path.normalize('/outside/dropped.pdf'))
    expect(result?.data.streamUrl).toContain('local-pdf://')

    const getUrlHandler = getHandler(APP_CONFIG.IPC_CHANNELS.GET_PDF_STREAM_URL)
    const stream = await getUrlHandler?.({ sender: {} }, path.normalize('/outside/dropped.pdf'))
    expect(stream?.data.streamUrl).toContain('local-pdf://')
  })
})
