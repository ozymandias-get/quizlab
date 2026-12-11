import { IPC_CHANNELS } from '@shared-core/constants/ipcChannels'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const exposeInMainWorld = vi.fn()
const invoke = vi.fn()
const send = vi.fn()
const on = vi.fn()
const removeListener = vi.fn()
const { getPathForFile } = vi.hoisted(() => ({
  getPathForFile: vi.fn(() => 'C:\\docs\\file.pdf')
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld
  },
  ipcRenderer: {
    invoke,
    send,
    on,
    removeListener
  },
  webUtils: {
    getPathForFile
  }
}))

type ExposedApi = {
  clearAiModelData: (input: { id: string; partition?: string }) => Promise<boolean>
  copyImageToClipboard: (dataUrl: string, scope?: string) => Promise<boolean>
  notifyShellPdfReady: () => void
  automation: {
    generateAutoSendScript: (
      config: Record<string, unknown>,
      text: string,
      submit: boolean,
      append?: boolean
    ) => Promise<string | null>
  }
  getPathForFile: (file: File) => string
  siteSession: {
    list: () => Promise<unknown>
    setEnabled: (siteId: string, enabled: boolean) => Promise<unknown>
    clear: (siteId: string) => Promise<unknown>
    onChanged: (callback: (result: unknown) => void) => () => void
  }
}

describe('preload electronAPI', () => {
  beforeEach(() => {
    vi.resetModules()
    exposeInMainWorld.mockReset()
    invoke.mockReset()
    send.mockReset()
    on.mockReset()
    removeListener.mockReset()
    invoke.mockResolvedValue({ ok: true, data: 'ok-script' })
  })

  it('exposes electronAPI and forwards automation invoke args', async () => {
    await import('../../preload/index.js')

    expect(exposeInMainWorld).toHaveBeenCalledTimes(1)
    expect(exposeInMainWorld).toHaveBeenCalledWith('electronAPI', expect.any(Object))

    const api = exposeInMainWorld.mock.calls[0]?.[1] as ExposedApi
    const config = { input: '#prompt', button: '#send' }

    await api.automation.generateAutoSendScript(config, 'hello', false, true)
    await api.automation.generateAutoSendScript(config, 'hello-2', true)
    await api.clearAiModelData({ id: 'chatgpt', partition: 'persist:ai_chatgpt' })

    expect(invoke).toHaveBeenNthCalledWith(
      1,
      IPC_CHANNELS.GET_AUTOMATION_SCRIPTS,
      'generateAutoSendScript',
      config,
      'hello',
      false,
      true
    )
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      IPC_CHANNELS.GET_AUTOMATION_SCRIPTS,
      'generateAutoSendScript',
      config,
      'hello-2',
      true,
      false
    )
    expect(invoke).toHaveBeenNthCalledWith(3, IPC_CHANNELS.CLEAR_AI_MODEL_DATA, {
      id: 'chatgpt',
      partition: 'persist:ai_chatgpt'
    })
  })

  it('resolves a dropped file path through webUtils', async () => {
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as ExposedApi
    const file = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' })

    expect(api.getPathForFile(file)).toBe('C:\\docs\\file.pdf')
    expect(getPathForFile).toHaveBeenCalledWith(file)
  })

  it('exposes the site session surface as an allow-list', async () => {
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as ExposedApi

    await api.siteSession.list()
    await api.siteSession.setEnabled('chatgpt', true)
    await api.siteSession.clear('chatgpt')

    expect(invoke).toHaveBeenNthCalledWith(1, IPC_CHANNELS.SITE_SESSION_LIST)
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      IPC_CHANNELS.SITE_SESSION_SET_ENABLED,
      'chatgpt',
      true
    )
    expect(invoke).toHaveBeenNthCalledWith(3, IPC_CHANNELS.SITE_SESSION_CLEAR, 'chatgpt')
  })

  it('subscribes and unsubscribes site session change events', async () => {
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as ExposedApi
    const callback = vi.fn()

    const unsubscribe = api.siteSession.onChanged(callback)

    expect(on).toHaveBeenCalledWith(IPC_CHANNELS.SITE_SESSION_CHANGED, expect.any(Function))

    const handler = on.mock.calls.find(
      ([channel]) => channel === IPC_CHANNELS.SITE_SESSION_CHANGED
    )?.[1] as ((event: unknown, payload: unknown) => void) | undefined
    const payload = { views: [], extensionConnected: true, extensionVersionOk: true }
    handler?.({}, payload)
    expect(callback).toHaveBeenCalledWith(payload)

    unsubscribe()
    expect(removeListener).toHaveBeenCalledWith(IPC_CHANNELS.SITE_SESSION_CHANGED, handler)
  })

  it('rejects payloads exceeding the 512KB size limit', async () => {
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as Record<string, unknown>
    const automation = api.automation as Record<string, unknown>
    const config = { input: '#prompt', button: '#send' }

    // Create text that exceeds 512KB (524288 bytes)
    const oversized = 'x'.repeat(500_000)
    await expect(
      (automation.generateAutoSendScript as Function)(config, oversized, true)
    ).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('allows payloads within the size limit', async () => {
    invoke.mockResolvedValue({ ok: true, data: 'script-result' })
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as Record<string, unknown>
    const automation = api.automation as Record<string, unknown>
    const config = { input: '#prompt', button: '#send' }

    const result = await (automation.generateAutoSendScript as Function)(config, 'small text', true)
    expect(result).toBe('script-result')
    expect(invoke).toHaveBeenCalled()
  })

  it('allows large image payloads on COPY_IMAGE and preserves failure codes in unwrapIpcResult', async () => {
    invoke.mockResolvedValueOnce({ ok: true, data: true })
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as ExposedApi

    const largeDataUrl = `data:image/png;base64,${'A'.repeat(600_000)}`
    await expect(api.copyImageToClipboard(largeDataUrl, 'send-1')).resolves.toBe(true)
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.COPY_IMAGE, largeDataUrl, 'send-1')

    invoke.mockResolvedValueOnce({
      ok: false,
      error: { code: 'invalid_config', message: 'broken selector' }
    })
    await expect(
      api.automation.generateAutoSendScript({ input: '#a', button: '#b' }, 'hi', true)
    ).rejects.toMatchObject({
      message: 'broken selector',
      code: 'invalid_config'
    })
  })

  it('forwards one-way send channels via ipcRenderer.send and falls back to empty string on getPathForFile error', async () => {
    await import('../../preload/index.js')
    const api = exposeInMainWorld.mock.calls[0]?.[1] as ExposedApi

    api.notifyShellPdfReady()
    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.SHELL_PDF_READY)

    getPathForFile.mockImplementationOnce(() => {
      throw new Error('unsupported file')
    })
    const file = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' })
    expect(api.getPathForFile(file)).toBe('')
  })
})
