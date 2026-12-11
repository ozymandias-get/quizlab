import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../core/logger.js', () => ({
  Logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

vi.mock('../../../app/window/permissionPolicy.js', () => ({
  isAllowedManagedViewPartition: (partition: unknown) =>
    typeof partition === 'string' && partition.startsWith('persist:'),
  isHostTrustedForPartition: (_partition: string, hostname: string) =>
    hostname === 'chatgpt.com' || hostname.endsWith('.chatgpt.com')
}))

vi.mock('../../../features/ai/aiManager.js', () => ({
  AI_REGISTRY: {
    chatgpt: {
      id: 'chatgpt',
      name: 'ChatGPT',
      displayName: 'ChatGPT',
      url: 'https://chatgpt.com',
      partition: 'persist:ai_chatgpt'
    }
  },
  INACTIVE_PLATFORMS: {},
  CHROME_USER_AGENT: 'ua'
}))

vi.mock('../../../features/ai/customPlatformStore.js', () => ({
  readCustomPlatforms: async () => ({})
}))

const { views } = await import('../../../features/ai-view/aiViewState.js')
const { applyImageViaCdp, decodeImageDataUrl } =
  await import('../../../features/ai-view/aiViewCdpImage.js')
const { applyTextViaCdp, normalizeTextForCompare } =
  await import('../../../features/ai-view/aiViewCdpText.js')
const {
  cdpUploadDirectory,
  cleanupAllCdpUploads,
  cleanupCdpUploadsForView,
  releaseCdpUpload,
  sweepCdpUploadLeases,
  sweepStaleCdpUploadDirectories
} = await import('../../../features/ai-view/aiViewCdpUploads.js')
const { parseCdpTextRequest } = await import('../../../features/ai-view/aiViewContract.js')
const { acquireCdpDebugger } = await import('../../../features/ai-view/aiViewCdpSession.js')
import type { WebContents } from 'electron'
type ManagedAiView = import('../../../features/ai-view/aiViewState.js').ManagedAiView

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_DATA_URL = `data:image/png;base64,${Buffer.concat([PNG_SIGNATURE, Buffer.from('quizlab')]).toString('base64')}`

interface FakeDebuggerControl {
  fieldText: string
  onInsertText?: (params: { text: string }) => void
  attachFails?: boolean
  probeFound?: boolean
  probeAmbiguous?: boolean
  probeTokenMissing?: boolean
  onSetFiles?: (params: { files: string[]; nodeId: number }) => void
  probeChange?: number
  probeFiles?: number
  probeAttachments?: number
  probeFilenamePresent?: boolean
  probeBaselineFilenamePresent?: boolean
  snapshotKind?: 'field' | 'other'
  /** Only meaningful with `snapshotKind: 'other'`; omitted keeps the legacy shape. */
  snapshotMissing?: boolean
  focusCheckResult?: boolean
  focusCheckResults?: boolean[]
  elsewhereResult?: boolean
  elsewhereBaselineCount?: number
  elsewherePostCount?: number
  scanFails?: boolean
  probeNewAttachments?: number
  probeLostAttachments?: number
  probeFileLinkedNewAttachments?: number
  probeBaselineAttachments?: number
  probeNewBlobAttachments?: number
  probeMatchedChange?: number
  probeForeignChange?: number
}

function createFakeDebugger(control: FakeDebuggerControl) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) listener(...args)
  }
  let attached = false
  const fake = {
    listeners,
    emit,
    attach: vi.fn(() => {
      if (control.attachFails) throw new Error('debugger unavailable')
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    isAttached: () => attached,
    on: (event: string, listener: (...args: unknown[]) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
    },
    removeListener: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.get(event)?.delete(listener)
    },
    sendCommand: vi.fn(
      async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
        if (method === 'Input.insertText') {
          control.onInsertText?.({ text: String(params?.text ?? '') })
          return {}
        }
        if (method === 'DOM.enable') return {}
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } }
        if (method === 'DOM.querySelector') return { nodeId: 42 }
        if (method === 'DOM.setFileInputFiles') {
          control.onSetFiles?.(params as { files: string[]; nodeId: number })
          return {}
        }
        if (method === 'Runtime.evaluate') {
          return {}
        }
        return {}
      }
    )
  }
  return fake
}

