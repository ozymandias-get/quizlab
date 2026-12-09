/**
 * The automatic discovery script is the only discovery code that runs inside
 * the managed Electron view, and automatic discovery only ever invokes its
 * static mode (see selectorAutoDiscoveryIntegration). These tests prove the
 * static generator and the composer pair-verification script on a real DOM
 * rather than by string inspection.
 */
import { afterEach, describe, expect, it } from 'vitest'

import { generateDiscoverComposerScript } from '../../../features/automation/automationScripts/generators/discoverComposer.js'
import { generateVerifyLocatorScript } from '../../../features/automation/automationScripts/generators/verifyLocator.js'

interface VerifyAttempt {
  matchedSelector?: string
  pairWithComposer?: boolean
  elementKey?: number
}

interface VerifyResult {
  attempts?: VerifyAttempt[]
  error?: string
}

async function runButtonPairCheck(
  buttonSelectors: string[],
  composerSelectors: string[]
): Promise<VerifyResult> {
  const script = generateVerifyLocatorScript({
    field: 'button',
    selectors: buttonSelectors,
    fingerprint: { tag: 'button', type: 'submit' },
    composerInput: {
      selectors: composerSelectors,
      fingerprint: { tag: 'textarea', placeholder: 'Message' }
    }
  })
  return (await (0, eval)(script)) as VerifyResult
}

interface DiscoveryResult {
  stage: string
  cancelled: boolean
  input: { selector: string; candidates: string[] } | null
  button: { selector: string; candidates: string[] } | null
  inputEvidence: { score: number; scoreGap: number; rejected: string | null } | null
  buttonEvidence: { score: number; scoreGap: number; rejected: string | null } | null
  pairEvidence: { score: number; rejected: boolean } | null
  error?: string
}

function stubRect(el: Element, top: number, left: number, width: number, height: number): void {
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      toJSON: () => ({})
    }) as DOMRect
}

function buildPage(options: { initialText?: string; buttonOnText?: boolean } = {}) {
  document.body.innerHTML = ''
  Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
  const shell = document.createElement('div')
  shell.setAttribute('data-composer-body', '')
  const composer = document.createElement('div')
  composer.id = 'prompt-textarea'
  composer.setAttribute('contenteditable', 'true')
  composer.setAttribute('role', 'textbox')
  composer.setAttribute('aria-label', 'Ask anything')
  composer.innerHTML = '<p><br></p>'
  if (options.initialText) composer.textContent = options.initialText
  const controls = document.createElement('div')
  shell.append(composer, controls)
  document.body.append(shell)
  stubRect(shell, 700, 0, 800, 120)
  stubRect(composer, 720, 20, 600, 48)
  stubRect(controls, 720, 640, 120, 48)

  if (options.buttonOnText !== false) {
    const sync = () => {
      const text = composer.textContent || ''
      const existing = controls.querySelector('[data-testid="send"]')
      if (text.length > 0 && !existing) {
        const button = document.createElement('button')
        button.setAttribute('data-testid', 'send')
        button.setAttribute('type', 'submit')
        button.setAttribute('aria-label', 'Send message')
        stubRect(button, 722, 730, 40, 40)
        controls.append(button)
      } else if (text.length === 0 && existing) {
        existing.remove()
      }
    }
    sync()
    new MutationObserver(sync).observe(composer, {
      childList: true,
      subtree: true,
      characterData: true
    })
  }

  return { composer, controls, shell }
}

