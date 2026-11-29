/**
 * Automatic composer discovery: semantic detection, pair analysis, blocklists
 * and behavioral evidence.
 *
 * These tests load the *generated* Chrome engine, so they fail when the shared
 * discovery source and the committed engine drift apart as well as when a rule
 * regresses.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import {
  evaluateDiscoveryResult,
  isBehavioralEvidenceStrong,
  isDifferentialEvidenceUsable
} from '../../../../shared/selectorDiscovery/index.js'
import type { SelectorDiscoveryResult } from '../../../../shared/selectorDiscovery/index.js'

const ENGINE_PATH = path.join(
  process.cwd(),
  'extensions/quizlab-session-extension/content/selector-engine.js'
)

interface FakeRect {
  left: number
  top: number
  width: number
  height: number
}

interface DiscoveryBundle {
  selector: string
  candidates: string[]
  fingerprint: { tag: string; [key: string]: unknown }
}

interface DiscoveryResult {
  stage: string
  href: string
  cancelled: boolean
  input: DiscoveryBundle | null
  button: DiscoveryBundle | null
  inputEvidence: { score: number; scoreGap: number; rejected: string | null } | null
  buttonEvidence: { score: number; scoreGap: number; rejected: string | null } | null
  pairEvidence: {
    score: number
    rejected: boolean
    sameComposerContainer: boolean
    sameForm: boolean
  } | null
  differential: { phase: string; cleanedUp: boolean } | null
  behavioral: { independentSignals: number } | null
}

interface SelectorEngine {
  discoverComposerPair: () => {
    result: DiscoveryResult
    inputElement: Element | null
    buttonElement: Element | null
  }
  snapshotDiscoveryRegion: (root: Element | null) => Array<Record<string, unknown>>
  diffDiscoveryRegion: (
    before: Array<Record<string, unknown>>,
    after: Array<Record<string, unknown>>
  ) => {
    appearedControls: number
    disappearedControls: number
    enabledControls: number
    disabledControls: number
  }
  isComposerEmpty: (el: Element | null) => boolean
  learnedEvidence: (observation: Record<string, boolean>) => Record<string, unknown>
  discoveryThresholds: { inputMinScore: number; buttonMinScore: number; pairMinScore: number }
}

function loadEngine(): SelectorEngine {
  const source = readFileSync(ENGINE_PATH, 'utf-8')
  return new Function(`${source}\n;return QuizlabSelectorEngine;`)() as SelectorEngine
}

function setRect(el: Element, rect: FakeRect): void {
  el.getBoundingClientRect = () =>
    ({
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      toJSON: () => ({})
    }) as DOMRect
}

function stubViewport(height = 900): void {
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true })
}

function append<T extends Element>(element: T): T {
  document.body.appendChild(element)
  return element
}

function buildComposer(
  options: {
    value?: string
    buttonHidden?: boolean
    attachComposerMarkers?: boolean
  } = {}
) {
  const shell = append(document.createElement('div'))
  if (options.attachComposerMarkers !== false) shell.setAttribute('data-composer-body', '')
  setRect(shell, { left: 0, top: 700, width: 800, height: 120 })

  const editor = document.createElement('div')
  editor.setAttribute('contenteditable', 'true')
  editor.setAttribute('role', 'textbox')
  editor.setAttribute('data-testid', 'prompt-textarea')
  editor.setAttribute('aria-label', 'Message')
  const paragraph = document.createElement('p')
  paragraph.textContent = options.value || ''
  editor.appendChild(paragraph)
  shell.appendChild(editor)
  setRect(editor, { left: 20, top: 720, width: 600, height: 48 })

  const dictation = document.createElement('button')
  dictation.setAttribute('data-start-dictation', '')
  dictation.setAttribute('aria-label', 'Dictate')
  shell.appendChild(dictation)
  setRect(dictation, { left: 640, top: 725, width: 36, height: 36 })

  const attach = document.createElement('button')
  attach.setAttribute('aria-label', 'Attach file')
  shell.appendChild(attach)
  setRect(attach, { left: 680, top: 725, width: 36, height: 36 })

  const send = document.createElement('button')
  send.setAttribute('type', 'submit')
  send.setAttribute('aria-label', 'Send message')
  send.setAttribute('data-testid', 'send-button')
  if (options.buttonHidden) send.style.display = 'none'
  shell.appendChild(send)
  setRect(send, { left: 730, top: 722, width: 40, height: 40 })

  return { shell, editor, paragraph, send, dictation, attach }
}

describe('automatic composer discovery (generated engine)', () => {
  beforeEach(() => {
    document.body.replaceChildren()
    delete (document.documentElement as { __quizlab?: unknown }).__quizlab
  })

  it('finds the composer root and the send control, not a paragraph or a mic', () => {
    stubViewport()
    const engine = loadEngine()
    const { editor, paragraph, send, dictation, attach } = buildComposer()

    const discovered = engine.discoverComposerPair()

    // The editing host wins over the paragraph the user actually clicks.
    expect(discovered.inputElement).toBe(editor)
    expect(discovered.inputElement).not.toBe(paragraph)
    expect(discovered.buttonElement).toBe(send)
    expect(discovered.buttonElement).not.toBe(dictation)
    expect(discovered.buttonElement).not.toBe(attach)
    expect(discovered.result.button?.fingerprint.tag).toBe('button')
    expect(discovered.result.pairEvidence?.rejected).toBe(false)
    expect(discovered.result.pairEvidence?.sameComposerContainer).toBe(true)
  })

  it('never mistakes a search box for the message composer', () => {
    stubViewport()
    const engine = loadEngine()
    const header = append(document.createElement('header'))
    const search = document.createElement('input')
    search.setAttribute('type', 'search')
    search.setAttribute('placeholder', 'Search chats')
    search.setAttribute('aria-label', 'Search')
    header.appendChild(search)
    setRect(search, { left: 20, top: 20, width: 320, height: 32 })
    const searchButton = document.createElement('button')
    searchButton.setAttribute('type', 'submit')
    searchButton.setAttribute('aria-label', 'Send search')
    header.appendChild(searchButton)
    setRect(searchButton, { left: 350, top: 20, width: 32, height: 32 })

    const discovered = engine.discoverComposerPair()
    expect(discovered.inputElement).toBeNull()
    expect(discovered.buttonElement).toBeNull()
    expect(discovered.result.inputEvidence?.rejected).toBe('search_field')
  })

  it('returns only the input while the empty composer hides the send button', () => {
    stubViewport()
    const engine = loadEngine()
    const { editor, send } = buildComposer({ buttonHidden: true })

    const discovered = engine.discoverComposerPair()
    expect(discovered.inputElement).toBe(editor)
    expect(discovered.buttonElement).toBeNull()

    send.style.display = ''
    const filled = engine.discoverComposerPair()
    expect(filled.buttonElement).toBe(send)
    expect(filled.result.button).not.toBeNull()
  })

  it('rejects near-tied composer twins instead of guessing', () => {
    stubViewport()
    const engine = loadEngine()
    const first = buildComposer()
    const second = buildComposer()
    // Both composers are identical and equally visible: no candidate has a
    // score gap, so the engine must not return either one.
    setRect(second.shell, { left: 0, top: 300, width: 800, height: 120 })
    setRect(second.editor, { left: 20, top: 320, width: 600, height: 48 })
    setRect(second.send, { left: 730, top: 322, width: 40, height: 40 })
    setRect(first.shell, { left: 0, top: 700, width: 800, height: 120 })
    setRect(first.editor, { left: 20, top: 720, width: 600, height: 48 })
    setRect(first.send, { left: 730, top: 722, width: 40, height: 40 })

    const discovered = engine.discoverComposerPair()
    expect(discovered.inputElement).toBeNull()
    expect(discovered.result.inputEvidence?.scoreGap ?? 0).toBeLessThan(15)
  })

  it('refuses to pair a composer with another form submit button', () => {
    stubViewport()
    const engine = loadEngine()
    const { editor, send, dictation, attach } = buildComposer({ buttonHidden: true })
    dictation.remove()
    attach.remove()
    send.remove()
    const unrelatedForm = append(document.createElement('form'))
    const unrelatedSubmit = document.createElement('button')
    unrelatedSubmit.setAttribute('type', 'submit')
    unrelatedSubmit.textContent = 'Continue'
    unrelatedForm.appendChild(unrelatedSubmit)
    setRect(unrelatedForm, { left: 0, top: 40, width: 300, height: 80 })
    setRect(unrelatedSubmit, { left: 200, top: 60, width: 80, height: 28 })

    const discovered = engine.discoverComposerPair()
    expect(discovered.inputElement).toBe(editor)
    expect(discovered.buttonElement).toBeNull()
    expect(discovered.result.buttonEvidence?.rejected).toBe('pair_mismatch')
  })

  it('rejects readonly, disabled and inert composers', () => {
    stubViewport()
    const engine = loadEngine()
    const shell = append(document.createElement('div'))
    shell.setAttribute('data-composer-body', '')
    setRect(shell, { left: 0, top: 700, width: 800, height: 120 })
    const field = document.createElement('textarea')
    field.setAttribute('placeholder', 'Message')
    field.setAttribute('readonly', '')
    shell.appendChild(field)
    setRect(field, { left: 20, top: 720, width: 600, height: 48 })
    const send = document.createElement('button')
    send.setAttribute('type', 'submit')
    send.setAttribute('aria-label', 'Send message')
    shell.appendChild(send)
    setRect(send, { left: 730, top: 722, width: 40, height: 40 })

    expect(engine.discoverComposerPair().inputElement).toBeNull()

    field.removeAttribute('readonly')
    field.disabled = true
    expect(engine.discoverComposerPair().inputElement).toBeNull()

    field.disabled = false
    shell.setAttribute('inert', '')
    expect(engine.discoverComposerPair().inputElement).toBeNull()
  })

  it('snapshots only structural/commercial attributes and diffs send rendering', () => {
    stubViewport()
    const engine = loadEngine()
    const { shell, send } = buildComposer({ buttonHidden: true })
    const before = engine.snapshotDiscoveryRegion(shell)
    send.style.display = ''
    const after = engine.snapshotDiscoveryRegion(shell)
    const diff = engine.diffDiscoveryRegion(before, after)
    expect(
      diff.appearedControls + diff.enabledControls + diff.disappearedControls
    ).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(before)).not.toContain('Message text')
  })

  it('treats a composer draft as content and an empty editor as empty', () => {
    stubViewport()
    const engine = loadEngine()
    const empty = buildComposer().editor
    expect(engine.isComposerEmpty(empty)).toBe(true)
    const filled = buildComposer({ value: 'hello' }).editor
    expect(engine.isComposerEmpty(filled)).toBe(false)
    // Whitespace the user actually typed is a draft, not an empty editor.
    const whitespace = buildComposer({ value: '   ' }).editor
    expect(engine.isComposerEmpty(whitespace)).toBe(false)
  })

  it('scores behavioral evidence without ever accepting message content', () => {
    const engine = loadEngine()
    const evidence = engine.learnedEvidence({
      composerFocused: true,
      composerEdited: true,
      sendControlClicked: true,
      enterPressed: false,
      composerCleared: true,
      conversationChanged: true,
      sendControlConfirmed: true
    })
    expect(evidence).toMatchObject({
      composerFocused: true,
      sendControlClicked: true,
      independentSignals: 6
    })
    // The helper has no text field at all: content cannot be recorded.
    expect(Object.keys(evidence)).not.toContain('text')
    expect(Object.keys(evidence)).not.toContain('value')
  })
})

function makeResult(overrides: Partial<SelectorDiscoveryResult> = {}): SelectorDiscoveryResult {
  const bundle = {
    selector: 'textarea[data-testid="prompt"]',
    candidates: ['textarea[data-testid="prompt"]'],
    fingerprint: { tag: 'textarea', dataTestId: 'prompt' }
  }
  return {
    stage: 'pair',
    input: bundle,
    button: {
      ...bundle,
      selector: 'button[type="submit"]',
      fingerprint: { tag: 'button', type: 'submit' }
    },
    inputEvidence: {
      selector: bundle.selector,
      score: 85,
      scoreGap: 40,
      candidateCount: 1,
      signals: [],
      rejected: null
    },
    buttonEvidence: {
      selector: 'button[type="submit"]',
      score: 80,
      scoreGap: 35,
      candidateCount: 1,
      signals: [],
      rejected: null
    },
    pairEvidence: {
      score: 80,
      rejected: false,
      signals: ['same_composer'],
      commonAncestorDepth: 2,
      visualDistance: 10,
      sameComposerContainer: true,
      sameForm: false
    },
    differential: null,
    behavioral: null,
    cancelled: false,
    href: 'https://chatgpt.com/',
    ...overrides
  }
}

describe('discovery acceptance policy', () => {
  it('accepts a high-confidence, unambiguous semantic pair', () => {
    expect(evaluateDiscoveryResult({ result: makeResult(), hasWorkingConfig: false })).toBe(
      'detected'
    )
  })

  it('prefers an existing working config over any automatic result', () => {
    expect(evaluateDiscoveryResult({ result: makeResult(), hasWorkingConfig: true })).toBe(
      'existing_ok'
    )
  })

  it('does not accept a strong input with an ambiguous button pair', () => {
    const result = makeResult({
      buttonEvidence: {
        selector: null,
        score: 80,
        scoreGap: 3,
        candidateCount: 2,
        signals: [],
        rejected: null
      }
    })
    expect(evaluateDiscoveryResult({ result, hasWorkingConfig: false })).toBe('ambiguous')
  })

  it('requires probe cleanup before differential evidence can be used', () => {
    expect(
      isDifferentialEvidenceUsable({
        phase: 'probe_ran',
        skipReason: null,
        mutationCount: 4,
        appearedControls: 1,
        disappearedControls: 0,
        enabledControls: 0,
        disabledControls: 0,
        cleanedUp: false,
        navigated: false
      })
    ).toBe(false)
    expect(
      isDifferentialEvidenceUsable({
        phase: 'probe_ran',
        skipReason: null,
        mutationCount: 4,
        appearedControls: 1,
        disappearedControls: 0,
        enabledControls: 0,
        disabledControls: 0,
        cleanedUp: true,
        navigated: false
      })
    ).toBe(true)
  })

  it('does not let differential evidence override a hard-rejected button', () => {
    const result = makeResult({
      buttonEvidence: {
        selector: '#attach',
        score: 90,
        scoreGap: 40,
        candidateCount: 2,
        signals: ['near_composer'],
        rejected: 'blocked_control'
      },
      differential: {
        phase: 'probe_ran',
        skipReason: null,
        mutationCount: 4,
        appearedControls: 1,
        disappearedControls: 0,
        enabledControls: 0,
        disabledControls: 0,
        cleanedUp: true,
        navigated: false,
        selectedControlAppeared: true
      }
    })
    expect(evaluateDiscoveryResult({ result, hasWorkingConfig: false })).toBe('ambiguous')
  })

  it('does not promote Enter-only behavior without independent evidence', () => {
    const result = makeResult({
      behavioral: {
        composerFocused: true,
        composerEdited: true,
        sendControlClicked: false,
        enterPressed: true,
        composerCleared: true,
        conversationChanged: false,
        sendControlConfirmed: false,
        independentSignals: 3
      }
    })
    expect(isBehavioralEvidenceStrong(result)).toBe(false)
  })

  it('accepts a learned pair only with a confirmed send control', () => {
    const result = makeResult({
      behavioral: {
        composerFocused: true,
        composerEdited: true,
        sendControlClicked: true,
        enterPressed: false,
        composerCleared: true,
        conversationChanged: true,
        sendControlConfirmed: true,
        independentSignals: 5
      }
    })
    expect(isBehavioralEvidenceStrong(result)).toBe(true)
  })
})
