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
const { applyImageViaCdp } = await import('../../../features/ai-view/aiViewCdpImage.js')
const { cleanupAllCdpUploads } = await import('../../../features/ai-view/aiViewCdpUploads.js')
type ManagedAiView = import('../../../features/ai-view/aiViewState.js').ManagedAiView

const COMPOSER_ATTR = 'data-quizlab-cdp-composer'
const FILE_TAG_ATTR = 'data-quizlab-cdp-file'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_DATA_URL = `data:image/png;base64,${Buffer.concat([PNG_SIGNATURE, Buffer.from('scope')]).toString('base64')}`

/**
 * Enjekte edilen kapsam/probe betiklerini gerçek jsdom DOM'unda çalıştırır.
 * Böylece "24 seviye ata taraması BODY'ye ulaşmaz" kuralı, sahte bir
 * `Runtime.evaluate` yanıtıyla değil, gerçek selector davranışıyla sınanır.
 */
function evaluateInPage(expression: string): unknown {
  // The generated scripts are self-contained IIFEs evaluated in the page realm.
  const run = new Function(`return ${expression}`) as () => unknown
  return run()
}

interface ScopeHarness {
  evaluated: string[]
  states: Array<Record<string, unknown>>
  setFilesCalls: Array<{ nodeId: number }>
  onSetFiles?: (filePath?: string) => void
  /** Durum yoklamasından hemen önce çağrılır (1 tabanlı sıra). */
  onBeforeStatePoll?: (pollIndex: number) => void
}

function installEvaluatingEntry(harness: ScopeHarness, viewId = 'tab-scope') {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  let attached = false
  const fakeDebugger = {
    attach: vi.fn(() => {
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
        if (method === 'Runtime.evaluate') {
          const expression = String(params?.expression ?? '')
          harness.evaluated.push(expression)
          if (expression.includes('filenamePresent')) {
            harness.onBeforeStatePoll?.(harness.states.length + 1)
          }
          const value = evaluateInPage(expression)
          if (expression.includes('filenamePresent') && value && typeof value === 'object') {
            harness.states.push(value as Record<string, unknown>)
          }
          return { result: { value } }
        }
        if (method === 'DOM.enable') return {}
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } }
        if (method === 'DOM.querySelector') return { nodeId: 42 }
        if (method === 'DOM.setFileInputFiles') {
          const nodeId = Number((params as { nodeId?: unknown } | undefined)?.nodeId ?? 0)
          harness.setFilesCalls.push({ nodeId })
          const files = (params as { files?: unknown } | undefined)?.files
          const filePath = Array.isArray(files) ? String(files[0] ?? '') : ''
          harness.onSetFiles?.(filePath)
          return {}
        }
        return {}
      }
    )
  }

  const entry = {
    viewId,
    generation: 7,
    documentRevision: 3,
    currentUrl: 'https://chatgpt.com/',
    partition: 'persist:ai_chatgpt',
    target: {
      partition: 'persist:ai_chatgpt',
      url: 'https://chatgpt.com',
      label: 'ChatGPT'
    },
    webContents: {
      isDestroyed: () => false,
      getURL: () => 'https://chatgpt.com/',
      debugger: fakeDebugger
    }
  } as unknown as ManagedAiView
  views.set(viewId, entry)
  return { entry, fakeDebugger }
}

function makeComposer(token: string, tag = 'div'): HTMLElement {
  const composer = document.createElement(tag)
  composer.setAttribute(COMPOSER_ATTR, token)
  composer.setAttribute('contenteditable', 'true')
  composer.setAttribute('role', 'textbox')
  return composer
}

function makeFileInput(accept: string, multiple = false): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'file'
  input.setAttribute('accept', accept)
  input.multiple = multiple
  return input
}

function nest(depth: number): HTMLElement {
  let parent = document.body
  for (let index = 0; index < depth; index++) {
    const wrapper = document.createElement('div')
    parent.appendChild(wrapper)
    parent = wrapper
  }
  return parent
}

const TOKEN = 'qzscope123456'

