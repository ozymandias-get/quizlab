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
const { applyTextViaCdp } = await import('../../../features/ai-view/aiViewCdpText.js')
type ManagedAiView = import('../../../features/ai-view/aiViewState.js').ManagedAiView

const COMPOSER_ATTR = 'data-quizlab-cdp-composer'
const NODE_ATTR = 'data-quizlab-cdp-node'
const VIEW_ID = 'tab-text-dom'
const TOKEN = 'qztextdom12345'
const NODE_ID = 'qznode-dom0001'

/**
 * Üretilen odak/seçim/tarama betiklerini gerçek jsdom DOM'unda çalıştırır.
 * `Input.insertText` tarayıcı davranışı taklit edilir: metin odaklı öğenin
 * seçimine yazılır. Böylece seçim kontrolü ve baz-çizgili yanlış-hedef
 * taraması sahte yanıtlarla değil gerçek betik davranışıyla sınanır.
 */
function evaluateInPage(expression: string): unknown {
  const run = new Function(`return ${expression}`) as () => unknown
  return run()
}

interface TextHarness {
  insertCalls: string[]
  duplicateInsert?: boolean
  onFocusCheck?: () => void
  onInsertText?: (text: string) => void
}

function simulateInsertText(harness: TextHarness, text: string): void {
  const active = document.activeElement
  const times = harness.duplicateInsert ? 2 : 1
  for (let attempt = 0; attempt < times; attempt++) {
    if (active instanceof HTMLTextAreaElement) {
      const start = active.selectionStart ?? active.value.length
      const end = active.selectionEnd ?? start
      active.value = active.value.slice(0, start) + text + active.value.slice(end)
      active.setSelectionRange(start + text.length, start + text.length)
    } else if (active) {
      const selection = window.getSelection()
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
      if (!range) return
      range.deleteContents()
      const node = document.createTextNode(text)
      range.insertNode(node)
      const caret = document.createRange()
      caret.setStartAfter(node)
      caret.collapse(true)
      selection?.removeAllRanges()
      selection?.addRange(caret)
    }
  }
}

function installEvaluatingEntry(harness: TextHarness) {
  let attached = false
  const fakeDebugger = {
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    isAttached: () => attached,
    on: vi.fn(),
    removeListener: vi.fn(),
    sendCommand: vi.fn(
      async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
        if (method === 'Runtime.evaluate') {
          const expression = String(params?.expression ?? '')
          if (expression.includes('__quizlabFocusCheck')) harness.onFocusCheck?.()
          const value = evaluateInPage(expression)
          return { result: { value } }
        }
        if (method === 'Input.insertText') {
          const text = String(params?.text ?? '')
          harness.insertCalls.push(text)
          simulateInsertText(harness, text)
          harness.onInsertText?.(text)
          return {}
        }
        return {}
      }
    )
  }

  const entry = {
    viewId: VIEW_ID,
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
  views.set(VIEW_ID, entry)
  return { entry, fakeDebugger }
}

function setupTextareas(composerValue: string, otherValue: string) {
  const other = document.createElement('textarea')
  other.id = 'other'
  other.value = otherValue
  const composer = document.createElement('textarea')
  composer.id = 'composer'
  composer.value = composerValue
  composer.setAttribute(COMPOSER_ATTR, TOKEN)
  composer.setAttribute(NODE_ATTR, NODE_ID)
  document.body.append(other, composer)
  return { other, composer }
}

