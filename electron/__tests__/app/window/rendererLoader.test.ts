import { beforeEach, describe, expect, it, vi } from 'vitest'

const showErrorBox = vi.fn()

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: vi.fn(() => '/mock-app')
  },
  dialog: {
    showErrorBox
  }
}))

describe('window/rendererLoader', () => {
  async function loadProdModule() {
    vi.doMock('../../../app/window/environment', () => ({
      isDev: false,
      DEV_SERVER_URL: 'http://localhost:5173',
      DEV_SERVER_TIMEOUT_MS: 30000,
      DEV_SERVER_POLL_MS: 500,
      shouldOpenDevToolsOnStart: false
    }))
    return import('../../../app/window/rendererLoader.js')
  }

  beforeEach(() => {
    vi.resetModules()
    showErrorBox.mockReset()
    vi.unstubAllGlobals()
  })

  it('loads dev server URL when reachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
    const module = await import('../../../app/window/rendererLoader.js')
    const window = {
      loadURL: vi.fn().mockResolvedValue(undefined),
      loadFile: vi.fn(),
      setMenu: vi.fn(),
      webContents: {
        openDevTools: vi.fn(),
        session: {
          webRequest: {
            onHeadersReceived: vi.fn()
          }
        }
      }
    } as any

    await module.loadRenderer(window)

    expect(window.loadURL).toHaveBeenCalledWith('http://localhost:5173')
  })

  it('propagates a production load failure instead of leaving an empty window', async () => {
    const module = await loadProdModule()
    const window = {
      loadURL: vi.fn(),
      loadFile: vi.fn().mockRejectedValue(new Error('missing')),
      setMenu: vi.fn(),
      webContents: {
        openDevTools: vi.fn(),
        session: {
          webRequest: {
            onHeadersReceived: vi.fn()
          }
        }
      }
    } as any

    // The failure must reach `createWindow`, which destroys the window and lets
    // startup quit. Swallowing it produced a window that never painted, with the
    // app still running updater/cache work behind it.
    await expect(module.loadRenderer(window)).rejects.toThrow('missing')
    // The dialog belongs to `windowReveal`'s `did-fail-load`; showing a second
    // one here produced two modal boxes for a single failure.
    expect(showErrorBox).not.toHaveBeenCalled()
  })

  it('installs the CSP header rewrite only once per session', async () => {
    // window.webContents.session is the shared defaultSession, and
    // createWindow() runs again on macOS 'activate'. Registering per call added
    // another full header rewrite for every response.
    const module = await loadProdModule()

    const onHeadersReceived = vi.fn()
    const sharedSession = { webRequest: { onHeadersReceived } }
    const makeWindow = () =>
      ({
        loadURL: vi.fn(),
        loadFile: vi.fn().mockResolvedValue(undefined),
        setMenu: vi.fn(),
        webContents: { openDevTools: vi.fn(), session: sharedSession }
      }) as any

    await module.loadRenderer(makeWindow())
    await module.loadRenderer(makeWindow())
    await module.loadRenderer(makeWindow())

    expect(onHeadersReceived).toHaveBeenCalledTimes(1)
  })

  it('installs the CSP rewrite separately for distinct sessions', async () => {
    const module = await loadProdModule()

    const onHeadersA = vi.fn()
    const onHeadersB = vi.fn()
    const makeWindow = (session: unknown) =>
      ({
        loadURL: vi.fn(),
        loadFile: vi.fn().mockResolvedValue(undefined),
        setMenu: vi.fn(),
        webContents: { openDevTools: vi.fn(), session }
      }) as any

    await module.loadRenderer(makeWindow({ webRequest: { onHeadersReceived: onHeadersA } }))
    await module.loadRenderer(makeWindow({ webRequest: { onHeadersReceived: onHeadersB } }))

    expect(onHeadersA).toHaveBeenCalledTimes(1)
    expect(onHeadersB).toHaveBeenCalledTimes(1)
  })
})
