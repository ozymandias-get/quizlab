/**
 * Click betiği sürekliliği: doğrulanmış composer düğümü submit akışına
 * taşınır; betiğin iç keşfi farklı composer'a geçemez.
 *
 * Senaryolar gerçek üretilmiş betiği jsdom sayfasında çalıştırır (mock
 * sonuç döndürmez): iki composer varken tıklama yalnızca doğrulanmış
 * composer'ın butonuna gider; buton beklenirken composer değişirse submit
 * hiç denenmez.
 */
import { generateClickSendScript } from '@electron/features/automation/automationScripts'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const FAST_BUDGET = {
  submitBudgetMs: 2000,
  unconfiguredButtonProbeMs: 250,
  stableBlockedExitMs: 250,
  observeAttempts: 3,
  observeIntervalMs: 10,
  rejectedControlRetryMs: 20
} as const

let restoreLayout: (() => void) | null = null

function stubLayout(): () => void {
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 32
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 32
  })
  return () => {
    if (width) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width)
    if (height) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height)
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  delete (window as typeof window & { __quizlabReaderAutomationCache?: unknown })
    .__quizlabReaderAutomationCache
  restoreLayout = stubLayout()
})

afterEach(() => {
  restoreLayout?.()
  restoreLayout = null
  vi.useRealTimers()
})

describe('clickSend composer continuity', () => {
  it('clicks only the verified composer button when another composer is present', async () => {
    document.body.innerHTML = `
      <form id="other-form">
        <textarea id="other-input">other draft</textarea>
        <button id="other-send" type="submit">Send</button>
      </form>
      <form id="verified-form">
        <textarea id="verified-input" data-quizlab-cdp-node="qznode-good">verified draft</textarea>
        <button id="verified-send" type="submit">Send</button>
      </form>
    `
    const otherClicks = vi.fn()
    const verifiedClicks = vi.fn()
    const verifiedInput = document.getElementById('verified-input') as HTMLTextAreaElement
    document.getElementById('other-send')?.addEventListener('click', (event) => {
      event.preventDefault()
      otherClicks()
    })
    document.getElementById('verified-send')?.addEventListener('click', (event) => {
      event.preventDefault()
      verifiedClicks()
      verifiedInput.value = ''
    })

    const script = generateClickSendScript(
      { input: '#verified-input', button: '#verified-send', submitMode: 'click' },
      { ...FAST_BUDGET, composerNodeId: 'qznode-good' }
    )
    const result = await window.eval(script)

    expect(result.success).toBe(true)
    expect(verifiedClicks).toHaveBeenCalledTimes(1)
    expect(otherClicks).not.toHaveBeenCalled()
  }, 10000)

  it('refuses to submit when the verified composer is replaced while waiting for the button', async () => {
    document.body.innerHTML = `
      <form id="verified-form">
        <textarea id="verified-input" data-quizlab-cdp-node="qznode-good">verified draft</textarea>
      </form>
    `
    const verifiedForm = document.getElementById('verified-form') as HTMLElement
    const otherClicks = vi.fn()

    // Buton beklenirken doğrulanmış composer kaldırılır ve başka bir
    // composer kullanılabilir gönder butonuyla belirir.
    setTimeout(() => {
      verifiedForm.remove()
      const otherForm = document.createElement('form')
      otherForm.innerHTML = `
        <textarea id="other-input">other draft</textarea>
        <button id="other-send" type="submit">Send</button>
      `
      document.body.appendChild(otherForm)
      otherForm.querySelector('#other-send')?.addEventListener('click', (event) => {
        event.preventDefault()
        otherClicks()
      })
    }, 150)

    const script = generateClickSendScript(
      { input: '#verified-input', button: 'button[type="submit"]', submitMode: 'click' },
      { ...FAST_BUDGET, composerNodeId: 'qznode-good' }
    )
    const result = await window.eval(script)

    expect(result.success).toBe(false)
    expect(result.error).toBe('composer_changed')
    expect(otherClicks).not.toHaveBeenCalled()
  }, 10000)
})
