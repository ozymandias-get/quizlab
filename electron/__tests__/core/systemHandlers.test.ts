import { beforeEach, describe, expect, it, vi } from 'vitest'

import { APP_CONFIG } from '../../app/constants.js'

const ipcHandle = vi.fn()
const appQuit = vi.fn()
const shellOpenExternal = vi.fn()
const defaultSessionClearCache = vi.fn()
const partitionClearCache = vi.fn()
const partitionClearStorageData = vi.fn()
const fromPartition = vi.fn(() => ({
  clearCache: partitionClearCache,
  clearStorageData: partitionClearStorageData
}))
const fromId = vi.fn()
const getMainWindow = vi.fn()
const runCleanup = vi.hoisted(() => vi.fn(async () => undefined))
const runManualCleanup = vi.hoisted(() =>
  vi.fn(async () => ({
    filesDeleted: 0,
    bytesFreed: 0,
    errors: 0,
    duration: 0,
    removedDirectories: 0,
    missingDirectories: 0,
    blockedDirectories: 0,
    directoryErrors: 0,
    skippedPartitions: new Set<string>(),
    defaultSessionCleared: true
  }))
)

// Only `electron` is mocked here — the clipboard adapter under the handlers is
// the real one, so a write really travels through `ClipboardItem` and the
// adapter's FIFO queue. Hoisted with the mock factory so `FakeClipboardItem`
// is initialized before the adapter's `electron` import is resolved.
//
// `writeText` is the helper Electron 44 removed. It stays mocked only as a
// tripwire: nothing may write to the clipboard except the adapter.
const { clipboardWrite, clipboardWriteText, FakeClipboardItem } = vi.hoisted(() => {
  class FakeClipboardItem {
    constructor(public readonly items: Record<string, string>) {}
  }

  return {
    clipboardWrite: vi.fn((_items: FakeClipboardItem[]) => Promise.resolve()),
    clipboardWriteText: vi.fn((_text: string) => Promise.resolve()),
    FakeClipboardItem
  }
})

vi.mock('electron', () => ({
  ipcMain: {
    handle: ipcHandle,
    on: vi.fn()
  },
  app: {
    quit: appQuit,
    getPath: vi.fn(() => '/mock-user-data')
  },
  shell: {
    openExternal: shellOpenExternal
  },
  webContents: {
    fromId
  },
  session: {
    defaultSession: {
      clearCache: defaultSessionClearCache
    },
    fromPartition
  },
  clipboard: {
    write: clipboardWrite,
    writeText: clipboardWriteText
  },
  ClipboardItem: FakeClipboardItem
}))

vi.mock('../../features/ai/aiManager', () => ({
  AI_REGISTRY: {
    chatgpt: { partition: 'persist:ai_chatgpt' }
  },
  INACTIVE_PLATFORMS: {
    legacy: { partition: 'persist:legacy' }
  }
}))

vi.mock('../../app/windowManager', () => ({
  getMainWindow
}))

vi.mock('../../core/appCleanup', () => ({ runCleanup }))

vi.mock('../../core/cacheCleanup/index.js', () => ({
  getCacheInfo: vi.fn(async () => ({ breakdown: { total: 0 }, lastCleanup: null, isIdle: false })),
  runManualCleanup: (...args: unknown[]) =>
    (runManualCleanup as (...a: unknown[]) => unknown)(...args)
}))

