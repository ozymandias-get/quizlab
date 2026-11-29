/**
 * The automatic discovery script is the only discovery code that runs inside
 * the managed Electron view. Its differential mode writes one character, so the
 * safety rules are proven on a real DOM rather than by string inspection.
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
  differential: {
    phase: string
    skipReason: string | null
    appearedControls: number
    enabledControls: number
    cleanedUp: boolean
    navigated: boolean
    selectedControlAppeared?: boolean
  } | null
  probeCleanup?: string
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

function runDifferentialScript(): Promise<DiscoveryResult> {
  return (0, eval)(
    generateDiscoverComposerScript({
      mode: 'differential',
      composerSelectors: ['#prompt-textarea'],
      composerFingerprint: { tag: 'div', role: 'textbox', contentEditable: true },
      probeWindowMs: 300
    })
  ) as Promise<DiscoveryResult>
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

  it('finds the send control by a bounded differential probe and cleans up', async () => {
    const { composer } = buildPage()

    const result = await runDifferentialScript()

    expect(result.stage).toBe('differential')
    expect(result.button?.selector).toBeTruthy()
    // The button bundle and its evidence are captured while the probe text is
    // still in the composer, so the post-cleanup DOM (where the site removes the
    // control again) cannot erase them.
    expect(result.buttonEvidence?.score).toBeGreaterThanOrEqual(55)
    expect(result.differential?.phase).toBe('probe_ran')
    expect(result.differential?.selectedControlAppeared).toBe(true)
    expect(result.differential?.cleanedUp).toBe(true)
    expect(result.probeCleanup).toBe('cleared')
    expect(result.differential?.navigated).toBe(false)
    // The probe character is gone; nothing was submitted.
    expect(composer.textContent).toBe('')
    expect(document.querySelector('[data-testid="send"]')).toBeNull()
  })

  it('keeps a whitespace-only draft instead of treating it as empty', async () => {
    const { composer } = buildPage({ initialText: '   ' })

    const result = await runDifferentialScript()

    expect(result.differential?.phase).toBe('probe_skipped')
    expect(result.differential?.skipReason).toBe('composer_not_empty')
    expect(composer.textContent).toBe('   ')
  })

  it('cancels the probe, removes its character and never submits on Ctrl+Enter', async () => {
    const { composer } = buildPage()
    const promise = runDifferentialScript()
    window.setTimeout(() => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    }, 120)
    const result = await promise

    expect(result.cancelled).toBe(true)
    expect(result.differential?.skipReason).toBe('user_interacting')
    expect(result.probeCleanup).toBe('cleared_after_interaction')
    expect(composer.textContent).toBe('')
    expect(result.button).toBeNull()
  })

  it('cancels a click on an icon-only enough-control during the probe', async () => {
    // A composer whose only control has no label at all: the guard must still
    // recognise it as the send action while the probe character is present.
    document.body.innerHTML = ''
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
    const shell = document.createElement('div')
    shell.setAttribute('data-composer-body', '')
    const composer = document.createElement('div')
    composer.id = 'prompt-textarea'
    composer.setAttribute('contenteditable', 'true')
    composer.setAttribute('role', 'textbox')
    composer.setAttribute('aria-label', 'Message')
    composer.innerHTML = '<p><br></p>'
    const controls = document.createElement('div')
    shell.append(composer, controls)
    document.body.append(shell)
    stubRect(shell, 700, 0, 800, 120)
    stubRect(composer, 720, 20, 600, 48)
    stubRect(controls, 720, 640, 120, 48)
    let iconButton: HTMLButtonElement | null = null
    new MutationObserver(() => {
      const text = composer.textContent || ''
      if (text.length > 0 && !iconButton) {
        iconButton = document.createElement('button')
        stubRect(iconButton, 722, 730, 40, 40)
        controls.append(iconButton)
      } else if (text.length === 0 && iconButton) {
        iconButton.remove()
        iconButton = null
      }
    }).observe(composer, { childList: true, subtree: true, characterData: true })

    const promise = runDifferentialScript()
    window.setTimeout(() => {
      iconButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }, 120)
    const result = await promise

    expect(result.cancelled).toBe(true)
    expect(result.differential?.skipReason).toBe('user_interacting')
    expect(result.probeCleanup).toBe('cleared_after_interaction')
    expect(composer.textContent).toBe('')
    expect(result.button).toBeNull()
  })

  async function runWithUserEdit(edit: (composer: HTMLElement) => void) {
    const { composer } = buildPage()
    const promise = runDifferentialScript()
    window.setTimeout(() => {
      edit(composer)
      try {
        composer.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }))
      } catch {
        // The element may have been replaced; the edit itself is the evidence.
      }
    }, 120)
    const result = await promise
    return { result, composer }
  }

  it('never deletes a user-authored dot that replaced the probe character', async () => {
    const { result, composer } = await runWithUserEdit((element) => {
      element.textContent = '.NET'
    })

    // The leading dot belongs to the user now (select-all + type/paste). The
    // probe cannot prove ownership, so it must not delete it.
    expect(composer.textContent).toBe('.NET')
    expect(result.probeCleanup).toBe('left_external_edit')
    expect(result.button).toBeNull()
  })

  it('never deletes a user-authored lone dot', async () => {
    const { result, composer } = await runWithUserEdit((element) => {
      element.textContent = '.'
    })

    expect(composer.textContent).toBe('.')
    expect(result.probeCleanup).toBe('left_external_edit')
    expect(result.button).toBeNull()
  })

  it('leaves select-all replacement content untouched', async () => {
    const { result, composer } = await runWithUserEdit((element) => {
      element.textContent = 'merhaba dünya'
    })

    expect(composer.textContent).toBe('merhaba dünya')
    expect(result.probeCleanup).toBe('left_external_edit')
  })

  it('leaves pasted text starting with a dot untouched', async () => {
    const { result, composer } = await runWithUserEdit((element) => {
      element.textContent = '.NET Framework nedir?'
    })

    expect(composer.textContent).toBe('.NET Framework nedir?')
    expect(result.probeCleanup).toBe('left_external_edit')
  })

  it('leaves text appended after the probe character untouched', async () => {
    const { result, composer } = await runWithUserEdit((element) => {
      element.textContent = '.hello'
    })

    expect(composer.textContent).toBe('.hello')
    expect(result.probeCleanup).toBe('left_external_edit')
    expect(result.button).toBeNull()
  })

  it('leaves content unchanged when the caret is moved and edited', async () => {
    const { result, composer } = await runWithUserEdit((element) => {
      element.textContent = 'hello.'
    })

    expect(composer.textContent).toBe('hello.')
    expect(result.probeCleanup).toBe('left_external_edit')
  })

  it('does not remove content from a site-replaced editor', async () => {
    const { composer } = buildPage()
    const replacement = document.createElement('div')
    replacement.setAttribute('contenteditable', 'true')
    replacement.textContent = 'yeni içerik'
    const promise = runDifferentialScript()
    window.setTimeout(() => {
      composer.replaceWith(replacement)
      replacement.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }))
    }, 120)
    const result = await promise

    expect(replacement.textContent).toBe('yeni içerik')
    expect(result.probeCleanup).toBe('element_replaced')
    expect(result.button).toBeNull()
  })

  it('skips an active probe inside a real form', async () => {
    const { shell, composer } = buildPage()
    const form = document.createElement('form')
    document.body.appendChild(form)
    form.appendChild(shell)
    let submitted = false
    form.addEventListener('submit', () => {
      submitted = true
    })

    const result = await runDifferentialScript()

    expect(result.differential?.phase).toBe('probe_skipped')
    expect(result.differential?.skipReason).toBe('site_unsafe')
    expect(composer.textContent).toBe('')
    expect(submitted).toBe(false)
  })

  it('documents that an earlier document capture listener still runs', async () => {
    // This is the reason form surfaces are skipped: a capture listener that was
    // registered before the probe runs first. The probe can cancel the default
    // action, but it cannot undo a custom send the site already performed.
    const { composer } = buildPage()
    let earlierListenerRan = false
    const earlier = () => {
      earlierListenerRan = true
    }
    document.addEventListener('keydown', earlier, true)

    try {
      const promise = runDifferentialScript()
      window.setTimeout(() => {
        composer.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        )
      }, 120)
      const result = await promise

      expect(earlierListenerRan).toBe(true)
      expect(result.probeCleanup).toBe('cleared_after_interaction')
      expect(composer.textContent).toBe('')
    } finally {
      document.removeEventListener('keydown', earlier, true)
    }
  })

  it('characterizes that a pre-existing observer can read the probe character', async () => {
    // This is the residual risk that cannot be eliminated from page JS: a
    // MutationObserver registered before the probe sees the temporary character.
    // The guard can only cancel defaults, not an app-level send callback. This
    // is why automatic discovery never invokes the differential mode; the
    // generator is exercised here as a controlled fixture only.
    const { composer } = buildPage()
    let observed: string | null = null
    const observer = new MutationObserver(() => {
      const text = composer.textContent || ''
      if (text) observed = text
    })
    observer.observe(composer, { childList: true, subtree: true, characterData: true })

    try {
      const result = await runDifferentialScript()
      expect(observed).toBe('.')
      // The probe still restores the composer when no user edit happened.
      expect(result.probeCleanup).toBe('cleared')
      expect(composer.textContent).toBe('')
    } finally {
      observer.disconnect()
    }
  })

  it('cancels the probe, removes its character and never submits when the user presses Enter', async () => {
    const { composer } = buildPage()
    let submitted = false
    document.addEventListener(
      'submit',
      () => {
        submitted = true
      },
      true
    )

    const promise = runDifferentialScript()
    window.setTimeout(() => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      )
    }, 120)
    const result = await promise

    expect(result.cancelled).toBe(true)
    expect(result.differential?.skipReason).toBe('user_interacting')
    expect(result.probeCleanup).toBe('cleared_after_interaction')
    // The probe character was removed and no candidate is trusted.
    expect(composer.textContent).toBe('')
    expect(result.button).toBeNull()
    expect(submitted).toBe(false)
  })

  it('refuses to probe a composer that already holds a draft', async () => {
    const { composer } = buildPage({ initialText: 'yarım kalan mesaj' })

    const result = await runDifferentialScript()

    expect(result.differential?.phase).toBe('probe_skipped')
    expect(result.differential?.skipReason).toBe('composer_not_empty')
    expect(composer.textContent).toBe('yarım kalan mesaj')
  })

  it('refuses to probe a focused composer that the user may be typing into', async () => {
    const { composer } = buildPage()
    composer.focus()

    const result = await runDifferentialScript()

    expect(result.differential?.skipReason).toBe('user_interacting')
    expect(composer.textContent).toBe('')
  })

  it('never clears text the user added while the probe was running', async () => {
    const { composer } = buildPage()
    let edited = false
    new MutationObserver(() => {
      if (edited) return
      if (composer.textContent === '.') {
        edited = true
        composer.textContent = '.x'
      }
    }).observe(composer, { childList: true, subtree: true, characterData: true })

    const result = await runDifferentialScript()

    expect(result.differential?.phase).toBe('probe_ran')
    expect(result.differential?.cleanedUp).toBe(false)
    expect(result.probeCleanup).toBe('content_changed')
    expect(composer.textContent).toBe('.x')
  })

  it('stops on an abort signal and reports a cancelled observation', async () => {
    buildPage()
    const script = generateDiscoverComposerScript({
      mode: 'differential',
      composerSelectors: ['#prompt-textarea'],
      composerFingerprint: { tag: 'div', role: 'textbox', contentEditable: true },
      probeWindowMs: 1200
    })
    const promise = (0, eval)(script) as Promise<DiscoveryResult>
    window.setTimeout(() => {
      ;(
        window as typeof window & { __quizlabAbortController?: AbortController }
      ).__quizlabAbortController?.abort()
    }, 150)
    const result = await promise

    expect(result.cancelled).toBe(true)
    expect(result.differential?.navigated).toBe(true)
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
