import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  windows: [] as unknown[],
  flushCalls: 0,
  // The fake class is built inside the hoisted factory; the test casts it here.
  FakeWebContents: null as any
}))

vi.mock('electron', () => {
  type Listener = (...args: unknown[]) => void

  class FakeWebContents {
    private readonly listeners = new Map<string, Listener[]>()
    url = ''
    destroyed = false
    lastScript = ''
    setUserAgent = () => {}

    on(event: string, listener: Listener): void {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    }

    once(event: string, listener: Listener): void {
      this.on(event, listener)
    }

    removeListener(event: string, listener: Listener): void {
      this.listeners.set(
        event,
        (this.listeners.get(event) ?? []).filter((entry) => entry !== listener)
      )
    }

    emit(event: string, ...args: unknown[]): void {
      for (const listener of this.listeners.get(event) ?? []) listener(...args)
    }

    loadURL(url: string): Promise<void> {
      this.url = url
      queueMicrotask(() => this.emit('dom-ready'))
      return Promise.resolve()
    }

    getURL(): string {
      return this.url
    }

    isDestroyed(): boolean {
      return this.destroyed
    }

    executeJavaScriptInIsolatedWorld(
      _worldId: number,
      scripts: { code: string }[]
    ): Promise<unknown> {
      this.lastScript = scripts[0]?.code ?? ''
      return Promise.resolve({
        written: 1,
        failed: 0,
        changed: true,
        rolledBack: false,
        rollbackFailed: false
      })
    }
  }

  class FakeBrowserWindow {
    static getFocusedWindow(): null {
      return null
    }

    static getAllWindows(): unknown[] {
      return []
    }

    readonly webContents = new FakeWebContents()
    destroyed = false
    readonly options: unknown

    constructor(options: unknown) {
      this.options = options
      state.windows.push(this)
    }

    isDestroyed(): boolean {
      return this.destroyed
    }

    destroy(): void {
      this.destroyed = true
      this.webContents.destroyed = true
      this.webContents.emit('destroyed')
    }
  }

  state.FakeWebContents = FakeWebContents

  return {
    BrowserWindow: FakeBrowserWindow,
    session: {
      fromPartition: () => ({
        flushStorageData: async () => {
          state.flushCalls += 1
        }
      })
    }
  }
})

vi.mock('../../../app/window/sessions.js', () => ({
  setupAiSession: vi.fn()
}))

vi.mock('../../../app/window/remoteContentSecurity.js', () => ({
  applyRemoteContentSecurity: vi.fn()
}))

vi.mock('../../../features/ai/aiManager.js', () => ({
  CHROME_USER_AGENT: 'test-agent'
}))

import { importSiteSessionStorage } from '../../../features/web-session/siteSessionStorage.js'

interface FakeWindow {
  webContents: {
    lastScript: string
    url: string
  }
  options: unknown
  destroyed: boolean
}

function lastWindow(): FakeWindow {
  return state.windows[state.windows.length - 1] as FakeWindow
}