afterEach(() => {
  views.clear()
  cleanupAllCdpUploads()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('CDP file input scope resolution', () => {
  it('finds a file input wrapped deep around the composer without reaching the document', async () => {
    const token = TOKEN
    // Sayfa genelinde bir yabancı giriş (profil fotoğrafı) — seçilmemeli.
    const pageInput = makeFileInput('image/*')
    pageInput.id = 'page-profile-upload'
    document.body.appendChild(pageInput)

    // ChatGPT benzeri: composer derin bir <form> içinde; 12 seviye sarmalayıcı.
    const deepest = nest(12)
    const form = document.createElement('form')
    form.setAttribute('data-composer-body', '')
    const localInput = makeFileInput('image/png')
    localInput.id = 'composer-upload'
    form.appendChild(localInput)
    form.appendChild(makeComposer(token))
    deepest.appendChild(form)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    let taggedAtSet: Element | null = null
    harness.onSetFiles = () => {
      taggedAtSet = document.querySelector(`[${FILE_TAG_ATTR}]`)
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,CCCC')
      form.appendChild(preview)
      localInput.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    // Gerçek keşif: yerel giriş seçildi, sayfa geneli girişe dokunulmadı.
    expect(taggedAtSet).toBe(localInput)
    expect(pageInput.hasAttribute(FILE_TAG_ATTR)).toBe(false)
  })

  it('never falls back to a document-wide input when the composer has no scoped input', async () => {
    const token = TOKEN
    const pageInput = makeFileInput('image/*')
    pageInput.id = 'page-profile-upload'
    document.body.appendChild(pageInput)

    // Composer doğrudan body altında: kapsam içinde dosya girişi yok.
    const composerHost = document.createElement('div')
    composerHost.appendChild(makeComposer(token))
    document.body.appendChild(composerHost)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('file_input_not_found')
    expect(harness.setFilesCalls).toHaveLength(0)
    expect(pageInput.hasAttribute(FILE_TAG_ATTR)).toBe(false)
  })

  it('does not walk into BODY when the composer sits directly in the body', async () => {
    const token = TOKEN
    // Yalnızca body seviyesinde bir dosya girişi var.
    const pageInput = makeFileInput('image/png', true)
    document.body.appendChild(pageInput)
    document.body.appendChild(makeComposer(token))

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('file_input_not_found')
    expect(pageInput.hasAttribute(FILE_TAG_ATTR)).toBe(false)
  })

  it('resolves the rebuilt composer scope after a re-render and ignores body-level attachments', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    document.body.appendChild(container)
    // Sayfa genelinde eski/yabancı bir ek göstergesi — kapsam dışı.
    const decoy = document.createElement('img')
    decoy.setAttribute('src', 'data:image/png;base64,AAAA')
    decoy.setAttribute('data-attachment', '')
    document.body.appendChild(decoy)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Çerçeve sarmalayıcıları yeniden oluşturdu; giriş düğümü aynı kaldı
      // (Angular'da gözlenen davranış). Eski kapsam kökü artık bağlı değil.
      container.remove()
      const rebuilt = document.createElement('div')
      rebuilt.setAttribute('data-composer-body', '')
      rebuilt.appendChild(makeComposer(token))
      rebuilt.appendChild(input)
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,BBBB')
      rebuilt.appendChild(preview)
      document.body.appendChild(rebuilt)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    // Yeniden oluşturma sonrası kapsam çözümlemesi body'ye düşmedi: yalnızca
    // yeni composer kapsamındaki 1 ek sayıldı (decoy + preview = 2 değil).
    expect(harness.states.length).toBeGreaterThan(0)
    const state = harness.states[harness.states.length - 1]
    expect(state.ready).toBe(true)
    expect(state.attachments).toBe(1)
    expect(state.newBlobAttachments).toBe(1)
  }, 20000)

  it('stops widening at the composer container instead of reaching a sibling profile input', async () => {
    const token = TOKEN
    // Geniş bir üst sarmalayıcı: composer kapsayıcısı + kapsayıcı dışı
    // profil yükleme girişi. Eski ata zinciri kapsayıcı dışına taşıp
    // profil girişini seçebilirdi; sınır kuralı kapsayıcıda durur.
    const wrapper = document.createElement('div')
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const profileInput = makeFileInput('image/png')
    profileInput.id = 'profile-upload'
    wrapper.appendChild(container)
    wrapper.appendChild(profileInput)
    document.body.appendChild(wrapper)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('file_input_not_found')
    expect(harness.setFilesCalls).toHaveLength(0)
    expect(profileInput.hasAttribute(FILE_TAG_ATTR)).toBe(false)
  })

  it('excludes a scoped input whose accept does not match the transferred mime type', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    // Yalnızca JPEG kabul eden giriş PNG aktarımına uygun değildir.
    container.appendChild(makeFileInput('image/jpeg'))
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('file_input_not_found')
    expect(harness.setFilesCalls).toHaveLength(0)
  })

  it('applies when a previous attachment is preserved and a new preview is added', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'data:image/png;base64,OLDOLD')
    container.appendChild(previous)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,NEWNEW')
      container.appendChild(preview)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    const state = harness.states[harness.states.length - 1]
    expect(state.lostAttachments).toBe(0)
    expect(state.attachments).toBe(2)
  })

  it('reports uncertain when the previous attachment was replaced by the new preview', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'data:image/png;base64,OLDOLD')
    container.appendChild(previous)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Eski görsel silinir, yerine yeni önizleme gelir: toplam sayı aynı.
      previous.remove()
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,NEWNEW')
      container.appendChild(preview)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('uncertain')
    expect(result.verifyResult).toBe('attachment_lost')
    expect(harness.states.length).toBeGreaterThan(0)
    expect(harness.states[harness.states.length - 1].lostAttachments).toBe(1)
  }, 20000)

  it('preserves a previous attachment across a re-render with the same preview source', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'data:image/png;base64,OLDOLD')
    container.appendChild(previous)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Tam yeniden oluşturma: önceki ek yeni düğümle ama aynı kaynakla
      // geri yerleşir; düğüm kimliği değişimi kayıp sayılmamalıdır.
      container.remove()
      const rebuilt = document.createElement('div')
      rebuilt.setAttribute('data-composer-body', '')
      rebuilt.appendChild(makeComposer(token))
      rebuilt.appendChild(input)
      const previousAgain = document.createElement('img')
      previousAgain.setAttribute('src', 'data:image/png;base64,OLDOLD')
      rebuilt.appendChild(previousAgain)
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,NEWNEW')
      rebuilt.appendChild(preview)
      document.body.appendChild(rebuilt)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    const state = harness.states[harness.states.length - 1]
    expect(state.lostAttachments).toBe(0)
    expect(state.attachments).toBe(2)
  }, 20000)

  /** `naturalWidth/Height` jsdom'da 0'dır; görselin yüklenmesini taklit eder. */
  function installLoadableSize(
    image: HTMLImageElement,
    state: { width: number; height: number }
  ): void {
    Object.defineProperty(image, 'naturalWidth', {
      configurable: true,
      get: () => state.width
    })
    Object.defineProperty(image, 'naturalHeight', {
      configurable: true,
      get: () => state.height
    })
  }

  it('keeps a previously attached preview when its dimensions load during the transfer', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'data:image/png;base64,OLDOLD')
    container.appendChild(previous)
    document.body.appendChild(container)
    // Başlangıçta önizleme henüz yüklenmedi: boyut bilinmiyor.
    const size = { width: 0, height: 0 }
    installLoadableSize(previous, size)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Görsel yüklendi: naturalWidth/Height 0'dan gerçek değere geçti.
      size.width = 64
      size.height = 64
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,NEWNEW')
      container.appendChild(preview)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    const state = harness.states[harness.states.length - 1]
    expect(state.lostAttachments).toBe(0)
    expect(state.attachments).toBe(2)
  })

  it('does not count a renewed blob URL for the same unlabelled preview as a loss', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'blob:https://chatgpt.com/old-preview')
    container.appendChild(previous)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Aynı görsel yeniden oluşturuldu: yeni blob URL'si + yüklenmiş boyut.
      previous.remove()
      const renewed = document.createElement('img')
      renewed.setAttribute('src', 'blob:https://chatgpt.com/new-preview')
      installLoadableSize(renewed, { width: 64, height: 64 })
      container.appendChild(renewed)
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,NEWNEW')
      container.appendChild(preview)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    const state = harness.states[harness.states.length - 1]
    expect(state.lostAttachments).toBe(0)
    expect(state.attachments).toBe(2)
  })

  it('still detects a previous preview replaced by a different-sized blob image', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'blob:https://chatgpt.com/old-preview')
    installLoadableSize(previous, { width: 50, height: 50 })
    container.appendChild(previous)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Eski görsel silinir, yerine farklı boyutlu iki yeni görsel gelir:
      // toplam sayı artar ama eski ek gerçekten kaybolmuştur.
      previous.remove()
      const replacement = document.createElement('img')
      replacement.setAttribute('src', 'blob:https://chatgpt.com/replacement')
      installLoadableSize(replacement, { width: 300, height: 200 })
      container.appendChild(replacement)
      const preview = document.createElement('img')
      preview.setAttribute('src', 'blob:https://chatgpt.com/preview')
      installLoadableSize(preview, { width: 100, height: 100 })
      container.appendChild(preview)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('uncertain')
    expect(result.verifyResult).toBe('attachment_lost')
    expect(harness.states.length).toBeGreaterThan(0)
    expect(harness.states[harness.states.length - 1].lostAttachments).toBe(1)
  }, 20000)

  it('keeps a labelled previous preview when only hover metadata changes', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    const previous = document.createElement('img')
    previous.setAttribute('src', 'data:image/png;base64,OLDOLD')
    previous.setAttribute('alt', 'foto.png')
    previous.setAttribute('title', 'foto.png')
    const size = { width: 0, height: 0 }
    installLoadableSize(previous, size)
    container.appendChild(previous)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Geçici metadata + gecikmeli boyut: kimlik değişmemeli.
      previous.setAttribute('title', 'diğer başlık')
      size.width = 40
      size.height = 40
      const preview = document.createElement('img')
      preview.setAttribute('src', 'data:image/png;base64,NEWNEW')
      container.appendChild(preview)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    const state = harness.states[harness.states.length - 1]
    expect(state.lostAttachments).toBe(0)
  })

  it('never counts body-level attachments when the composer scope cannot be resolved', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png')
    container.appendChild(input)
    document.body.appendChild(container)

    // Kapsam dışı bir ek: kapsam çözülemezse sayılmamalı.
    const decoy = document.createElement('img')
    decoy.setAttribute('src', 'data:image/png;base64,AAAA')
    decoy.setAttribute('data-attachment', '')
    document.body.appendChild(decoy)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = () => {
      // Tam yeniden oluşturma: composer kimlik etiketi ve giriş de yenilendi.
      container.remove()
      const rebuilt = document.createElement('div')
      const newComposer = document.createElement('div')
      newComposer.setAttribute('contenteditable', 'true')
      rebuilt.appendChild(newComposer)
      rebuilt.appendChild(makeFileInput('image/png'))
      document.body.appendChild(rebuilt)
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('uncertain')
    expect(harness.states.length).toBeGreaterThan(0)
    // Kapsam yoksa belge geneli sayım yapılmaz: gözlenen durum -1'dir.
    expect(harness.states[0].attachments).toBe(-1)
    expect(harness.states[0].ready).toBe(false)
  }, 20000)

  /**
   * ChatGPT'nin gerçek yükleme yaşam döngüsü: önce dosya adını yalnızca
   * kaldırma düğmesinde taşıyan bir yer tutucu, birkaç saniye sonra
   * yüklenmiş önizleme. Sunucu büyük PNG'leri WebP'ye çevirip uzantıyı
   * değiştiriyor; bu yüzden son etiket dosya kökü üzerinden eşleşir.
   */
  function appendLoadingAttachment(container: HTMLElement, fileName: string): HTMLElement {
    const root = document.createElement('div')
    root.className = 'composer-attachment-surface'
    const inset = document.createElement('span')
    inset.className = 'composer-attachment-surface'
    const ring = document.createElement('span')
    ring.className = 'composer-attachment-surface'
    const remove = document.createElement('button')
    remove.className = 'composer-attachment-remove'
    remove.setAttribute('aria-label', `${fileName} ekini kaldır`)
    root.append(inset, ring, remove)
    container.appendChild(root)
    return root
  }

  function finalAttachmentLabel(fileName: string): string {
    return `${fileName.replace(/\.[^.]+$/, '')}.webp`
  }

  function appendFinalAttachment(
    container: HTMLElement,
    fileName: string,
    marker: string
  ): HTMLElement {
    const label = finalAttachmentLabel(fileName)
    const root = document.createElement('div')
    root.className = 'composer-attachment-surface'
    root.setAttribute('role', 'button')
    root.setAttribute('aria-label', label)
    root.setAttribute('data-test-marker', marker)
    const inset = document.createElement('span')
    inset.className = 'composer-attachment-surface'
    const image = document.createElement('img')
    image.className = 'size-full'
    image.setAttribute('alt', label)
    image.setAttribute('src', 'data:image/png;base64,FINAL')
    inset.appendChild(image)
    const ring = document.createElement('span')
    ring.className = 'composer-attachment-surface'
    const remove = document.createElement('button')
    remove.className = 'composer-attachment-remove'
    remove.setAttribute('aria-label', `${label} ekini kaldır`)
    root.append(inset, ring, remove)
    container.appendChild(root)
    return root
  }

  function transferNameFromPath(filePath?: string): string {
    return (filePath ?? '').split(/[\\/]/).at(-1) ?? ''
  }

  it('does not accept the ChatGPT upload placeholder as a completed attachment', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png', true)
    container.appendChild(input)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    let transferName = ''
    let loading: HTMLElement | null = null
    harness.onSetFiles = (filePath) => {
      transferName = transferNameFromPath(filePath)
      loading = appendLoadingAttachment(container, transferName)
      input.dispatchEvent(new Event('change'))
    }
    harness.onBeforeStatePoll = (pollIndex) => {
      // İlk yoklama yer tutucuyu görür; ikinci yoklamada görsel hazırdır.
      if (pollIndex !== 2 || !loading) return
      loading.remove()
      loading = null
      appendFinalAttachment(container, transferName, 'current-final')
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    expect(harness.states.length).toBeGreaterThanOrEqual(2)
    // Yer tutucu yalnızca kaldırma düğmesinde dosya adı taşır: kanıt değildir.
    expect(harness.states[0].fileLinkedNewAttachments).toBe(0)
    expect(harness.states[0].newBlobAttachments).toBe(0)
    // Yüklenmiş önizleme geldikten sonra kanıt oluşur.
    expect(harness.states[harness.states.length - 1].newBlobAttachments).toBe(1)
  }, 20000)

  it('recognizes its transfer identity when a label lists several file names', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png', true)
    container.appendChild(input)
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    harness.onSetFiles = (filePath) => {
      const transferName = transferNameFromPath(filePath)
      const root = appendFinalAttachment(container, transferName, 'multi-name')
      // Bazı platformlar tek etikette birden fazla dosya adı gösterebilir;
      // aktarım kimliği ikinci adda olsa da kanıt sayılmalı.
      root.setAttribute('aria-label', `onceki-ek.png ${finalAttachmentLabel(transferName)}`)
      input.dispatchEvent(new Event('change'))
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
  }, 20000)

  it('keeps a previous attachment that finishes loading during the next transfer', async () => {
    const token = TOKEN
    const container = document.createElement('div')
    container.setAttribute('data-composer-body', '')
    container.appendChild(makeComposer(token))
    const input = makeFileInput('image/png', true)
    container.appendChild(input)
    // Önceki aktarım henüz yer tutucu durumunda: ikinci aktarımın başlangıç
    // parmak izi bu geçici durumu yakalar.
    const previousLoading = appendLoadingAttachment(container, 'quizlab-previous123456.png')
    document.body.appendChild(container)

    const harness: ScopeHarness = { evaluated: [], states: [], setFilesCalls: [] }
    let transferName = ''
    let currentLoading: HTMLElement | null = null
    harness.onSetFiles = (filePath) => {
      transferName = transferNameFromPath(filePath)
      currentLoading = appendLoadingAttachment(container, transferName)
      input.dispatchEvent(new Event('change'))
    }
    harness.onBeforeStatePoll = (pollIndex) => {
      if (pollIndex !== 2) return
      // İlk görsel WebP'ye çevrildi, ikinci görsel de tamamlandı.
      previousLoading.remove()
      appendFinalAttachment(container, 'quizlab-previous123456.png', 'previous-final')
      if (currentLoading) {
        currentLoading.remove()
        currentLoading = null
        appendFinalAttachment(container, transferName, 'current-final')
      }
    }
    installEvaluatingEntry(harness)

    const result = await applyImageViaCdp({
      viewId: 'tab-scope',
      imageDataUrl: PNG_DATA_URL,
      composerToken: token
    })

    expect(result.status).toBe('applied')
    const state = harness.states[harness.states.length - 1]
    expect(state.lostAttachments).toBe(0)
  }, 20000)
})
