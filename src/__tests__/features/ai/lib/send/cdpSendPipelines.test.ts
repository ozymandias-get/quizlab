/**
 * CDP aktarım yolu ile DOM/pano fallback'inin sözleşme testleri.
 *
 * Kural: CDP kanıtlı uygulanmadıysa (`not_started`/`unsupported`) eski yol
 * güvenlidir; `partial`/`uncertain`da ne submit ne fallback yapılır ve aşama
 * korunur. CDP-only görsel gönderimi sistem panosuna hiç dokunmaz.
 */
import type { AiContentController } from '@shared-core/types/aiContent'

import { cancelContentSends } from '@features/ai/lib/aiSenderSupport'
import { executeImageSendPipeline } from '@features/ai/lib/send/imageSendPipeline'
import { executeTextSendPipeline } from '@features/ai/lib/send/textSendPipeline'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveSendContextForPipeline: vi.fn(),
  safeContentPaste: vi.fn()
}))

vi.mock('@features/ai/lib/send/resolveSendContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@features/ai/lib/send/resolveSendContext')>()
  return { ...actual, resolveSendContextForPipeline: mocks.resolveSendContextForPipeline }
})

vi.mock('@shared/lib/aiContentUtils', () => ({
  safeContentPaste: (...args: unknown[]) => mocks.safeContentPaste(...args)
}))

vi.mock('@features/ai/lib/selectorRepair/reportSelectorRepair', () => ({
  reportSelectorRepair: vi.fn().mockResolvedValue(undefined)
}))

const electronApiMocks = vi.hoisted(() => ({
  restoreClipboard: vi.fn(async () => true),
  aiView: {
    applyTextViaCdp: vi.fn(),
    applyImageViaCdp: vi.fn(),
    releaseCdpUpload: vi.fn(async () => true)
  }
}))

vi.mock('@shared/lib/electronApi', () => ({
  getElectronApi: () => electronApiMocks
}))

type ScriptResult = Record<string, unknown>

function makeContent(
  options: {
    clickResult?: ScriptResult
    omitComposerToken?: boolean
    focusNodeIds?: string[]
    previousComposerAlive?: boolean
    continuityOk?: boolean
    attachmentsPresent?: boolean
  } = {}
) {
  const focusNodeIds = [...(options.focusNodeIds ?? [])]
  const surface = {
    viewId: 'tab-1',
    focus: vi.fn().mockResolvedValue(undefined),
    paste: vi.fn().mockResolvedValue(true),
    isDestroyed: vi.fn(() => false),
    getURL: vi.fn(() => 'https://chatgpt.com/'),
    executeJavaScript: vi.fn(
      async (script: string): Promise<ScriptResult | string | boolean | null> => {
        if (script.includes('__quizlabContinuityCheck')) {
          return options.continuityOk ?? true
        }
        if (script.includes('__quizlabAttachmentCheck')) {
          return options.attachmentsPresent ?? true
        }
        if (script.startsWith('/*focus:')) {
          return {
            success: true,
            composerToken: options.omitComposerToken
              ? null
              : script.slice('/*focus:'.length).replace('*/', ''),
            composerNodeId: focusNodeIds.shift() ?? 'qznode-fixed0001',
            diagnostics: {}
          }
        }
        if (script.includes('data-quizlab-cdp-node="qznode-')) {
          return options.previousComposerAlive ?? false
        }
        if (script.includes('data-quizlab-cdp-composer')) {
          return 'qztoken123456'
        }
        if (script === '/*click*/') {
          return (
            options.clickResult ?? { success: true, submitOutcome: 'observed', diagnostics: {} }
          )
        }
        return {
          success: true,
          action: 'submit_ready',
          mode: 'mixed',
          submitOutcome: 'observed',
          diagnostics: {}
        }
      }
    )
  }
  return surface as unknown as AiContentController & typeof surface
}

function textParams(content: AiContentController, autoSend: boolean) {
  return {
    contentRef: { current: content },
    content,
    scheduledContent: content,
    aiRegistry: null,
    currentAI: 'chatgpt',
    queryClient: {} as never,
    configCache: { key: null, cache: null },
    activePromptText: null,
    promptText: undefined,
    text: 'Merhaba',
    effectiveAutoSend: autoSend,
    requestStartedAt: Date.now(),
    diagnostics: { timings: {} } as never,
    canUseContent: () => true,
    generateAutoSendScript: vi.fn().mockResolvedValue('/*send*/'),
    generateFocusScript: vi.fn(async (_config: unknown, token?: string) => `/*focus:${token}*/`),
    generateClickSendScript: vi.fn().mockResolvedValue('/*click*/')
  } as unknown as Parameters<typeof executeTextSendPipeline>[0] & {
    generateAutoSendScript: ReturnType<typeof vi.fn>
    generateClickSendScript: ReturnType<typeof vi.fn>
  }
}

