import type { AiContentController } from '@shared-core/types/aiContent'

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockSendImage = vi.fn()
const mockSendText = vi.fn()
const mockSendBulk = vi.fn()
const mockCancelOngoing = vi.fn()
const mockUseAiSender = vi.fn()
const mockWaitForContentReady = vi.fn(async () => true)

vi.mock('@features/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@features/ai')>()),
  useAiSender: () => mockUseAiSender()
}))

vi.mock('@app/providers/ai/aiContentSendReadiness', () => ({
  waitForContentReadyForSend: () => mockWaitForContentReady()
}))

import { useAiMessaging } from '@app/providers/ai/useAiMessaging'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

interface ActiveTab {
  id: string
  modelId: string
}

function renderMessaging(
  currentAI = 'chatgpt',
  activeTab: ActiveTab = { id: 'tab-1', modelId: 'chatgpt' }
) {
  const getContentController = vi.fn(() => null as AiContentController | null)
  const showWarning = vi.fn()
  const openAiWorkspace = vi.fn()

  const { result } = renderHook(() =>
    useAiMessaging({
      getContentController,
      getActiveTab: () => activeTab,
      currentAI,
      activeTabId: activeTab.id,
      autoSend: false,
      aiRegistry: {},
      showWarning,
      openAiWorkspace
    })
  )
  return {
    result,
    showWarning,
    openAiWorkspace,
    getContentController
  }
}

beforeEach(() => {
  mockUseAiSender.mockReturnValue({
    sendTextToAI: mockSendText,
    sendImageToAI: mockSendImage,
    sendBulkToAI: mockSendBulk,
    cancelOngoing: mockCancelOngoing
  })
  mockSendImage.mockReset()
  mockSendText.mockReset()
  mockSendBulk.mockReset()
  mockCancelOngoing.mockReset()
  mockWaitForContentReady.mockReset().mockResolvedValue(true)
})

describe('useAiMessaging — web content sends', () => {
  it('sends text through the managed content pipeline', async () => {
    mockSendText.mockResolvedValue({ success: true, mode: 'auto_click' })
    const { result, openAiWorkspace } = renderMessaging()

    await act(async () => {
      await result.current.sendTextToAI('hello')
    })

    expect(openAiWorkspace).toHaveBeenCalledWith('chatgpt')
    expect(mockSendText).toHaveBeenCalledWith('hello', undefined)
  })

  it('sends an image through the managed content pipeline', async () => {
    mockSendImage.mockResolvedValue({ success: true, mode: 'auto_click' })
    const { result } = renderMessaging()

    await act(async () => {
      await result.current.sendImageToAI(PNG)
    })

    expect(mockSendImage).toHaveBeenCalledWith(PNG, undefined)
  })

  it('sends a bulk image set through the managed content pipeline', async () => {
    mockSendBulk.mockResolvedValue({ success: true, mode: 'auto_click' })
    const { result } = renderMessaging()

    await act(async () => {
      await result.current.sendBulkToAI?.([PNG, PNG])
    })

    expect(mockSendBulk).toHaveBeenCalledWith([PNG, PNG], undefined)
  })

  it('reports bulk_not_supported when the pipeline has no bulk sender', async () => {
    mockUseAiSender.mockReturnValue({
      sendTextToAI: mockSendText,
      sendImageToAI: mockSendImage,
      cancelOngoing: mockCancelOngoing
    })
    const { result } = renderMessaging()

    let outcome: Awaited<ReturnType<typeof result.current.sendBulkToAI>> | undefined
    await act(async () => {
      outcome = await result.current.sendBulkToAI?.([PNG, PNG])
    })

    expect(outcome).toEqual({ success: false, error: 'bulk_not_supported' })
  })

  it('refuses to send when the content never becomes ready', async () => {
    mockWaitForContentReady.mockResolvedValue(false)
    const { result, showWarning } = renderMessaging()

    let outcome: Awaited<ReturnType<typeof result.current.sendTextToAI>> | undefined
    await act(async () => {
      outcome = await result.current.sendTextToAI('hello')
    })

    expect(outcome).toEqual({ success: false, error: 'webview_not_ready' })
    expect(showWarning).toHaveBeenCalledWith('error_webview_not_ready')
    expect(mockSendText).not.toHaveBeenCalled()
  })

  it('keeps success silent', async () => {
    mockSendText.mockResolvedValue({ success: true, mode: 'auto_click' })
    const { result, showWarning } = renderMessaging()

    await act(async () => {
      await result.current.sendTextToAI('hello')
    })

    expect(showWarning).not.toHaveBeenCalled()
  })

  it('warns when the content send failed', async () => {
    mockSendText.mockResolvedValue({ success: false, error: 'paste_failed' })
    const { result, showWarning } = renderMessaging()

    await act(async () => {
      await result.current.sendTextToAI('hello')
    })

    expect(showWarning).toHaveBeenCalledWith(expect.stringMatching(/paste_failed/))
  })

  it('does not warn for a user cancellation', async () => {
    mockSendText.mockResolvedValue({ success: false, error: 'cancelled' })
    const { result, showWarning } = renderMessaging()

    await act(async () => {
      await result.current.sendTextToAI('hello')
    })

    expect(showWarning).not.toHaveBeenCalled()
  })

  it('exposes the cancel action of the send pipeline', () => {
    const { result } = renderMessaging()
    result.current.cancelOngoing()
    expect(mockCancelOngoing).toHaveBeenCalledTimes(1)
  })
})