function installEntry(options: {
  control: FakeDebuggerControl
  url?: string
  documentRevision?: number
  viewId?: string
}) {
  const viewId = options.viewId ?? 'tab-1'
  const fakeDebugger = createFakeDebugger(options.control)
  const entry = {
    viewId,
    generation: 7,
    documentRevision: options.documentRevision ?? 3,
    currentUrl: options.url ?? 'https://chatgpt.com/',
    partition: 'persist:ai_chatgpt',
    target: {
      partition: 'persist:ai_chatgpt',
      url: 'https://chatgpt.com',
      label: 'ChatGPT'
    },
    webContents: {
      isDestroyed: () => false,
      getURL: () => options.url ?? 'https://chatgpt.com/',
      debugger: fakeDebugger
    }
  } as unknown as ManagedAiView
  views.set(viewId, entry)
  return { entry, fakeDebugger }
}

afterEach(() => {
  views.clear()
  cleanupAllCdpUploads()
  vi.clearAllMocks()
})

describe('decodeImageDataUrl', () => {
  it('accepts a png whose signature matches its mime type', () => {
    const decoded = decodeImageDataUrl(PNG_DATA_URL)
    expect(decoded?.mimeType).toBe('image/png')
    expect(decoded?.bytes.length).toBeGreaterThan(0)
  })

  it('rejects non-image data, mime/signature mismatch and truncation', () => {
    expect(decodeImageDataUrl('data:text/html;base64,PHNjcmlwdD4=')).toBeNull()
    expect(decodeImageDataUrl('data:image/jpeg;base64,iVBORw0KGgo=')).toBeNull()
    expect(decodeImageDataUrl('data:image/png;base64,AAA')).toBeNull()
    expect(decodeImageDataUrl('https://example.com/a.png')).toBeNull()
  })
})

describe('normalizeTextForCompare', () => {
  it('folds invisible characters, NFC and whitespace like the DOM path', () => {
    expect(normalizeTextForCompare('é  x​y')).toBe('é xy')
  })
})

/** Metin taşıma mock'u: odak kontrolü ve yanlış hedef taramasını da yanıtlar. */
function wireTextTransport(
  fakeDebugger: ReturnType<typeof createFakeDebugger>,
  control: FakeDebuggerControl,
  onInsert?: (text: string) => void | Promise<void>
): void {
  let payloadScanCalls = 0
  fakeDebugger.sendCommand.mockImplementation(
    async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Runtime.evaluate') {
        const expression = String(params?.expression ?? '')
        if (expression.includes('__quizlabFocusCheck')) {
          return {
            result: {
              value: {
                focused: control.focusCheckResults?.shift() ?? control.focusCheckResult ?? true
              }
            }
          }
        }
        if (expression.includes('__quizlabPayloadScan')) {
          if (control.scanFails) throw new Error('scan_failed')
          payloadScanCalls += 1
          const hitCount =
            payloadScanCalls === 1
              ? (control.elsewhereBaselineCount ?? 0)
              : (control.elsewherePostCount ?? (control.elsewhereResult ? 1 : 0))
          return {
            result: {
              value: {
                hits:
                  hitCount > 0
                    ? [{ key: 'TEXTAREA\u0001\u0001other\u0001\u0001', count: hitCount }]
                    : []
              }
            }
          }
        }
        return {
          result: {
            value:
              control.snapshotKind === 'other'
                ? {
                    kind: 'other',
                    ...(typeof control.snapshotMissing === 'boolean'
                      ? { missing: control.snapshotMissing }
                      : {}),
                    variants: []
                  }
                : { kind: 'field', variants: [control.fieldText] }
          }
        }
      }
      if (method === 'Input.insertText') {
        await onInsert?.(String(params?.text ?? ''))
        return {}
      }
      return {}
    }
  )
}