function imageParams(content: AiContentController, imageCount: number, autoSend = true) {
  return {
    contentRef: { current: content },
    content,
    scheduledContent: content,
    aiRegistry: null,
    currentAI: 'chatgpt',
    queryClient: {} as never,
    configCache: { key: null, cache: null },
    activePromptText: null,
    promptText: 'Özetle',
    imageDataUrls: Array.from(
      { length: imageCount },
      (_, index) => `data:image/png;base64,AA${index}`
    ),
    effectiveAutoSend: autoSend,
    requestStartedAt: Date.now(),
    diagnostics: { timings: {} } as never,
    canUseContent: () => true,
    copyImageToClipboard: vi.fn().mockResolvedValue(true),
    generateAutoSendScript: vi.fn().mockResolvedValue('/*prompt*/'),
    generateFocusScript: vi.fn(async (_config: unknown, token?: string) => `/*focus:${token}*/`),
    generateWaitForSubmitReadyScript: vi.fn().mockResolvedValue('/*ready*/'),
    generateClickSendScript: vi.fn().mockResolvedValue('/*click*/')
  } as unknown as Parameters<typeof executeImageSendPipeline>[0] & {
    copyImageToClipboard: ReturnType<typeof vi.fn>
    generateAutoSendScript: ReturnType<typeof vi.fn>
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  electronApiMocks.restoreClipboard.mockResolvedValue(true)
  electronApiMocks.aiView.releaseCdpUpload.mockResolvedValue(true)
  mocks.safeContentPaste.mockResolvedValue(true)
  mocks.resolveSendContextForPipeline.mockResolvedValue({
    ok: true,
    resolved: {
      aiConfig: { input: 'i', button: 'b', submitMode: 'mixed' },
      currentUrl: 'https://chatgpt.com/'
    }
  })
})

describe('text pipeline CDP path', () => {
  it('delivers via CDP insert + existing click script, without the DOM auto-send script', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({
      status: 'applied',
      verifyResult: 'verified',
      verifyDelta: 7
    })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({ success: true, stage: 'applied', submitOutcome: 'observed' })
    expect(electronApiMocks.aiView.applyTextViaCdp).toHaveBeenCalledWith({
      viewId: 'tab-1',
      text: 'Merhaba',
      append: true,
      composerToken: expect.stringMatching(/^qz[a-f0-9]+$/),
      expectedUrl: 'https://chatgpt.com/'
    })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
    expect(result.diagnostics?.transferEngine).toBe('cdp')
    expect(result.diagnostics?.cdpAttempted).toBe(true)
    expect(result.diagnostics?.cdpFallbackReason).toBeNull()
    expect(result.diagnostics?.timings.textInputStrategy).toBe('cdp_insert_text')
  })

  it('stages CDP text without clicking when auto-send is off', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = textParams(content, false)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({
      success: true,
      stage: 'applied',
      submitOutcome: 'input_only'
    })
    expect(params.generateClickSendScript).not.toHaveBeenCalled()
  })

  it('falls back to the DOM script only when CDP proves nothing landed', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({
      status: 'not_started',
      reason: 'composer_not_focused'
    })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result.success).toBe(true)
    expect(params.generateAutoSendScript).toHaveBeenCalledTimes(1)
    expect(result.diagnostics?.transferEngine).toBe('dom')
    expect(result.diagnostics?.cdpAttempted).toBe(true)
    expect(result.diagnostics?.cdpFallbackReason).toBe('composer_not_focused')
  })

  it('never submits or falls back after an uncertain CDP insert', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'uncertain' })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({
      success: false,
      error: 'text_input_unverified',
      stage: 'uncertain'
    })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
    expect(params.generateClickSendScript).not.toHaveBeenCalled()
  })

  it('treats a lost IPC response as uncertain, never as a safe fallback', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockRejectedValue(new Error('ipc_lost'))
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({
      success: false,
      error: 'text_input_unverified',
      stage: 'uncertain'
    })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
    expect(params.generateClickSendScript).not.toHaveBeenCalled()
  })

  it('treats a malformed CDP result as uncertain', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ bogus: true })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({ success: false, stage: 'uncertain' })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
  })

  it('skips CDP entirely when the focus script does not bind the token', async () => {
    const content = makeContent({ omitComposerToken: true })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result.success).toBe(true)
    expect(electronApiMocks.aiView.applyTextViaCdp).not.toHaveBeenCalled()
    expect(params.generateAutoSendScript).toHaveBeenCalledTimes(1)
    expect(result.diagnostics?.transferEngine).toBe('dom')
    expect(result.diagnostics?.cdpAttempted).toBe(false)
    expect(result.diagnostics?.cdpFallbackReason).toBe('composer_token_unverified')
  })

  it('never falls back when CDP reports the target URL changed', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({
      status: 'not_started',
      reason: 'url_changed'
    })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({
      success: false,
      error: 'target_changed',
      stage: 'not_started'
    })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
  })

  it('rechecks the URL before falling back after an ordinary CDP miss', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockImplementation(async () => {
      content.getURL.mockReturnValue('https://chatgpt.com/other')
      return { status: 'not_started', reason: 'insert_not_applied' }
    })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'target_changed' })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
  })

  it('stops before submit when the tagged composer node is gone', async () => {
    const content = makeContent({
      focusNodeIds: ['qznode-aaaa1111'],
      continuityOk: false
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({
      success: false,
      error: 'composer_changed',
      stage: 'partial'
    })
    expect(params.generateClickSendScript).not.toHaveBeenCalled()
  })

  it('keeps a partial CDP insert partial and unsubmitted', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'partial' })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'text_input_partial', stage: 'partial' })
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
    expect(params.generateClickSendScript).not.toHaveBeenCalled()
  })

  it('does not call CDP at all when cancellation lands during the focus script', async () => {
    const content = makeContent()
    content.executeJavaScript.mockImplementation(async (script: string) => {
      if (script.startsWith('/*focus:')) cancelContentSends(content)
      return { success: true, submitOutcome: 'observed', diagnostics: {} }
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'cancelled', stage: 'not_started' })
    expect(electronApiMocks.aiView.applyTextViaCdp).not.toHaveBeenCalled()
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
  })

  it('keeps the draft partial when the click after a CDP insert is unverified', async () => {
    const content = makeContent({
      clickResult: {
        success: false,
        error: 'submit_unverified',
        submitOutcome: 'delivery_unconfirmed',
        diagnostics: {}
      }
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = textParams(content, true)

    const result = await executeTextSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'submit_unverified', stage: 'partial' })
  })
})