/**
 * ## İçerik hazırlığı ölçümü
 *
 * `waitForContentReady` beklemesi `useAiSender`'ın `requestStartedAt`'inden
 * önce bittiği için `queueWaitMs` ve `totalMs` içinde görünmüyordu: webview'in
 * açılması/yüklenmesi için geçen gerçek süre ölçümsüz kalıyordu. Artık ayrı bir
 * metrik olarak sonuca işlenir (ek IPC/log veya içerik verisi yok).
 */
describe('useAiMessaging — content readiness measurement', () => {
  it('records how long the content took to become ready', async () => {
    mockSendText.mockResolvedValue({
      success: true,
      diagnostics: { timings: { queueWaitMs: 0, configResolveMs: 0, totalMs: 1 } }
    })
    const { result } = renderMessaging()

    let outcome: Awaited<ReturnType<typeof result.current.sendTextToAI>> | undefined
    await act(async () => {
      outcome = await result.current.sendTextToAI('hello')
    })

    const outcomeWithTimings = outcome as unknown as {
      diagnostics: { timings: Record<string, number> }
    }
    const timings = outcomeWithTimings.diagnostics.timings
    expect(typeof timings.contentReadyMs).toBe('number')
    expect(timings.contentReadyMs).toBeGreaterThanOrEqual(0)
    // Uçtan uca süre içerik hazırlığını da kapsar; toplanmaz, ikisi ayrı alandır.
    expect(typeof timings.endToEndMs).toBe('number')
    expect(timings.endToEndMs).toBeGreaterThanOrEqual(timings.contentReadyMs)
  })

  it('measures end-to-end time across readiness and the send result', async () => {
    mockSendText.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
      return {
        success: true,
        diagnostics: { timings: { queueWaitMs: 0, configResolveMs: 0, totalMs: 1 } }
      }
    })
    const { result } = renderMessaging()

    let outcome: Awaited<ReturnType<typeof result.current.sendTextToAI>> | undefined
    await act(async () => {
      outcome = await result.current.sendTextToAI('hello')
    })

    const outcomeWithTimings = outcome as unknown as {
      diagnostics: { timings: Record<string, number> }
    }
    const timings = outcomeWithTimings.diagnostics.timings
    // Gönderim uydusu 40ms sürdü: uçtan uca süre bunu YANSITIR (içerik hazırlığı
    // + gönderim; ikisi de bu pencerenin içinde).
    expect(timings.endToEndMs).toBeGreaterThanOrEqual(30)
  })
})