function runStaticScript(): Promise<DiscoveryResult> {
  return (0, eval)(generateDiscoverComposerScript({ mode: 'static' })) as Promise<DiscoveryResult>
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('automatic discovery generator', () => {
  it('finds the composer statically without writing to the page', async () => {
    const { composer } = buildPage({ buttonOnText: false })
    const before = composer.textContent

    const result = await runStaticScript()

    expect(result.error).toBeUndefined()
    expect(result.input?.selector).toBeTruthy()
    expect(result.inputEvidence?.score).toBeGreaterThanOrEqual(55)
    expect(result.button).toBeNull()
    expect(composer.textContent).toBe(before)
  })
})

describe('composer pair verification', () => {
  it('rejects a button from another composer in the same broad container', async () => {
    document.body.innerHTML = ''
    const wide = document.createElement('div')
    wide.setAttribute('data-composer-body', '')
    wide.innerHTML = `
      <textarea id="composer-a"></textarea>
      <button id="send-a" type="submit">Send</button>
      <textarea id="composer-b"></textarea>
      <button id="send-b" type="submit">Send</button>
    `
    document.body.append(wide)
    for (const id of ['composer-a', 'composer-b']) {
      stubRect(document.getElementById(id) as Element, 500, 20, 400, 48)
    }
    for (const id of ['send-a', 'send-b']) {
      stubRect(document.getElementById(id) as Element, 520, 700, 40, 40)
    }

    const wrong = await runButtonPairCheck(['#send-b'], ['#composer-a'])
    expect(wrong.error).toBeUndefined()
    expect(wrong.attempts?.[0]).toMatchObject({
      matchedSelector: '#send-b',
      pairWithComposer: false
    })
  })

  it('rejects a button owned by a different form inside one composer wrapper', async () => {
    document.body.innerHTML = `
      <div data-composer-body id="wide">
        <form id="composer-form">
          <textarea id="composer"></textarea>
        </form>
        <form id="button-form">
          <button id="send" type="submit">Send</button>
        </form>
      </div>
    `
    stubRect(document.getElementById('wide') as Element, 500, 0, 600, 160)
    stubRect(document.getElementById('composer') as Element, 510, 20, 400, 48)
    stubRect(document.getElementById('send') as Element, 620, 700, 40, 40)

    const result = await runButtonPairCheck(['#send'], ['#composer'])
    expect(result.error).toBeUndefined()
    expect(result.attempts?.[0]).toMatchObject({
      matchedSelector: '#send',
      pairWithComposer: false
    })
  })

  it('rejects a button from a separate composer container', async () => {
    document.body.innerHTML = ''
    document.body.innerHTML = `
      <div data-composer-body>
        <textarea id="composer-a"></textarea>
        <button id="send-a" type="submit">Send</button>
      </div>
      <div data-composer-body>
        <textarea id="composer-b"></textarea>
        <button id="send-b" type="submit">Send</button>
      </div>
    `
    for (const id of ['composer-a', 'composer-b']) {
      stubRect(document.getElementById(id) as Element, 500, 20, 400, 48)
    }
    for (const id of ['send-a', 'send-b']) {
      stubRect(document.getElementById(id) as Element, 520, 700, 40, 40)
    }

    const wrong = await runButtonPairCheck(['#send-b'], ['#composer-a'])
    expect(wrong.attempts?.[0]?.pairWithComposer).toBe(false)

    const right = await runButtonPairCheck(['#send-a'], ['#composer-a'])
    expect(right.attempts?.[0]?.pairWithComposer).toBe(true)
  })

  it('accepts the send control inside the same form as the only composer', async () => {
    document.body.innerHTML = `
      <form id="composer-form">
        <textarea id="composer"></textarea>
        <button id="send" type="submit">Send</button>
      </form>
    `
    stubRect(document.getElementById('composer') as Element, 500, 20, 400, 48)
    stubRect(document.getElementById('send') as Element, 520, 700, 40, 40)

    const result = await runButtonPairCheck(['#send'], ['#composer'])
    expect(result.attempts?.[0]).toMatchObject({
      matchedSelector: '#send',
      pairWithComposer: true
    })
  })

  it('rejects a button from another editor inside one form', async () => {
    document.body.innerHTML = `
      <form>
        <textarea id="composer-a"></textarea>
        <button id="send-a" type="submit">Send</button>
        <textarea id="composer-b"></textarea>
        <button id="send-b" type="submit">Send</button>
      </form>
    `
    for (const id of ['composer-a', 'composer-b']) {
      stubRect(document.getElementById(id) as Element, 500, 20, 400, 48)
    }
    for (const id of ['send-a', 'send-b']) {
      stubRect(document.getElementById(id) as Element, 520, 700, 40, 40)
    }

    const wrong = await runButtonPairCheck(['#send-b'], ['#composer-a'])
    expect(wrong.attempts?.[0]?.pairWithComposer).toBe(false)
  })

  it('accepts one composer with nested editable content and ignores hidden, readonly and disabled fields', async () => {
    document.body.innerHTML = `
      <div data-composer-body id="shell">
        <div id="composer" contenteditable="true"><p>Type here</p><div contenteditable="true">nested</div></div>
        <button id="send" type="submit">Send</button>
        <textarea id="readonly" readonly></textarea>
        <textarea id="disabled" disabled></textarea>
        <textarea id="hidden" style="display:none"></textarea>
        <input type="hidden" id="hidden-input" />
      </div>
    `
    stubRect(document.getElementById('shell') as Element, 500, 0, 600, 120)
    stubRect(document.getElementById('composer') as Element, 510, 20, 400, 48)
    stubRect(document.getElementById('send') as Element, 520, 700, 40, 40)
    stubRect(document.getElementById('readonly') as Element, 530, 20, 400, 48)
    stubRect(document.getElementById('disabled') as Element, 540, 20, 400, 48)
    stubRect(document.getElementById('hidden') as Element, 550, 20, 400, 48)

    const result = await runButtonPairCheck(['#send'], ['#composer'])
    expect(result.attempts?.[0]).toMatchObject({
      matchedSelector: '#send',
      pairWithComposer: true
    })
  })

  it('never accepts the same element as both input and button', async () => {
    document.body.innerHTML = `
      <div data-composer-body>
        <textarea id="same"></textarea>
      </div>
    `
    stubRect(document.getElementById('same') as Element, 500, 20, 400, 48)

    const result = await runButtonPairCheck(['#same'], ['#same'])
    expect(result.attempts?.[0]?.pairWithComposer).toBe(false)
  })

  it('keeps working when the composer and send control live in one shadow root', async () => {
    document.body.innerHTML = ''
    const host = document.createElement('div')
    document.body.append(host)
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = `
      <div data-composer-body>
        <textarea id="composer"></textarea>
        <button id="send" type="submit">Send</button>
      </div>
    `
    stubRect(shadow.getElementById('composer') as Element, 500, 20, 400, 48)
    stubRect(shadow.getElementById('send') as Element, 520, 700, 40, 40)

    const result = await runButtonPairCheck(['#send'], ['#composer'])
    expect(result.error).toBeUndefined()
    expect(result.attempts?.[0]).toMatchObject({
      matchedSelector: '#send',
      pairWithComposer: true
    })
  })

  it('treats two selectors for the same real element as one pair', async () => {
    document.body.innerHTML = `
      <div data-composer-body>
        <textarea id="composer" data-testid="composer"></textarea>
        <button id="send" data-testid="send" type="submit">Send</button>
      </div>
    `
    stubRect(document.getElementById('composer') as Element, 500, 20, 400, 48)
    stubRect(document.getElementById('send') as Element, 520, 700, 40, 40)

    const result = await runButtonPairCheck(['#send', '[data-testid="send"]'], ['#composer'])
    const attempts = result.attempts ?? []
    expect(attempts).toHaveLength(2)
    expect(attempts.every((attempt) => attempt.pairWithComposer === true)).toBe(true)
    // Both selectors resolved the exact same element.
    expect(new Set(attempts.map((attempt) => attempt.elementKey)).size).toBe(1)
  })
})
