/**
 * Shared VM plumbing for the extension contract tests.
 *
 * The worker harnesses (`extensionBridgeContract`, `extensionSelectorLifecycle`)
 * and the panel harness (`extensionPopupContract`) all run the plain-JavaScript
 * extension in a `vm` context against fake Chrome APIs. What they genuinely
 * share is only the sandbox mechanics collected here: the passthrough globals
 * a service-worker/panel script expects, the `importScripts` resolver that
 * evaluates the worker's `lib/` files in the same context, and the
 * log-capturing console. The fake Chrome objects themselves stay in each test
 * file: the bridge contract pins protocol semantics (cookie pattern matching,
 * HMAC verification, tracked WebCrypto), the lifecycle test uses permissive
 * stubs, and the panel test drives a fake DOM — unifying those would weaken
 * the assertions instead of strengthening them.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

/** The folder Chrome loads the unpacked extension from. */
const EXTENSION_DIR = path.join(process.cwd(), 'extensions/quizlab-session-extension')

/** One captured console line, as the harnesses record it. */
export interface CapturedLog {
  level: string
  message: string
}

/** A console that records into `logs` instead of the test output. */
export function createCapturingConsole(logs: CapturedLog[]): {
  log: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
} {
  const record =
    (level: string) =>
    (...args: unknown[]): void => {
      logs.push({ level, message: args.map(String).join(' ') })
    }
  return { log: record('log'), warn: record('warn'), error: record('error') }
}

/**
 * Runs extension scripts in `context`, in the given order.
 *
 * The service worker loads its shared helpers with `importScripts`; a VM
 * context has no service-worker globals, so the same files are evaluated in
 * the same context instead.
 */
export function runExtensionScripts(context: vm.Context, files: readonly string[]): void {
  for (const file of files) {
    const scriptPath = path.join(EXTENSION_DIR, file)
    vm.runInContext(readFileSync(scriptPath, 'utf-8'), context, { filename: scriptPath })
  }
}

export interface ExtensionContextOptions {
  chrome: unknown
  fetch: unknown
  /** Overrides the host `crypto` (the bridge contract tracks pending signatures through it). */
  crypto?: unknown
  /** Overrides the host console (pass `createCapturingConsole(logs)` to record). */
  console?: unknown
  /** Overrides the host timers (the bridge contract registers fake timers by hand). */
  setTimeout?: unknown
  clearTimeout?: unknown
  /** Shares the host `Date` (needed when the test drives time with fake timers). */
  shareHostDate?: boolean
  /**
   * Passes the host intrinsics a service-worker script expects (`crypto`,
   * `TextEncoder`, `AbortSignal`, `URL`). Worker harnesses opt in; the panel
   * harness deliberately runs without them, as it did before this helper.
   */
  hostIntrinsics?: boolean
  /** Installs the `importScripts` resolver (worker contexts only). */
  importScripts?: boolean
  /** Extra globals, e.g. the panel's fake `document`. */
  extraGlobals?: Record<string, unknown>
}

/**
 * Builds the `vm` context every extension harness runs its scripts in:
 * the fake Chrome API and fetch this test provides, plus the host intrinsics
 * (`TextEncoder`, `AbortSignal`, `URL`) and timers the extension code expects
 * a browser context to have.
 */
export function createExtensionVmContext(options: ExtensionContextOptions): vm.Context {
  let context: vm.Context
  const sandbox: Record<string, unknown> = {
    chrome: options.chrome,
    fetch: options.fetch,
    console: options.console ?? console,
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout: options.clearTimeout ?? clearTimeout,
    setInterval,
    clearInterval,
    ...options.extraGlobals
  }
  if (options.hostIntrinsics === true) {
    sandbox.crypto = options.crypto ?? globalThis.crypto
    sandbox.TextEncoder = globalThis.TextEncoder
    sandbox.AbortSignal = globalThis.AbortSignal
    sandbox.URL = globalThis.URL
  }
  if (options.shareHostDate === true) sandbox.Date = globalThis.Date
  if (options.importScripts === true) {
    sandbox.importScripts = (...files: string[]) => runExtensionScripts(context, files)
  }
  context = vm.createContext(sandbox)
  return context
}
