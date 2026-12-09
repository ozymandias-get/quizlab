/**
 * Shared guest-DOM stubs for the automation generator suites.
 *
 * Only plain element factories and the generated-engine loader live here —
 * each suite's script-evaluation harness (which globals the generated
 * scripts see, how errors surface) stays in its own file, because those
 * surfaces deliberately differ.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ENGINE_PATH = path.join(
  process.cwd(),
  'extensions/quizlab-session-extension/content/selector-engine.js'
)

/** Loads the generated classic script and returns its public surface. */
export function loadEngine<T>(): T {
  const source = readFileSync(ENGINE_PATH, 'utf-8')
  // `var QuizlabSelectorEngine` is function-scoped inside the wrapper, which is
  // exactly how the injected file exposes it to the next content script.
  return new Function(`${source}\n;return QuizlabSelectorEngine;`)() as T
}

/** Stubs `getBoundingClientRect` with a fixed rect; jsdom reports zeros. */
export function stubRect(
  el: Element,
  top: number,
  left: number,
  width: number,
  height: number
): void {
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

/**
 * The stub collaborator preamble the generated runtime templates expect to
 * find in scope (normally injected by the script preamble). Suites vary the
 * confidence stub and thresholds; everything else is identical.
 */
export function guestStubPreamble(opts: {
  score: number
  level: string
  medium: number
  high?: number
  uniqueElements?: boolean
}): string {
  return `
    const uniqueStrings = (arr) => Array.from(new Set((arr || []).filter(Boolean)));
    const now = () => Date.now();
    const roundMs = (v) => Math.round(v);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const CONFIDENCE_THRESHOLD_MEDIUM = ${opts.medium};
    ${opts.high !== undefined ? `const CONFIDENCE_THRESHOLD_HIGH = ${opts.high};` : ''}
    const getSearchRoots = () => [document];
    const getAutomationCache = () => ({ elements: {}, pageUrl: location.href });
    const isReadyForInteraction = (el) => !!el && el.isConnected;
    const computeConfidenceScore = () => ({ score: ${opts.score}, level: '${opts.level}' });
    const findUniqueSelectorMatch = () => ({ element: null, matchedSelector: null, strategy: 'none' });
    const findElementByFingerprint = () => null;
    const cacheElement = () => {};
    const getCachedElement = () => null;
    const invalidateCacheEntry = () => {};
    const tryChatGptComposerFallback = () => null;
    const tryGeminiComposerFallback = () => null;
    const tryGeminiButtonFallback = () => null;
    ${opts.uniqueElements ? 'const uniqueElements = (arr) => Array.from(new Set(arr));' : ''}
  `
}

/**
 * Keeps a send button present exactly while the composer holds text — the
 * dynamic-button shape automatic discovery must not probe into existence.
 * Returns the sync callback to run once and wire to a MutationObserver.
 */
export function syncSendButton(composer: Element, controls: Element): () => void {
  return () => {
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
}

/** A visible "Send message" button with a measurable size. */
export function makeInteractiveButton(doc: Document = document): HTMLButtonElement {
  const button = doc.createElement('button')
  button.setAttribute('aria-label', 'Send message')
  button.textContent = 'Send'
  Object.defineProperty(button, 'offsetWidth', { configurable: true, value: 120 })
  Object.defineProperty(button, 'offsetHeight', { configurable: true, value: 36 })
  return button
}