describe('applyTextViaCdp', () => {
  it('inserts unicode text at the caret of an existing draft and verifies it', async () => {
    const control: FakeDebuggerControl = { fieldText: 'taslak' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'İstanbul 🚀 özet',
      append: true
    })

    expect(result.status).toBe('applied')
    expect(control.fieldText).toBe('taslak\n\nİstanbul 🚀 özet')
    expect(fakeDebugger.attach).toHaveBeenCalledTimes(1)
    expect(fakeDebugger.detach).toHaveBeenCalledTimes(1)
  })

  it('treats an unchanged field after insert as uncertain, never safe fallback', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control)

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.verifyResult).toBe('unchanged')
    expect(result.reason).toBe('insert_outcome_unverified')
  })

  it('returns partial when only part of the payload landed', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text.slice(0, 3)
    })

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'tam metin burada',
      append: true
    })

    expect(result.status).toBe('partial')
  })

  it('returns uncertain when navigation replaces the document mid-transfer', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { entry, fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
      entry.documentRevision += 1
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('document_changed_during_transfer')
  })

  it('returns uncertain when the debugger detaches mid-transfer', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
      fakeDebugger.detach()
      fakeDebugger.emit('detach', {}, 'target_closed')
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
  })

  it('returns unsupported without touching the page when attach fails', async () => {
    const control: FakeDebuggerControl = { fieldText: '', attachFails: true }
    const { fakeDebugger } = installEntry({ control })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('unsupported')
    expect(fakeDebugger.sendCommand).not.toHaveBeenCalled()
    // Başarısız attach, detach dinleyicisini geride bırakmaz.
    expect(fakeDebugger.listeners.get('detach')?.size ?? 0).toBe(0)
  })

  it('never writes when the tagged composer element is gone', async () => {
    const control: FakeDebuggerControl = { fieldText: '', snapshotKind: 'other' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control)

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'metin',
      append: true,
      composerToken: 'qztoken123456'
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('composer_token_not_found')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('Input.insertText')
  })

  it('reports a tagged non-editable element as a non-terminal mismatch', async () => {
    // The tag was found, but on a wrapper rather than a text field: the target
    // did not change, so the caller must be able to fall back to the DOM path.
    const control: FakeDebuggerControl = {
      fieldText: '',
      snapshotKind: 'other',
      snapshotMissing: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control)

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'metin',
      append: true,
      composerToken: 'qztoken123456'
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('composer_not_editable')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('Input.insertText')
  })

  it('aborts before inserting when focus moved away from the tagged composer', async () => {
    const control: FakeDebuggerControl = { fieldText: '', focusCheckResult: false }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'metin',
      append: true,
      composerToken: 'qztoken123456'
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('focus_moved_before_insert')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('Input.insertText')
  })

  it('never treats a landed-elsewhere payload as safe fallback', async () => {
    const control: FakeDebuggerControl = { fieldText: '', elsewhereResult: true }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('insert_landed_elsewhere')
  })

  it('rejects duplicated append text instead of reporting applied', async () => {
    const control: FakeDebuggerControl = { fieldText: 'taslak' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      // Editör yükü iki kez uygularsa içerik yinelenmiş demektir.
      control.fieldText += text + text
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('partial')
    expect(result.verifyResult).toBe('partial')
  })

  it('rejects extra content after a replace instead of reporting applied', async () => {
    const control: FakeDebuggerControl = { fieldText: 'eski taslak' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText = `${text} fazladan icerik`
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'yeni metin', append: false })

    expect(result.status).toBe('partial')
  })

  it('rejects an append that dropped the previous draft', async () => {
    const control: FakeDebuggerControl = { fieldText: 'korunmasi gereken taslak' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText = text.trim()
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'yeni metin', append: true })

    expect(result.status).toBe('partial')
  })

  it('applies cleanly when another field already held the same text before the transfer', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      elsewhereBaselineCount: 1,
      elsewherePostCount: 1
    }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('applied')
  })

  it('reports uncertain when the payload count grows in another field', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      elsewhereBaselineCount: 1,
      elsewherePostCount: 2
    }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('insert_landed_elsewhere')
  })

  it('downgrades unchanged to uncertain when the elsewhere scan cannot run', async () => {
    const control: FakeDebuggerControl = { fieldText: '', scanFails: true }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control)

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('insert_outcome_unverified')
  })

  it('does not fall back when the insert command timed out without landing', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, () => {
      throw new Error('cdp_command_timeout')
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
  })

  it('reports uncertain for a timed-out insert even if content later appears', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
      throw new Error('cdp_command_timeout')
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    // Oturum doğrulanamaz: "applied" denmez, submit ve fallback açılmaz.
    expect(result.status).toBe('uncertain')
  })

  it('does not open fallback when focus moved during an unchanged transfer', async () => {
    // İki aktarım-öncesi odak kontrolü de geçer; ekleme sonrası alan
    // değişmediği için sonuç yine fallback açmayan `uncertain` olmalıdır.
    const control: FakeDebuggerControl = { fieldText: '', focusCheckResults: [true, true] }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control)

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'metin',
      append: true,
      composerToken: 'qztoken123456'
    })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('insert_outcome_unverified')
  })

  it('refuses to start when the document URL changed since resolution', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control)

    const result = await applyTextViaCdp({
      viewId: 'tab-1',
      text: 'metin',
      append: true,
      expectedUrl: 'https://chatgpt.com/c/baska-sohbet'
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('url_changed')
    expect(fakeDebugger.attach).not.toHaveBeenCalled()
  })

  it('does not guess when a delayed landing is not observed in time', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      setTimeout(() => {
        control.fieldText += text
      }, 800)
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'gec metin', append: true })

    expect(result.status).toBe('uncertain')
  }, 15000)

  it('returns uncertain when the first composer preparation read times out', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })
    const baseImplementation = fakeDebugger.sendCommand.getMockImplementation()
    fakeDebugger.sendCommand.mockImplementation(
      async (method: string, params?: Record<string, unknown>) => {
        const expression = String(params?.expression ?? '')
        if (method === 'Runtime.evaluate' && expression.includes('setSelectionRange')) {
          throw new Error('cdp_command_timeout')
        }
        return baseImplementation?.(method, params)
      }
    )

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('session_unverified')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('Input.insertText')
  })

  it('returns uncertain and never inserts when the pre-insert focus read times out', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })
    const baseImplementation = fakeDebugger.sendCommand.getMockImplementation()
    fakeDebugger.sendCommand.mockImplementation(
      async (method: string, params?: Record<string, unknown>) => {
        const expression = String(params?.expression ?? '')
        if (method === 'Runtime.evaluate' && expression.includes('__quizlabFocusCheck')) {
          throw new Error('cdp_command_timeout')
        }
        return baseImplementation?.(method, params)
      }
    )

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('session_unverified')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('Input.insertText')
  })

  it('rejects a malformed composer token at the contract boundary', () => {
    expect(
      parseCdpTextRequest({ viewId: 'tab-1', text: 'x', composerToken: 'bad token!' })
    ).toBeNull()
    expect(
      parseCdpTextRequest({ viewId: 'tab-1', text: 'x', composerToken: 'qztoken123456' })
    ).toMatchObject({ composerToken: 'qztoken123456' })
  })

  it('refuses an origin the partition does not trust', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control, url: 'https://evil.example/' })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('untrusted_origin')
    expect(fakeDebugger.attach).not.toHaveBeenCalled()
  })

  it('does not detach a session it did not attach (DevTools already open)', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    fakeDebugger.attach()
    fakeDebugger.attach.mockClear()
    wireTextTransport(fakeDebugger, control, (text) => {
      control.fieldText += text
    })

    const result = await applyTextViaCdp({ viewId: 'tab-1', text: 'metin', append: true })

    expect(result.status).toBe('applied')
    expect(fakeDebugger.attach).not.toHaveBeenCalled()
    expect(fakeDebugger.detach).not.toHaveBeenCalled()
  })
})