describe('image pipeline CDP path', () => {
  it('sets files via CDP, adds the prompt via CDP and never borrows the clipboard', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      uploadToken: 'token-1'
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = imageParams(content, 2)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: true, mode: 'auto_click_with_prompt' })
    expect(electronApiMocks.aiView.applyImageViaCdp).toHaveBeenCalledTimes(2)
    expect(electronApiMocks.aiView.applyTextViaCdp).toHaveBeenCalledTimes(1)
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
    expect(params.copyImageToClipboard).not.toHaveBeenCalled()
    expect(content.paste).not.toHaveBeenCalled()
    expect(electronApiMocks.restoreClipboard).not.toHaveBeenCalled()
    expect(electronApiMocks.aiView.releaseCdpUpload).toHaveBeenCalledTimes(2)
    expect(electronApiMocks.aiView.releaseCdpUpload).toHaveBeenCalledWith({
      uploadToken: 'token-1',
      disposition: 'consumed'
    })
    expect(result.diagnostics?.transferEngine).toBe('cdp')
    expect(result.diagnostics?.cdpAttempted).toBe(true)
    expect(result.diagnostics?.cdpFallbackReason).toBeNull()
  })

  it('verifies upload readiness before reporting a staged CDP send', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      uploadToken: 'token-1'
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = imageParams(content, 1, false)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({
      success: true,
      mode: 'paste_and_prompt',
      submitOutcome: 'input_only',
      stage: 'applied'
    })
    const executedScripts = content.executeJavaScript.mock.calls.map(([script]) => script)
    expect(executedScripts).toContain('/*ready*/')
    expect(executedScripts).not.toContain('/*click*/')
    // Staged dönüşte tüketim kanıtı yok: kira consumed işaretlenmez.
    expect(electronApiMocks.aiView.releaseCdpUpload).toHaveBeenCalledWith({
      uploadToken: 'token-1'
    })
  })

  it('stops before the prompt when refocus resolves a different composer node', async () => {
    const content = makeContent({
      focusNodeIds: ['qznode-aaaa1111', 'qznode-bbbb2222'],
      previousComposerAlive: false
    })
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      uploadToken: 'token-1'
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'composer_changed', stage: 'partial' })
    expect(electronApiMocks.aiView.applyTextViaCdp).not.toHaveBeenCalled()
    expect(params.generateAutoSendScript).not.toHaveBeenCalled()
  })

  it('never falls back when the document changed under a terminal CDP reason', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'not_started',
      reason: 'document_changed'
    })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'target_changed', stage: 'not_started' })
    expect(params.copyImageToClipboard).not.toHaveBeenCalled()
    expect(content.paste).not.toHaveBeenCalled()
  })

  it('stops before submit when composer continuity cannot be proven', async () => {
    const content = makeContent({
      focusNodeIds: ['qznode-aaaa1111'],
      continuityOk: false
    })
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      uploadToken: 'token-1'
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'composer_changed' })
    const executedScripts = content.executeJavaScript.mock.calls.map(([script]) => script)
    expect(executedScripts).not.toContain('/*click*/')
  })

  it('reports a first-image CDP partial as partial, never not_started', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({ status: 'partial' })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'paste_failed', stage: 'partial' })
    expect(params.copyImageToClipboard).not.toHaveBeenCalled()
  })

  it('blocks submit when an accepted attachment disappears before submit', async () => {
    const content = makeContent({ attachmentsPresent: false })
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      uploadToken: 'token-1',
      fileName: 'quizlab-abc123.png'
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'upload_incomplete' })
    const executedScripts = content.executeJavaScript.mock.calls.map(([script]) => script)
    expect(executedScripts).not.toContain('/*click*/')
  })

  it('falls back to clipboard paste when CDP proves the first image never landed', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'unsupported',
      reason: 'file_input_not_found'
    })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result.success).toBe(true)
    expect(params.copyImageToClipboard).toHaveBeenCalledTimes(1)
    expect(content.paste).toHaveBeenCalled()
    expect(electronApiMocks.restoreClipboard).toHaveBeenCalled()
    expect(result.diagnostics?.transferEngine).toBe('dom')
    expect(result.diagnostics?.cdpAttempted).toBe(true)
    expect(result.diagnostics?.cdpFallbackReason).toBe('file_input_not_found')
  })

  it('stops as partial without clipboard fallback when a later CDP image is uncertain', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp
      .mockResolvedValueOnce({ status: 'applied', uploadToken: 'token-1' })
      .mockResolvedValueOnce({
        status: 'uncertain',
        uploadToken: 'token-2',
        reason: 'attachment_count_decreased',
        verifyResult: 'attachment_lost'
      })
    const params = imageParams(content, 2)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'paste_not_applied', stage: 'partial' })
    // Genel `paste_not_applied` kodunun arkasındaki gerçek neden teşhis için korunur.
    expect(result.diagnostics?.cdpImageReason).toBe('attachment_count_decreased')
    expect(result.diagnostics?.cdpImageVerifyResult).toBe('attachment_lost')
    expect(params.copyImageToClipboard).not.toHaveBeenCalled()
    expect(electronApiMocks.aiView.releaseCdpUpload).toHaveBeenCalledTimes(2)
  })

  it('treats a lost image IPC response as uncertain and never touches the clipboard', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockRejectedValue(new Error('ipc_lost'))
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({
      success: false,
      error: 'paste_not_applied',
      stage: 'uncertain'
    })
    expect(params.copyImageToClipboard).not.toHaveBeenCalled()
    expect(content.paste).not.toHaveBeenCalled()
  })

  it('does not retry earlier images when a later CDP set proves not started', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp
      .mockResolvedValueOnce({ status: 'applied', uploadToken: 'token-1' })
      .mockResolvedValueOnce({ status: 'not_started', reason: 'file_input_not_found' })
    const params = imageParams(content, 2)

    const result = await executeImageSendPipeline(params)

    expect(result).toMatchObject({ success: false, error: 'paste_failed', stage: 'partial' })
    expect(params.copyImageToClipboard).not.toHaveBeenCalled()
  })

  it('shows image CDP and text DOM fallback separately in a mixed send', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      uploadToken: 'token-1',
      fileName: 'quizlab-mixed.png'
    })
    // Prompt CDP kanalı hedefe dokunmadı: metin DOM yoluyla yazılır.
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({
      status: 'not_started',
      reason: 'composer_not_focused'
    })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result.success).toBe(true)
    expect(result.diagnostics?.transferEngine).toBe('cdp')
    expect(result.diagnostics?.imageTransferEngine).toBe('cdp')
    expect(result.diagnostics?.textTransferEngine).toBe('dom')
    expect(result.diagnostics?.cdpAttempted).toBe(true)
    expect(result.diagnostics?.cdpFallbackReason).toBe('composer_not_focused')
    expect(params.generateAutoSendScript).toHaveBeenCalledTimes(1)
  })

  it('allows submit when CDP verified a blob-only preview without filename stem', async () => {
    const content = makeContent()
    electronApiMocks.aiView.applyImageViaCdp.mockResolvedValue({
      status: 'applied',
      verifyResult: 'attachment_verified',
      isBlobPreviewOnly: true,
      uploadToken: 'token-blob',
      fileName: 'quizlab-blob.png'
    })
    electronApiMocks.aiView.applyTextViaCdp.mockResolvedValue({ status: 'applied' })
    const params = imageParams(content, 1)

    const result = await executeImageSendPipeline(params)

    expect(result.success).toBe(true)
    const checkScript = content.executeJavaScript.mock.calls
      .map(([script]) => script)
      .find((script) => script.includes('__quizlabAttachmentCheck'))
    expect(checkScript).toContain('const expectedBlobCount = 1')
  })
})