describe('systemHandlers', () => {
  // trustedSender doubles as both the IPC event.sender (a WebContents-like
  // object) and mainWindow.webContents, so it must answer isDestroyed() for
  // the trusted-sender check.
  let trustedSender: {
    id: string
    isDestroyed?: () => boolean
    getURL?: () => string
  }

  beforeEach(() => {
    vi.resetModules()
    ipcHandle.mockReset()
    appQuit.mockReset()
    shellOpenExternal.mockReset()
    clipboardWrite.mockReset()
    clipboardWrite.mockResolvedValue(undefined)
    clipboardWriteText.mockReset()
    defaultSessionClearCache.mockReset()
    partitionClearCache.mockReset()
    partitionClearStorageData.mockReset()
    fromPartition.mockClear()
    fromId.mockReset()
    getMainWindow.mockReset()
    runCleanup.mockClear()
    runManualCleanup.mockClear()
    trustedSender = {
      id: 'trusted',
      isDestroyed: vi.fn(() => false),
      getURL: vi.fn(() => 'http://localhost:5173')
    }
  })

  it('registers handlers only once per module instance', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')

    registerSystemHandlers()
    const firstCallCount = ipcHandle.mock.calls.length
    registerSystemHandlers()

    expect(ipcHandle).toHaveBeenCalledTimes(firstCallCount)
    // The exact channel set is the gate. Asserting the *absence* of one
    // migration-era channel name could not fail if a different webview-id
    // addressed paste channel were added; asserting the whole list can.
    expect(ipcHandle.mock.calls.map(([channel]) => channel).sort()).toEqual([
      APP_CONFIG.IPC_CHANNELS.APP_FLUSH_COMPLETE,
      APP_CONFIG.IPC_CHANNELS.APP_QUIT,
      APP_CONFIG.IPC_CHANNELS.CACHE_INFO,
      APP_CONFIG.IPC_CHANNELS.CLEAR_AI_MODEL_DATA,
      APP_CONFIG.IPC_CHANNELS.CLEAR_CACHE,
      APP_CONFIG.IPC_CHANNELS.COPY_TEXT,
      APP_CONFIG.IPC_CHANNELS.OPEN_EXTERNAL
    ])
  })

  it('blocks quit requests from non-main-window senders', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const quitHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.APP_QUIT
    )?.[1]

    await quitHandler?.({ sender: { id: 'attacker' } })

    expect(appQuit).not.toHaveBeenCalled()
  })

  it('does not let a non-main-window sender complete a pending flush', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    const { waitForQuitFlush } = await import('../../app/quitFlushGate.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })
    registerSystemHandlers()
    const flushHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.APP_FLUSH_COMPLETE
    )?.[1]

    const gateWindow = { isDestroyed: () => false, webContents: { send: vi.fn() } }
    let settled = false
    const pending = waitForQuitFlush(gateWindow as never).then((saved) => {
      settled = true
      return saved
    })
    const requestId = gateWindow.webContents.send.mock.calls[0][1] as number

    await flushHandler?.({ sender: { id: 'attacker' } }, true, requestId)
    await Promise.resolve()
    expect(settled).toBe(false)

    await flushHandler?.({ sender: trustedSender }, true, requestId)
    await expect(pending).resolves.toBe(true)
  })

  it('rejects a flush answer that carries no request id', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    const { waitForQuitFlush } = await import('../../app/quitFlushGate.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })
    registerSystemHandlers()
    const flushHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.APP_FLUSH_COMPLETE
    )?.[1]

    const gateWindow = { isDestroyed: () => false, webContents: { send: vi.fn() } }
    let settled = false
    const pending = waitForQuitFlush(gateWindow as never).then((saved) => {
      settled = true
      return saved
    })

    await flushHandler?.({ sender: trustedSender }, true)
    await Promise.resolve()
    expect(settled).toBe(false)

    const requestId = gateWindow.webContents.send.mock.calls[0][1] as number
    await flushHandler?.({ sender: trustedSender }, true, requestId)
    await expect(pending).resolves.toBe(true)
  })

  it('leaves cleanup to before-quit so a cancelled quit cannot tear the app down', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const quitHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.APP_QUIT
    )?.[1]

    await quitHandler?.({ sender: trustedSender })
    await vi.waitFor(() => expect(appQuit).toHaveBeenCalledTimes(1))

    expect(runCleanup).not.toHaveBeenCalled()
  })

  it('opens external URLs only for trusted senders and valid protocols', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const openExternalHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.OPEN_EXTERNAL
    )?.[1]

    await expect(
      openExternalHandler?.({ sender: trustedSender }, 'https://example.com')
    ).resolves.toEqual({ ok: true, data: true })
    await expect(
      openExternalHandler?.({ sender: trustedSender }, 'file:///secret')
    ).resolves.toEqual({ ok: true, data: false })
    await expect(
      openExternalHandler?.({ sender: { id: 'attacker' } }, 'https://example.com')
    ).resolves.toEqual({ ok: true, data: false })

    expect(shellOpenExternal).toHaveBeenCalledTimes(1)
    expect(shellOpenExternal).toHaveBeenCalledWith('https://example.com/')
  })

  it('clears storage for a registered AI model partition', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const clearModelDataHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_AI_MODEL_DATA
    )?.[1]

    await expect(
      clearModelDataHandler?.({ sender: trustedSender }, { id: 'chatgpt' })
    ).resolves.toEqual({ ok: true, data: true })

    expect(fromPartition).toHaveBeenCalledWith('persist:ai_chatgpt')
    expect(partitionClearCache).toHaveBeenCalledTimes(1)
    expect(partitionClearStorageData).toHaveBeenCalledWith({
      storages: expect.arrayContaining(['cookies', 'localstorage', 'indexdb'])
    })
  })

  it('rejects AI model data clear requests for unsafe partitions', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const clearModelDataHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_AI_MODEL_DATA
    )?.[1]

    await expect(
      clearModelDataHandler?.(
        { sender: trustedSender },
        { id: 'custom_unsafe', partition: 'persist:../../bad' }
      )
    ).resolves.toEqual({ ok: true, data: false })

    expect(fromPartition).not.toHaveBeenCalled()
  })

  it('keeps the trusted-sender gate on platform data reset', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({ isDestroyed: () => false, webContents: trustedSender })
    registerSystemHandlers()
    const handler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_AI_MODEL_DATA
    )?.[1]

    await expect(handler?.({ sender: { id: 'attacker' } }, { id: 'chatgpt' })).resolves.toEqual({
      ok: true,
      data: false
    })
    expect(fromPartition).not.toHaveBeenCalled()
  })

  it('clears the HTTP cache and safe cache directories without touching storage data', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({ isDestroyed: () => false, webContents: trustedSender })
    registerSystemHandlers()
    const handler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_CACHE
    )?.[1]

    await expect(handler?.({ sender: trustedSender })).resolves.toEqual({
      ok: true,
      data: {
        status: 'success',
        filesDeleted: 0,
        bytesFreed: 0,
        errors: 0,
        skippedPartitions: 0,
        defaultSessionCleared: true
      }
    })

    expect(runManualCleanup).toHaveBeenCalledTimes(1)
    // serviceworkers/cachestorage are no longer part of standard cleanup.
    expect(partitionClearStorageData).not.toHaveBeenCalled()
  })

  it('reports a partial cleanup instead of a full success', async () => {
    runManualCleanup.mockResolvedValueOnce({
      filesDeleted: 2,
      bytesFreed: 20,
      errors: 1,
      duration: 4,
      removedDirectories: 1,
      missingDirectories: 0,
      blockedDirectories: 2,
      directoryErrors: 0,
      skippedPartitions: new Set<string>(),
      defaultSessionCleared: true
    })
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({ isDestroyed: () => false, webContents: trustedSender })
    registerSystemHandlers()
    const handler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_CACHE
    )?.[1]

    await expect(handler?.({ sender: trustedSender })).resolves.toMatchObject({
      ok: true,
      data: { status: 'partial', filesDeleted: 2, errors: 3 }
    })
  })

  it('reports a default session clear failure without work as failed', async () => {
    runManualCleanup.mockResolvedValueOnce({
      filesDeleted: 0,
      bytesFreed: 0,
      errors: 0,
      duration: 2,
      removedDirectories: 0,
      missingDirectories: 3,
      blockedDirectories: 0,
      directoryErrors: 0,
      skippedPartitions: new Set<string>(),
      defaultSessionCleared: false
    })
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({ isDestroyed: () => false, webContents: trustedSender })
    registerSystemHandlers()
    const handler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_CACHE
    )?.[1]

    await expect(handler?.({ sender: trustedSender })).resolves.toMatchObject({
      ok: true,
      data: { status: 'failed', errors: 1, defaultSessionCleared: false }
    })
  })

  it('reports a default session clear failure with real work as partial', async () => {
    runManualCleanup.mockResolvedValueOnce({
      filesDeleted: 0,
      bytesFreed: 0,
      errors: 0,
      duration: 2,
      removedDirectories: 1,
      missingDirectories: 2,
      blockedDirectories: 0,
      directoryErrors: 0,
      skippedPartitions: new Set<string>(),
      defaultSessionCleared: false
    })
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({ isDestroyed: () => false, webContents: trustedSender })
    registerSystemHandlers()
    const handler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.CLEAR_CACHE
    )?.[1]

    await expect(handler?.({ sender: trustedSender })).resolves.toMatchObject({
      ok: true,
      data: { status: 'partial', errors: 1, defaultSessionCleared: false }
    })
  })

  it('copies sanitized text through the clipboard adapter', async () => {
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const copyTextHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.COPY_TEXT
    )?.[1]

    // sanitizeClipboardText strips the escape sequence before the write.
    await expect(copyTextHandler?.({ sender: trustedSender }, 'he\x1b[31mllo')).resolves.toEqual({
      ok: true,
      data: true
    })

    expect(clipboardWriteText).not.toHaveBeenCalled()
    expect(clipboardWrite.mock.calls[0][0]).toEqual([{ items: { 'text/plain': 'hello' } }])
  })

  it('reports failure when the clipboard write rejects', async () => {
    clipboardWrite.mockRejectedValue(new Error('clipboard locked'))
    const { registerSystemHandlers } = await import('../../core/systemHandlers/systemHandlers.js')
    getMainWindow.mockReturnValue({
      isDestroyed: vi.fn(() => false),
      webContents: trustedSender
    })

    registerSystemHandlers()
    const copyTextHandler = ipcHandle.mock.calls.find(
      ([channel]) => channel === APP_CONFIG.IPC_CHANNELS.COPY_TEXT
    )?.[1]

    await expect(copyTextHandler?.({ sender: trustedSender }, 'hello')).resolves.toEqual({
      ok: true,
      data: false
    })
  })
})