afterEach(() => {
  views.clear()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('CDP text expressions in a real DOM', () => {
  it('appends to the tagged composer while another field already holds the same text', async () => {
    const { other, composer } = setupTextareas('taslak', 'metin')
    const harness: TextHarness = { insertCalls: [] }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('applied')
    expect(composer.value).toBe('taslak\n\nmetin')
    expect(other.value).toBe('metin')
    expect(harness.insertCalls).toHaveLength(1)
  })

  it('aborts before inserting when the caret moved after preparation', async () => {
    const { composer } = setupTextareas('taslak', '')
    const harness: TextHarness = {
      insertCalls: [],
      onFocusCheck: () => {
        // Kullanıcı hazırlıktan sonra imleci başa taşır.
        composer.setSelectionRange(0, 0)
      }
    }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('focus_moved_before_insert')
    expect(harness.insertCalls).toHaveLength(0)
    expect(composer.value).toBe('taslak')
  })

  it('aborts before inserting when focus moved to another field', async () => {
    const { other, composer } = setupTextareas('taslak', '')
    const harness: TextHarness = {
      insertCalls: [],
      onFocusCheck: () => {
        other.focus()
      }
    }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('not_started')
    expect(result.reason).toBe('focus_moved_before_insert')
    expect(harness.insertCalls).toHaveLength(0)
    expect(composer.value).toBe('taslak')
    expect(other.value).toBe('')
  })

  it('reports partial when the insertion lands twice', async () => {
    const { composer } = setupTextareas('', '')
    const harness: TextHarness = { insertCalls: [], duplicateInsert: true }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('partial')
    expect(harness.insertCalls).toHaveLength(1)
    expect(composer.value).toBe('metinmetin')
  })

  it('ignores a DOM reorder when another field already held the payload', async () => {
    const { other, composer } = setupTextareas('taslak', 'metin')
    other.id = 'other-field'
    const harness: TextHarness = {
      insertCalls: [],
      onInsertText: () => {
        // Araya yeni bir alan girer: eski diğer alanın DOM indeksi kayar.
        const inserted = document.createElement('textarea')
        inserted.id = 'inserted-field'
        document.body.prepend(inserted)
      }
    }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('applied')
    expect(composer.value).toBe('taslak\n\nmetin')
    expect(other.value).toBe('metin')
  })

  it('ignores a re-rendered other field with the same attributes and payload', async () => {
    const { other, composer } = setupTextareas('taslak', 'metin')
    other.id = 'other-field'
    const harness: TextHarness = {
      insertCalls: [],
      onInsertText: () => {
        // Diğer alan yeniden oluşturulur: aynı öznitelikler, yeni düğüm.
        const rebuilt = document.createElement('textarea')
        rebuilt.id = 'other-field'
        rebuilt.value = 'metin'
        other.replaceWith(rebuilt)
      }
    }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('applied')
    expect(composer.value).toBe('taslak\n\nmetin')
  })

  it('still detects the payload growing in another field when the DOM order shifted', async () => {
    const { other, composer } = setupTextareas('taslak', 'metin')
    other.id = 'other-field'
    const harness: TextHarness = {
      insertCalls: [],
      onInsertText: () => {
        const inserted = document.createElement('textarea')
        inserted.id = 'inserted-field'
        document.body.prepend(inserted)
        // Metin ayrıca başka alana da yazıldı: geçiş sayısı 1 → 2.
        other.value = 'metin metin'
      }
    }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('uncertain')
    expect(result.reason).toBe('insert_landed_elsewhere')
    expect(composer.value).toBe('taslak\n\nmetin')
  })

  it('appends into a contenteditable composer with the prepared end caret', async () => {
    const other = document.createElement('textarea')
    other.value = 'metin'
    const composer = document.createElement('div')
    composer.setAttribute('contenteditable', 'true')
    composer.setAttribute('role', 'textbox')
    composer.setAttribute(COMPOSER_ATTR, TOKEN)
    composer.setAttribute(NODE_ATTR, NODE_ID)
    composer.textContent = 'taslak'
    document.body.append(other, composer)
    const harness: TextHarness = { insertCalls: [] }
    installEvaluatingEntry(harness)

    const result = await applyTextViaCdp({
      viewId: VIEW_ID,
      text: 'metin',
      append: true,
      composerToken: TOKEN
    })

    expect(result.status).toBe('applied')
    expect(composer.textContent).toBe('taslak\n\nmetin')
    expect(other.value).toBe('metin')
  })
})