describe('applyImageViaCdp', () => {
  function wireImageEvaluate(
    fakeDebugger: ReturnType<typeof createFakeDebugger>,
    control: FakeDebuggerControl
  ): void {
    fakeDebugger.sendCommand.mockImplementation(
      async (method: string, params?: Record<string, unknown>) => {
        if (method === 'Runtime.evaluate') {
          const expression = String(params?.expression ?? '')
          if (expression.includes('filenamePresent')) {
            return {
              result: {
                value: {
                  ready: true,
                  change: control.probeChange ?? 0,
                  matchedChange: control.probeMatchedChange ?? control.probeChange ?? 0,
                  foreignChange: control.probeForeignChange ?? 0,
                  files: control.probeFiles ?? 0,
                  attachments: control.probeAttachments ?? 0,
                  newAttachments: control.probeNewAttachments ?? control.probeAttachments ?? 0,
                  fileLinkedNewAttachments:
                    control.probeFileLinkedNewAttachments ??
                    control.probeNewAttachments ??
                    control.probeAttachments ??
                    0,
                  newBlobAttachments: control.probeNewBlobAttachments ?? 0,
                  lostAttachments: control.probeLostAttachments ?? 0,
                  filenamePresent: control.probeFilenamePresent ?? false,
                  mutations: 1
                }
              }
            }
          }
          if (expression.includes('delete window')) return { result: { value: true } }
          if (control.probeTokenMissing) {
            return { result: { value: { found: false, composerTokenMissing: true } } }
          }
          if (control.probeAmbiguous) {
            return { result: { value: { found: false, ambiguous: true, candidateCount: 2 } } }
          }
          return {
            result: {
              value:
                control.probeFound === false
                  ? { found: false }
                  : {
                      found: true,
                      baselineAttachments: control.probeBaselineAttachments ?? 0,
                      candidateCount: 1,
                      fileNamePresent: control.probeBaselineFilenamePresent ?? false
                    }
            }
          }
        }
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } }
        if (method === 'DOM.querySelector') return { nodeId: 42 }
        if (method === 'DOM.setFileInputFiles') {
          control.onSetFiles?.(params as { files: string[]; nodeId: number })
          return {}
        }
        return {}
      }
    )
  }

  it('writes a temp file, sets it on the input and keeps it until release age', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 1
    }
    let seenFilePath: string | undefined
    let existedDuringSet = false
    control.onSetFiles = ({ files }) => {
      seenFilePath = files[0]
      existedDuringSet = existsSync(files[0])
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('applied')
    expect(result.uploadToken).toBeTruthy()
    expect(existedDuringSet).toBe(true)
    expect(seenFilePath).toContain('quizlab-cdp-uploads')

    // Bırakım anında silmez: site dosyayı hâlâ okuyor olabilir.
    expect(releaseCdpUpload(result.uploadToken as string)).toBe(true)
    expect(existsSync(seenFilePath as string)).toBe(true)

    // View giderse okuyucu yoktur; dosya beklemeden silinir.
    cleanupCdpUploadsForView('tab-1')
    await vi.waitFor(() => {
      expect(existsSync(seenFilePath as string)).toBe(false)
    })
  })

  it('returns not_started when no file input exists, without setting files', async () => {
    const control: FakeDebuggerControl = { fieldText: '', probeFound: false }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('file_input_not_found')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('DOM.setFileInputFiles')
  })

  it('returns uncertain when only a change event fired but no attachment appeared', async () => {
    // change + files tek başına kanıt değildir: dosya adı çipi de ek
    // göstergesi de yoksa sonuç uncertain kalır, applied sayılmaz.
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 0
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.uploadToken).toBeTruthy()
  }, 15000)

  it('accepts an identity-new blob preview on a later image when the input saw the file', async () => {
    // Çoklu ek: taslakta zaten bir ek var (baseline=1). Yeni önizleme dosya
    // adı taşımıyor (bazı siteler alt/metin vermez) ama kimliği başlangıç
    // listesinde olmayan yeni blob + bu girişin change/files kanıtı +
    // kayıp yokluğu birlikte varsa sonuç applied olur.
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeBaselineAttachments: 1,
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 2,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 0,
      probeNewBlobAttachments: 1,
      probeLostAttachments: 0,
      probeFilenamePresent: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('applied')
    expect(result.verifyResult).toBe('attachment_verified')
  })

  it('keeps re-render-only churn uncertain when the attachment count does not grow', async () => {
    // Yeniden oluşturma değişimi tek başına kanıt değildir: öğe kimliği
    // yenilendi ama toplam ek sayısı başlangıçtakiyle aynıysa sonuç
    // uncertain kalır, uygulanmış sayılmaz.
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeBaselineAttachments: 1,
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 1,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 0,
      probeNewBlobAttachments: 1,
      probeLostAttachments: 1,
      probeFilenamePresent: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.verifyResult).toBe('attachment_lost')
    expect(result.reason).toBe('attachment_count_decreased')
  }, 15000)

  it('does not apply when a new file-linked preview replaced a previous attachment', async () => {
    // Toplam ek sayısı aynı (1): eski görsel silinip yerine yenisi geldiyse
    // sayı artışı yoktur ve parmak izi kaybı kalıcıdır; dosya adı kanıtı
    // bile bunu applied yapmamalıdır.
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeBaselineAttachments: 1,
      probeChange: 1,
      probeMatchedChange: 1,
      probeFiles: 1,
      probeAttachments: 1,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 1,
      probeNewBlobAttachments: 1,
      probeLostAttachments: 1,
      probeFilenamePresent: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.verifyResult).toBe('attachment_lost')
  }, 15000)

  it('does not count a preview when the input change carried a foreign file', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeBaselineAttachments: 0,
      probeChange: 1,
      probeMatchedChange: 0,
      probeForeignChange: 1,
      probeFiles: 1,
      probeAttachments: 1,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 0,
      probeNewBlobAttachments: 1,
      probeLostAttachments: 0,
      probeFilenamePresent: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('upload_not_observed')
  }, 15000)

  it('does not veto on a transient attachment loss that recovers by the evidence poll', async () => {
    // Çerçeve yeniden oluştururken mevcut ek anlık kopup geri yerleşebilir;
    // kalıcı olmayan kayıp, kanıt yoklamasındaki iyileşmiş durumla applied olur.
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeBaselineAttachments: 1,
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 2,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 0,
      probeNewBlobAttachments: 1,
      probeLostAttachments: 0,
      probeFilenamePresent: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)
    const baseImpl = fakeDebugger.sendCommand.getMockImplementation()
    let statePolls = 0
    fakeDebugger.sendCommand.mockImplementation(
      async (method: string, params?: Record<string, unknown>) => {
        const expression = String(
          (params as { expression?: unknown } | undefined)?.expression ?? ''
        )
        if (method === 'Runtime.evaluate' && expression.includes('filenamePresent')) {
          statePolls += 1
          if (statePolls === 1) {
            return {
              result: {
                value: {
                  ready: true,
                  change: 1,
                  files: 1,
                  attachments: 0,
                  newAttachments: 0,
                  fileLinkedNewAttachments: 0,
                  newBlobAttachments: 0,
                  lostAttachments: 1,
                  filenamePresent: false,
                  mutations: 1
                }
              }
            }
          }
        }
        return baseImpl?.(method, params)
      }
    )

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('applied')
    expect(statePolls).toBeGreaterThan(1)
  })

  it('keeps the attachment_lost veto when the attachment count drops', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeBaselineAttachments: 1,
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 0,
      probeNewAttachments: 0,
      probeFileLinkedNewAttachments: 0,
      probeNewBlobAttachments: 0,
      probeLostAttachments: 1,
      probeFilenamePresent: false
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.verifyResult).toBe('attachment_lost')
    expect(result.reason).toBe('attachment_count_decreased')
  }, 15000)

  it('refuses to guess when two in-scope file inputs tie', async () => {
    const control: FakeDebuggerControl = { fieldText: '', probeAmbiguous: true }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('file_input_ambiguous')
    const methods = fakeDebugger.sendCommand.mock.calls.map(([method]) => method)
    expect(methods).not.toContain('DOM.setFileInputFiles')
  })

  it('does not fall back to a document-wide search when the composer token is gone', async () => {
    const control: FakeDebuggerControl = { fieldText: '', probeTokenMissing: true }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({
      viewId: 'tab-1',
      imageDataUrl: PNG_DATA_URL,
      composerToken: 'qztoken123456'
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('composer_token_not_found')
  })

  it('sweeps a lease whose document was replaced, but keeps a live draft file', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 1
    }
    let seenFilePath: string | undefined
    control.onSetFiles = ({ files }) => {
      seenFilePath = files[0]
    }
    const { entry, fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })
    expect(result.status).toBe('applied')

    // Aynı belge + bekleyen taslak: sweep dosyayı silmez.
    sweepCdpUploadLeases()
    expect(existsSync(seenFilePath as string)).toBe(true)

    // Belge değişti: site artık dosyayı okuyamaz, sweep siler.
    entry.documentRevision += 1
    sweepCdpUploadLeases()
    await vi.waitFor(() => {
      expect(existsSync(seenFilePath as string)).toBe(false)
    })
  })

  it('does not count a pre-existing same-name attachment as evidence', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 0,
      probeBaselineFilenamePresent: true,
      probeFilenamePresent: true
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
  }, 15000)

  it('gives every image a unique transfer file name', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 1
    }
    const seenNames: string[] = []
    control.onSetFiles = ({ files }) => {
      seenNames.push(files[0].split(/[\\/]/).at(-1) ?? '')
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })
    await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(seenNames).toHaveLength(2)
    expect(seenNames[0]).toMatch(/^quizlab-[a-f0-9]{12}\.png$/)
    expect(seenNames[1]).toMatch(/^quizlab-[a-f0-9]{12}\.png$/)
    expect(seenNames[0]).not.toBe(seenNames[1])
  })

  it('sweeps a consumed lease after the grace window, not before', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeAttachments: 1
    }
    let seenFilePath: string | undefined
    control.onSetFiles = ({ files }) => {
      seenFilePath = files[0]
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })
    expect(result.status).toBe('applied')
    expect(releaseCdpUpload(result.uploadToken as string, 'consumed')).toBe(true)

    sweepCdpUploadLeases(Date.now())
    expect(existsSync(seenFilePath as string)).toBe(true)

    sweepCdpUploadLeases(Date.now() + 61_000)
    await vi.waitFor(() => {
      expect(existsSync(seenFilePath as string)).toBe(false)
    })
  })

  it('does not count a generic new attachment over an existing baseline as evidence', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeBaselineAttachments: 1,
      probeAttachments: 2,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 0
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
  }, 15000)

  it('returns uncertain when the file input probe times out', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)
    const baseImplementation = fakeDebugger.sendCommand.getMockImplementation()
    fakeDebugger.sendCommand.mockImplementation(
      async (method: string, params?: Record<string, unknown>) => {
        const expression = String(params?.expression ?? '')
        if (method === 'Runtime.evaluate' && expression.includes('baselineAttachments')) {
          throw new Error('cdp_command_timeout')
        }
        return baseImplementation?.(method, params)
      }
    )

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('session_unverified')
  })

  it('returns uncertain when the file input setup times out', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)
    const baseImplementation = fakeDebugger.sendCommand.getMockImplementation()
    fakeDebugger.sendCommand.mockImplementation(
      async (method: string, params?: Record<string, unknown>) => {
        if (method === 'DOM.getDocument') throw new Error('cdp_command_timeout')
        return baseImplementation?.(method, params)
      }
    )

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('session_unverified')
  })

  it('does not accept a generic first-attachment growth as file evidence', async () => {
    const control: FakeDebuggerControl = {
      fieldText: '',
      probeChange: 1,
      probeFiles: 1,
      probeBaselineAttachments: 0,
      probeAttachments: 1,
      probeNewAttachments: 1,
      probeFileLinkedNewAttachments: 0
    }
    const { fakeDebugger } = installEntry({ control })
    wireImageEvaluate(fakeDebugger, control)

    const result = await applyImageViaCdp({ viewId: 'tab-1', imageDataUrl: PNG_DATA_URL })

    expect(result.status).toBe('uncertain')
  }, 15000)

  it('rejects a mismatched image before touching the page', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { fakeDebugger } = installEntry({ control })

    const result = await applyImageViaCdp({
      viewId: 'tab-1',
      imageDataUrl: `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`
    })

    expect(result.status).toBe('unsupported')
    expect(fakeDebugger.attach).not.toHaveBeenCalled()
  })
})

