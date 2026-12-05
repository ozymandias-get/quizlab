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

    once(event: string, listener: Listener): void {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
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

    executeJavaScript(script: string): Promise<number> {
      this.lastScript = script
      return Promise.resolve(1)
    }
  }

  class FakeBrowserWindow {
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

  it('refuses an origin that is not a web address', async () => {
    const result = await importSiteSessionStorage('persist:ai_deepseek', 'not-a-url', [
      { key: 'userToken', value: 'test-token' }
    ])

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
})