describe('site session storage import', () => {
  beforeEach(() => {
    state.windows = []
    state.flushCalls = 0
  })

  it('writes the entries through the hidden origin window', async () => {
    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    expect(result).toEqual({ written: 1, failed: 0 })
    expect(state.flushCalls).toBe(1)
    const window = lastWindow()
    expect(window.options).toMatchObject({
      show: false,
      webPreferences: { partition: 'persist:ai_deepseek' }
    })
    expect(window.webContents.lastScript).toContain('userToken')
    expect(window.webContents.lastScript).toContain('test-token')
    expect(window.destroyed).toBe(true)
  })

  it('refuses a plain-http origin', async () => {
    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'http://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    expect(result).toEqual({ written: 0, failed: 1, error: 'invalid_origin' })
    expect(state.windows).toHaveLength(0)
  })

  it('refuses to write when the hidden page navigated to another origin', async () => {
    const loadSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'loadURL')
      .mockImplementation(function (this: any, ..._args: unknown[]) {
        this.url = 'https://evil.example/'
        queueMicrotask(() => this.emit('dom-ready'))
        return Promise.resolve()
      })

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    loadSpy.mockRestore()
    expect(result.written).toBe(0)
    expect(result.failed).toBe(1)
    expect(result.error).toBe('origin_changed')
  })

  it('blocks a navigation to another origin while the write window is open', async () => {
    const navigation = { defaultPrevented: false, preventDefault: () => {} }
    navigation.preventDefault = () => {
      navigation.defaultPrevented = true
    }
    const loadSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'loadURL')
      .mockImplementation(function (this: any, ..._args: unknown[]) {
        this.url = 'https://chat.deepseek.com/'
        this.emit('will-navigate', navigation, 'https://evil.example/')
        queueMicrotask(() => this.emit('dom-ready'))
        return Promise.resolve()
      })

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    loadSpy.mockRestore()
    expect(navigation.defaultPrevented).toBe(true)
    expect(result.written).toBe(1)
  })

  it('catches a main-frame failure after a subframe failure', async () => {
    const loadSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'loadURL')
      .mockImplementation(function (this: any, ..._args: unknown[]) {
        this.url = 'https://chat.deepseek.com/'
        queueMicrotask(() => {
          this.emit('did-fail-load', {}, -1, 'subframe failed', '', false)
          this.emit('did-fail-load', {}, -2, 'main frame failed', '', true)
        })
        return Promise.resolve()
      })

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    loadSpy.mockRestore()
    expect(result.written).toBe(0)
    expect(result.failed).toBe(1)
    expect(result.error).toBe('load_failed')
  })

  it('closes the hidden window and reports a load timeout', async () => {
    vi.useFakeTimers()
    const loadSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'loadURL')
      .mockImplementation(function (this: any, ..._args: unknown[]) {
        this.url = 'https://chat.deepseek.com/'
        return new Promise<void>(() => {})
      })

    const pending = importSiteSessionStorage('persist:ai_deepseek', 'https://chat.deepseek.com', [
      { key: 'userToken', value: 'test-token' }
    ])
    await vi.advanceTimersByTimeAsync(15_000)
    const result = await pending

    loadSpy.mockRestore()
    vi.useRealTimers()
    expect(result.written).toBe(0)
    expect(result.failed).toBe(1)
    expect(result.error).toBe('load_timeout')
    expect(result.uncertain).toBeUndefined()
    expect(lastWindow().destroyed).toBe(true)
  })

  it('marks a write timeout as uncertain and destroys the window', async () => {
    vi.useFakeTimers()
    const executeSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'executeJavaScriptInIsolatedWorld')
      .mockImplementation(() => new Promise(() => {}))

    const pending = importSiteSessionStorage('persist:ai_deepseek', 'https://chat.deepseek.com', [
      { key: 'userToken', value: 'test-token' }
    ])
    await vi.advanceTimersByTimeAsync(5_000)
    const result = await pending

    executeSpy.mockRestore()
    vi.useRealTimers()
    expect(result).toMatchObject({
      written: 0,
      failed: 1,
      uncertain: true,
      error: 'write_timeout'
    })
    expect(lastWindow().destroyed).toBe(true)
  })

  it('marks a renderer error during the write as uncertain', async () => {
    const executeSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'executeJavaScriptInIsolatedWorld')
      .mockRejectedValue(new Error('renderer_gone'))

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    executeSpy.mockRestore()
    expect(result).toMatchObject({ written: 0, failed: 1, uncertain: true, error: 'renderer_gone' })
    expect(lastWindow().destroyed).toBe(true)
  })

  it('treats an unreadable script result as uncertain, not as a clean failure', async () => {
    const executeSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'executeJavaScriptInIsolatedWorld')
      .mockResolvedValue('not-an-object')

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    executeSpy.mockRestore()
    expect(result).toMatchObject({ written: 0, failed: 1, uncertain: true, error: 'write_failed' })
  })

  it('keeps a verified rollback as a clean failure', async () => {
    const executeSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'executeJavaScriptInIsolatedWorld')
      .mockResolvedValue({
        written: 0,
        failed: 1,
        changed: true,
        rolledBack: true,
        rollbackFailed: false,
        error: 'write_failed'
      })

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    executeSpy.mockRestore()
    expect(result).toMatchObject({
      written: 0,
      failed: 1,
      rolledBack: true,
      error: 'write_failed'
    })
    expect(result.uncertain).toBeUndefined()
  })

  it('marks a failed rollback as uncertain', async () => {
    const executeSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'executeJavaScriptInIsolatedWorld')
      .mockResolvedValue({
        written: 0,
        failed: 1,
        changed: true,
        rolledBack: false,
        rollbackFailed: true,
        error: 'write_failed'
      })

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    executeSpy.mockRestore()
    expect(result).toMatchObject({
      written: 0,
      failed: 1,
      rollbackFailed: true,
      uncertain: true,
      error: 'write_failed'
    })
  })

  it('still destroys the window when listener cleanup throws', async () => {
    const removeSpy = vi
      .spyOn(state.FakeWebContents.prototype, 'removeListener')
      .mockImplementation(() => {
        throw new Error('destroyed')
      })

    const result = await importSiteSessionStorage(
      'persist:ai_deepseek',
      'https://chat.deepseek.com',
      [{ key: 'userToken', value: 'test-token' }]
    )

    removeSpy.mockRestore()
    expect(result).toEqual({ written: 1, failed: 0 })
    expect(lastWindow().destroyed).toBe(true)
  })
})