describe('debugger session ownership', () => {
  function fakeWebContents(control: FakeDebuggerControl) {
    const fakeDebugger = createFakeDebugger(control)
    return {
      fakeDebugger,
      webContents: { debugger: fakeDebugger } as unknown as WebContents
    }
  }

  it('detaches its own session on dispose', () => {
    const { fakeDebugger, webContents } = fakeWebContents({ fieldText: '' })
    const session = acquireCdpDebugger(webContents)

    session.dispose()

    expect(fakeDebugger.detach).toHaveBeenCalledTimes(1)
  })

  it('never closes a reattached external session from a stale cleanup', () => {
    const { fakeDebugger, webContents } = fakeWebContents({ fieldText: '' })
    const session = acquireCdpDebugger(webContents)
    fakeDebugger.emit('detach', {}, 'target_closed')
    fakeDebugger.attach()
    fakeDebugger.detach.mockClear()

    session.dispose()

    expect(fakeDebugger.detach).not.toHaveBeenCalled()
  })

  it('blocks new mutations after a timeout until its own session is isolated', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { entry, fakeDebugger } = installEntry({ control, viewId: 'tab-isolation' })
    const session = acquireCdpDebugger(entry.webContents, entry.viewId)
    fakeDebugger.sendCommand.mockImplementation((method: string) =>
      method === 'Test.hang' ? new Promise(() => {}) : Promise.resolve({})
    )

    await expect(session.sendCommand('Test.hang', {}, 20)).rejects.toThrow('cdp_command_timeout')
    await expect(session.sendCommand('DOM.setFileInputFiles', {}, 20)).rejects.toThrow(
      'cdp_session_unverified'
    )

    await session.dispose()
    const freshSession = acquireCdpDebugger(entry.webContents, entry.viewId)
    await expect(freshSession.sendCommand('Test.ping', {}, 100)).resolves.toEqual({})
    await freshSession.dispose()
  }, 15000)

  it('allows read verification but blocks DOM mutations once quarantined', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { entry, fakeDebugger } = installEntry({ control, viewId: 'tab-isolation' })
    const session = acquireCdpDebugger(entry.webContents, entry.viewId)
    fakeDebugger.sendCommand.mockImplementation((method: string) =>
      method === 'Test.hang'
        ? new Promise(() => {})
        : Promise.resolve({ result: { value: { ok: true } } })
    )

    await expect(session.sendCommand('Test.hang', {}, 20)).rejects.toThrow('cdp_command_timeout')
    await expect(session.evaluate('salt-okuma')).resolves.toEqual({ ok: true })
    await expect(session.evaluateMutating('el.focus()')).rejects.toThrow('cdp_session_unverified')
    await session.dispose()
  }, 15000)

  it('treats a Runtime.evaluate timeout as a quarantine event too', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { entry, fakeDebugger } = installEntry({ control, viewId: 'tab-isolation' })
    const session = acquireCdpDebugger(entry.webContents, entry.viewId)
    fakeDebugger.sendCommand.mockImplementation((_method: string, params?: unknown) =>
      String((params as { expression?: string } | undefined)?.expression ?? '').includes('hang-me')
        ? new Promise(() => {})
        : Promise.resolve({ result: { value: true } })
    )

    vi.useFakeTimers()
    try {
      const pending = session.evaluate('hang-me')
      const assertion = expect(pending).rejects.toThrow('cdp_command_timeout')
      await vi.advanceTimersByTimeAsync(10_001)
      await assertion
    } finally {
      vi.useRealTimers()
    }
    await expect(session.sendCommand('DOM.setFileInputFiles', {}, 20)).rejects.toThrow(
      'cdp_session_unverified'
    )
    await session.dispose()
  }, 15000)

  it('keeps the view unverified when an external session cannot be isolated', async () => {
    const control: FakeDebuggerControl = { fieldText: '' }
    const { entry, fakeDebugger } = installEntry({ control, viewId: 'tab-external' })
    fakeDebugger.attach()
    const session = acquireCdpDebugger(entry.webContents, entry.viewId)
    fakeDebugger.sendCommand.mockImplementation((method: string) =>
      method === 'Test.hang' ? new Promise(() => {}) : Promise.resolve({})
    )

    await expect(session.sendCommand('Test.hang', {}, 20)).rejects.toThrow('cdp_command_timeout')
    await session.dispose()

    const nextSession = acquireCdpDebugger(entry.webContents, entry.viewId)
    await expect(nextSession.sendCommand('Test.ping', {}, 100)).rejects.toThrow(
      'cdp_session_unverified'
    )
    await nextSession.dispose()
  }, 15000)
})

describe('stale upload directory sweep', () => {
  it('removes orphan directories older than the hard cap only', async () => {
    const staleDirectory = cdpUploadDirectory('orphan-stale-fixture')
    const freshDirectory = cdpUploadDirectory('orphan-fresh-fixture')
    mkdirSync(staleDirectory, { recursive: true })
    mkdirSync(freshDirectory, { recursive: true })
    writeFileSync(`${staleDirectory}/image.png`, 'stale')
    writeFileSync(`${freshDirectory}/image.png`, 'fresh')
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000)
    utimesSync(staleDirectory, twoDaysAgo, twoDaysAgo)

    await sweepStaleCdpUploadDirectories()

    expect(existsSync(staleDirectory)).toBe(false)
    expect(existsSync(freshDirectory)).toBe(true)
  })
})
