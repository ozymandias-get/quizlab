import { readFileSync } from 'node:fs'
import vm from 'node:vm'

/**
 * Shared sidepanel VM harness for the extension UI suites.
 *
 * `sidepanel.html` loads the shared host helpers before the panel script; the
 * VM has no script tags, so the same files are evaluated here, in the same
 * order as the HTML. That order has exactly one home — if the HTML gains a
 * lib script, both suites pick it up from here.
 *
 * What stays per-suite (deliberately): the stored seed, the `chrome` object
 * assembly, each suite's `sendMessage` semantics, and the readiness wait —
 * those differ in ways the tests rely on (deferred responses, selector-state
 * routing, ambient globals the panel feature-detects).
 */
export const SIDEPANEL_LIB_FILES: ReadonlyArray<readonly [string, string]> = [
  [
    readFileSync('extensions/quizlab-session-extension/lib/hostPatterns.js', 'utf8'),
    'extensions/quizlab-session-extension/lib/hostPatterns.js'
  ],
  [
    readFileSync('extensions/quizlab-session-extension/lib/profileName.js', 'utf8'),
    'extensions/quizlab-session-extension/lib/profileName.js'
  ],
  [
    readFileSync('extensions/quizlab-session-extension/lib/selectorControls.js', 'utf8'),
    'extensions/quizlab-session-extension/lib/selectorControls.js'
  ],
  [
    readFileSync('extensions/quizlab-session-extension/lib/panelControls.js', 'utf8'),
    'extensions/quizlab-session-extension/lib/panelControls.js'
  ],
  [
    readFileSync('extensions/quizlab-session-extension/sidepanel.js', 'utf8'),
    'extensions/quizlab-session-extension/sidepanel.js'
  ]
]

/** The chrome.storage area both suites backed by one in-memory record. */
export function createSidePanelStorage(seed: Record<string, unknown>): {
  stored: Record<string, unknown>
  area: {
    get: (keys: string | string[]) => Promise<Record<string, unknown>>
    set: (values: Record<string, unknown>) => Promise<Record<string, unknown>>
  }
} {
  const stored: Record<string, unknown> = { ...seed }
  const area = {
    get: async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys]
      const result: Record<string, unknown> = {}
      for (const key of list) {
        if (Object.hasOwn(stored, key)) result[key] = stored[key]
      }
      return result
    },
    set: async (values: Record<string, unknown>) => Object.assign(stored, values)
  }
  return { stored, area }
}

export async function loadSidePanel(options: {
  html: string
  chrome: Record<string, unknown>
  extraGlobals?: Record<string, unknown>
  waitForReady?: () => Promise<void>
}): Promise<vm.Context> {
  document.body.innerHTML = options.html
  const context = vm.createContext({
    document,
    console,
    ...options.extraGlobals,
    chrome: options.chrome
  })
  for (const [source, filename] of SIDEPANEL_LIB_FILES) {
    vm.runInContext(source, context, { filename })
  }
  await options.waitForReady?.()
  return context
}
