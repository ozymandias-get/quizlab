import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

import {
  QUIZLAB_DEV_EXTENSION_ID,
  QUIZLAB_DEV_EXTENSION_NAME,
  QUIZLAB_DEV_EXTENSION_ORIGIN,
  QUIZLAB_DEV_EXTENSION_PUBLIC_KEY,
  QUIZLAB_EXTENSION_ID,
  QUIZLAB_EXTENSION_ORIGIN,
  extensionOriginForEnvironment
} from '../../../../shared/constants/extensionRelease.js'
import { deriveExtensionIdFromKey } from '../../../features/native-messaging/nativeMessagingOrigin.js'
import { describe, expect, it } from 'vitest'

const EXT_DIR = path.join(process.cwd(), 'extensions/quizlab-session-extension')
const MANIFEST_PATH = path.join(EXT_DIR, 'manifest.json')
const PANEL_HTML_PATH = path.join(EXT_DIR, 'sidepanel.html')
const PANEL_JS_PATH = path.join(EXT_DIR, 'sidepanel.js')

/**
 * The host permissions of the extension.
 *
 * A dropped host permission silently breaks every site, so the list is pinned
 * here: every change of the manifest has to keep it exactly as it is.
 */
const HOST_PERMISSIONS = [
  'https://google.com/*',
  'https://*.google.com/*',
  // Google's SID/HSID/APISID are not Secure; Chrome exposes a plain cookie
  // only under an http pattern, so the https ones alone import an incomplete
  // Google session.
  'http://google.com/*',
  'http://*.google.com/*',
  'https://*.chatgpt.com/*',
  'https://*.openai.com/*',
  'https://*.claude.ai/*',
  'https://*.anthropic.com/*',
  'https://*.deepseek.com/*',
  'https://*.qwenlm.ai/*',
  'https://*.qwen.ai/*',
  'https://*.kimi.com/*',
  'https://*.moonshot.cn/*',
  'https://*.microsoft.com/*',
  'https://*.microsoftonline.com/*',
  'https://*.live.com/*',
  'https://*.cloud.microsoft/*',
  'https://*.grok.com/*',
  'https://*.x.com/*',
  'https://*.mistral.ai/*',
  'https://*.perplexity.ai/*',
  'https://*.huggingface.co/*',
  'https://*.manus.im/*',
  'http://127.0.0.1/*'
]

/** The permissions a user-added site is granted at runtime. */
const OPTIONAL_HOST_PERMISSIONS = ['http://*/*', 'https://*/*']

/**
 * The fingerprint of the key of the manifest.
 *
 * The key pins the id of the extension, so it must not change. It is a public
 * key and a very long one, so the test compares its fingerprint instead of the
 * key itself: a changed key has a changed fingerprint.
 */
const EXTENSION_KEY_FINGERPRINT = '698e03b01f313fcca0734933940403db5f9e0b42edeb81448181fc34b0da1750'

/** The fingerprint of a value of the manifest. */
function fingerprint(value: string | undefined): string {
  return createHash('sha256')
    .update(value ?? '')
    .digest('hex')
}

interface ExtensionManifest {
  name?: string
  version?: string
  description?: string
  key?: string
  permissions?: string[]
  host_permissions?: string[]
  optional_host_permissions?: string[]
  icons?: Record<string, string>
  action?: {
    default_title?: string
  }
  side_panel?: {
    default_path?: string
  }
}

/** Reads a file of the extension, or an empty string when it is not there yet. */
function readExtensionFile(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf-8')
  } catch {
    return ''
  }
}

function readManifest(): ExtensionManifest {
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as ExtensionManifest
  } catch {
    return {}
  }
}

const manifest = readManifest()
const panelHtml = readExtensionFile(PANEL_HTML_PATH)
const panelJs = readExtensionFile(PANEL_JS_PATH)
const panelControlsJs = readExtensionFile(path.join(EXT_DIR, 'lib/panelControls.js'))

interface SiteTarget {
  label?: string
  siteId: string
  cookieDomains: string[]
}

interface FakeElement {
  tagName: string
  className: string
  type: string
  textContent: string
  children: FakeElement[]
  addEventListener(type: string, handler: () => void): void
  appendChild(child: FakeElement): FakeElement
  replaceChildren(...children: FakeElement[]): void
  click(): void
}

interface LogEntry {
  level: string
  message: string
}

/** A DOM element the panel can render into. */
function createElement(tagName: string): FakeElement {
  const listeners = new Map<string, Array<() => void>>()
  const element: FakeElement = {
    tagName: tagName.toUpperCase(),
    className: '',
    type: '',
    textContent: '',
    children: [],
    addEventListener(type, handler) {
      const handlers = listeners.get(type) ?? []
      handlers.push(handler)
      listeners.set(type, handlers)
    },
    appendChild(child) {
      element.children.push(child)
      return child
    },
    replaceChildren(...children) {
      element.children = [...children]
    },
    click() {
      for (const handler of listeners.get('click') ?? []) handler()
    }
  }
  return element
}

/** Every element below `element` that matches the predicate. */
function findAll(
  element: FakeElement,
  predicate: (candidate: FakeElement) => boolean
): FakeElement[] {
  const found = predicate(element) ? [element] : []
  for (const child of element.children) found.push(...findAll(child, predicate))
  return found
}

/** The text of an element and of everything below it. */
function textOf(element: FakeElement): string {
  return [element.textContent, ...element.children.map(textOf)].filter(Boolean).join(' ')
}

/**
 * Whether a granted origin pattern covers a requested one.
 *
 * A wildcard host covers the host itself and every subdomain of it, and the
 * blanket https pattern covers every https origin.
 */
function covers(granted: string, requested: string): boolean {
  if (granted === requested) return true
  if (granted === 'https://*/*') return true
  const wildcard = /^https:\/\/\*\.([^/]+)\/\*$/.exec(granted)
  if (!wildcard) return false
  const host = wildcard[1]
  return requested === `https://${host}/*` || requested === `https://*.${host}/*`
}

interface PopupHarnessOptions {
  /** The site list the service worker persisted; `null` means there is none. */
  targets?: SiteTarget[] | null
  /** The origin patterns Chrome has already granted. */
  granted?: string[]
  /** What the user answers when Chrome asks for the permission. */
  requestAnswer?: boolean
  /** The permissions API fails instead of answering. */
  permissionsThrow?: boolean
  /** The request throws instead of answering. */
  requestThrows?: boolean
  /** The browser has no session storage; the list is in the local storage. */
  localStorageOnly?: boolean
}

interface PermissionRequest {
  origins: string[]
  /** Whether the request was made while a click was being handled. */
  duringGesture: boolean
}

interface PopupHarness {
  readonly list: FakeElement
  readonly status: FakeElement
  readonly requestCalls: PermissionRequest[]
  readonly permissionQueries: string[]
  readonly storageQueries: string[]
  readonly cookieAccesses: string[]
  readonly networkCalls: string[]
  readonly logs: LogEntry[]
  settle(): Promise<void>
  click(element: FakeElement): void
}

const DEFAULT_TARGETS: SiteTarget[] = [
  { siteId: 'chatgpt', cookieDomains: ['.chatgpt.com', '.openai.com'] },
  { siteId: 'custom:wiki', cookieDomains: ['.wiki.example.com'] }
]

const DEFAULT_GRANTED = ['https://*.chatgpt.com/*', 'https://*.openai.com/*']

/**
 * Runs the panel against a fake Chrome and a fake DOM.
 *
 * The extension is plain JavaScript without a build step, so it cannot be
 * imported by the test runner. It is executed in a sandbox instead: the fake
 * Chrome records the permission questions and the fake DOM records what the
 * panel rendered, which lets the test pin the behaviour the user depends on.
 */
function createHarness(options: PopupHarnessOptions = {}): PopupHarness {
  const granted = [...(options.granted ?? DEFAULT_GRANTED)]
  const requestCalls: PermissionRequest[] = []
  const permissionQueries: string[] = []
  const storageQueries: string[] = []
  const cookieAccesses: string[] = []
  const networkCalls: string[] = []
  const logs: LogEntry[] = []

  const targets = options.targets === undefined ? DEFAULT_TARGETS : options.targets
  const requestAnswer = options.requestAnswer ?? true
  const permissionsThrow = options.permissionsThrow === true
  const requestThrows = options.requestThrows === true
  const localStorageOnly = options.localStorageOnly === true
  let gestureActive = false

  const status = createElement('p')
  const list = createElement('ul')
  const elements = new Map<string, FakeElement>([
    ['status', status],
    ['sites', list]
  ])

  /**
   * The storage areas of the browser.
   *
   * The service worker writes the site list into the session storage and falls
   * back to the local storage when the browser has no session storage. The
   * local store therefore holds the list only in that case.
   */
  function buildStorage(): Record<string, unknown> {
    const stores: Record<string, unknown> = {}
    if (!localStorageOnly) {
      stores.session = {
        get: async (key: string) => {
          storageQueries.push(key)
          return targets === null ? {} : { [key]: targets }
        }
      }
    }
    stores.local = {
      get: async (key: string) => {
        storageQueries.push(`local:${key}`)
        if (!localStorageOnly || targets === null) return {}
        return { [key]: targets }
      }
    }
    return stores
  }

  const fakeChrome = {
    runtime: { id: 'quizlab-popup-test' },
    storage: buildStorage(),
    permissions: {
      contains: async (query: { origins?: string[] }) => {
        const origins = query.origins ?? []
        permissionQueries.push(...origins)
        if (permissionsThrow) throw new Error('the permissions API is not available')
        return origins.some((origin) => granted.some((pattern) => covers(pattern, origin)))
      },
      request: (query: { origins?: string[] }) => {
        const origins = query.origins ?? []
        requestCalls.push({ origins: [...origins], duringGesture: gestureActive })
        if (requestThrows) throw new Error('the permission request failed')
        if (!requestAnswer) return Promise.resolve(false)
        for (const origin of origins) granted.push(origin)
        return Promise.resolve(true)
      }
    },
    get cookies() {
      cookieAccesses.push('chrome.cookies')
      throw new Error('the panel must not touch the cookies')
    }
  }

  const fakeDocument = {
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement: (tagName: string) => createElement(tagName)
  }

  const context = vm.createContext({
    chrome: fakeChrome,
    document: fakeDocument,
    fetch: async (url: string) => {
      networkCalls.push(String(url))
      throw new Error('the panel must not use the network')
    },
    console: {
      log: (...args: unknown[]) => logs.push({ level: 'log', message: args.map(String).join(' ') }),
      warn: (...args: unknown[]) =>
        logs.push({ level: 'warn', message: args.map(String).join(' ') }),
      error: (...args: unknown[]) =>
        logs.push({ level: 'error', message: args.map(String).join(' ') })
    },
    setTimeout: (callback: () => void, delay?: number) => setTimeout(callback, delay),
    clearTimeout: (id: number) => clearTimeout(id)
  })

  // sidepanel.html loads the shared helpers before the panel script; the
  // VM has no script tags, so the same files are evaluated first here, in
  // the same order.
  for (const libFile of [
    'lib/hostPatterns.js',
    'lib/profileName.js',
    'lib/selectorControls.js',
    'lib/panelControls.js'
  ]) {
    const libPath = path.join(EXT_DIR, libFile)
    vm.runInContext(readFileSync(libPath, 'utf-8'), context, { filename: libPath })
  }

  vm.runInContext(panelJs, context, { filename: PANEL_JS_PATH })

  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 3; turn++) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  return {
    list,
    status,
    requestCalls,
    permissionQueries,
    storageQueries,
    cookieAccesses,
    networkCalls,
    logs,
    settle,
    click(element) {
      gestureActive = true
      try {
        element.click()
      } finally {
        gestureActive = false
      }
    }
  }
}

/** The buttons the panel rendered. */
function buttonsOf(element: FakeElement): FakeElement[] {
  return findAll(element, (candidate) => candidate.tagName === 'BUTTON')
}

/** The title of a rendered site row. */
function titleOf(element: FakeElement): string {
  const title = findAll(element, (candidate) => candidate.className === 'site-name')[0]
  return title?.textContent ?? ''
}

describe('extension side panel', () => {
  it('is registered as the extension side panel', () => {
    // The toolbar button opens the side panel instead of a popup, so there is
    // one surface and it stays open while the user works in the page.
    expect(manifest.side_panel?.default_path).toBe('sidepanel.html')
    expect(manifest.action).not.toHaveProperty('default_popup')
    expect(manifest.permissions).toContain('sidePanel')
  })

  it('requests the permission from a user gesture', () => {
    expect(panelJs).toContain('chrome.permissions.request')
  })

  it('never writes cookies itself', () => {
    expect(panelJs).not.toContain('chrome.cookies.set')
    expect(panelJs).not.toContain('chrome.cookies')
  })

  it('reads the site list the service worker persisted', () => {
    expect(panelJs).toContain('knownTargets')
  })

  it('renders into the elements the page provides', () => {
    expect(panelHtml).toContain('id="status"')
    expect(panelHtml).toContain('id="sites"')
    expect(panelHtml).toContain('sidepanel.js')
  })

  it('is a plain page that loads nothing from the network', () => {
    expect(panelHtml).not.toMatch(/src="https?:/)
    expect(panelHtml).not.toMatch(/href="https?:/)
  })

  it('offers a pairing form for the separately installed extension', () => {
    expect(panelHtml).toContain('id="pairing-code-input"')
    expect(panelHtml).toContain('id="pair-btn"')
    expect(panelHtml).toContain('id="pair-state"')
    expect(panelControlsJs).toContain("type: 'pair'")
    expect(panelJs).toContain('chrome.storage.local')
    expect(panelHtml).toContain('profile-name-input')
    expect(panelControlsJs).toContain("type: 'set_profile_name'")
  })

  it('keeps the pinned Origin allowlist in sync with the manifest key', () => {
    const derived = deriveExtensionIdFromKey(manifest.key ?? '')
    expect(derived).toBe(QUIZLAB_EXTENSION_ID)
    expect(`chrome-extension://${derived}`).toBe(QUIZLAB_EXTENSION_ORIGIN)
  })

  it('pins a separate stable identity for the development build', () => {
    // The dev build is the same source with another manifest key. The key is
    // public and the id derived from it must never move: the dev source folder
    // has to keep the same Chrome identity between two `npm run dev` runs.
    const derived = deriveExtensionIdFromKey(QUIZLAB_DEV_EXTENSION_PUBLIC_KEY)
    expect(derived).toBe(QUIZLAB_DEV_EXTENSION_ID)
    expect(`chrome-extension://${derived}`).toBe(QUIZLAB_DEV_EXTENSION_ORIGIN)
    expect(QUIZLAB_DEV_EXTENSION_ID).not.toBe(QUIZLAB_EXTENSION_ID)
    expect(QUIZLAB_DEV_EXTENSION_NAME).toBe('Quizlab Site Session Bridge (Dev)')
    // The bridge of each environment accepts exactly one of the two origins.
    expect(extensionOriginForEnvironment('prod')).toBe(QUIZLAB_EXTENSION_ORIGIN)
    expect(extensionOriginForEnvironment('dev')).toBe(QUIZLAB_DEV_EXTENSION_ORIGIN)
  })

  it('keeps the identity of the extension', () => {
    expect(fingerprint(manifest.key)).toBe(EXTENSION_KEY_FINGERPRINT)
    expect(manifest.version).toBe('1.7.0')
    expect(manifest.icons).toEqual({
      '16': 'icons/icon16.png',
      '48': 'icons/icon48.png',
      '128': 'icons/icon128.png'
    })
  })

  it('keeps the host permissions of the manifest', () => {
    expect(manifest.host_permissions).toEqual(HOST_PERMISSIONS)
    expect(manifest.optional_host_permissions).toEqual(OPTIONAL_HOST_PERMISSIONS)
  })

  it('offers the magic selector without a resident content script', () => {
    // Picking needs an on-demand injection; the extension must not declare a
    // content script that runs on every supported page.
    expect(manifest.permissions).toEqual(expect.arrayContaining(['scripting', 'activeTab']))
    expect(manifest).not.toHaveProperty('content_scripts')

    expect(panelHtml).toContain('id="pick-pair-btn"')
    expect(panelHtml).toContain('id="pick-input-btn"')
    expect(panelHtml).toContain('id="pick-button-btn"')
    expect(panelHtml).toContain('id="auto-detect-btn"')
    expect(panelHtml).toContain('id="learn-normal-btn"')
    expect(panelHtml).toContain('id="selector-site"')
    expect(panelHtml).toContain('id="selector-input-status"')
    expect(panelHtml).toContain('id="selector-button-status"')
    expect(panelHtml).toContain('id="selector-preview"')
    const selectorControlsJs = readFileSync(path.join(EXT_DIR, 'lib/selectorControls.js'), 'utf-8')
    expect(selectorControlsJs).toContain("'selector_state'")
    expect(selectorControlsJs).toContain("'selector_start'")
    expect(selectorControlsJs).toContain("'selector_autodiscover'")
    expect(selectorControlsJs).toContain("'selector_learn'")

    expect(existsSync(path.join(EXT_DIR, 'content/picker.js'))).toBe(true)
    expect(existsSync(path.join(EXT_DIR, 'content/pickerDom.js'))).toBe(true)
    expect(existsSync(path.join(EXT_DIR, 'content/selector-engine.js'))).toBe(true)
  })

  it('parses every script it injects or runs', () => {
    // A syntax error in an injected file does not reject executeScript in every
    // Chrome version; the page simply never gets a listener. Parsing the files
    // here is what keeps that from reaching a user.
    for (const file of [
      'background.js',
      'sidepanel.js',
      'lib/bridgeLifecycle.js',
      'lib/bridgeRequests.js',
      'lib/cookieSync.js',
      'lib/magicSelector.js',
      'lib/panelControls.js',
      'lib/profileName.js',
      'lib/selectorControls.js',
      'lib/targetReading.js',
      'content/pickerDom.js',
      'content/picker.js',
      'content/learning.js',
      'content/selector-engine.js'
    ]) {
      const source = readFileSync(path.join(EXT_DIR, file), 'utf-8')
      expect(() => new vm.Script(source, { filename: file })).not.toThrow()
    }
  })

  it('ships the extension inside the app bundle', () => {
    // Settings → Site Sessions copies this folder out of the installed app; a
    // missing entry would make "Install extension" fail only after packaging.
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')) as {
      build?: {
        extraResources?: Array<{ from?: string; to?: string }>
        nsis?: { deleteAppDataOnUninstall?: boolean }
      }
    }
    expect(pkg.build?.extraResources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: 'extensions/quizlab-session-extension',
          to: 'extension'
        })
      ])
    )
    // The installed copy lives in the user data folder; an uninstall must not
    // delete the folder Chrome loads.
    expect(pkg.build?.nsis?.deleteAppDataOnUninstall).toBe(false)
  })

  it('speaks about sites in general and not about Google alone', () => {
    expect(manifest.name).toBe('Quizlab Site Session Bridge')
    expect(manifest.description).not.toContain('Google')
    expect(manifest.description?.toLowerCase()).toContain('site')
  })
})

describe('extension side panel behaviour', () => {
  it('lists the sites the app asks for', async () => {
    const harness = createHarness()
    await harness.settle()

    expect(harness.storageQueries).toContain('knownTargets')
    expect(harness.list.children).toHaveLength(2)
    expect(textOf(harness.list.children[0])).toContain('chatgpt')
    expect(textOf(harness.list.children[1])).toContain('wiki')
  })

  it('offers a button for the site that misses a permission', async () => {
    const harness = createHarness()
    await harness.settle()

    const buttons = buttonsOf(harness.list)
    expect(buttons).toHaveLength(1)
    expect(buttons[0].textContent).toBe('İzin ver')
  })

  it('offers no button for a site that already has its permission', async () => {
    const harness = createHarness()
    await harness.settle()

    const chatgpt = harness.list.children[0]
    expect(buttonsOf(chatgpt)).toHaveLength(0)
    expect(textOf(chatgpt)).toContain('İzin verilmiş')
  })

  it('asks for the wildcard pattern of the host', async () => {
    const harness = createHarness()
    await harness.settle()

    harness.click(buttonsOf(harness.list)[0])

    expect(harness.requestCalls).toHaveLength(1)
    expect(harness.requestCalls[0].origins).toEqual(['https://*.wiki.example.com/*'])
  })

  it('asks for the permission inside the click handler', async () => {
    const harness = createHarness()
    await harness.settle()

    harness.click(buttonsOf(harness.list)[0])

    // The request is recorded before the handler returned: Chrome only grants
    // a runtime permission to a request that comes from a user gesture.
    expect(harness.requestCalls).toHaveLength(1)
    expect(harness.requestCalls[0].duringGesture).toBe(true)
  })

  it('shows the label and requests only the chosen catalogue service during the click', async () => {
    const harness = createHarness({
      targets: [{ siteId: 'poe', label: 'Poe', cookieDomains: ['.poe.com'] }],
      granted: []
    })
    await harness.settle()
    expect(textOf(harness.list)).toContain('Poe')
    expect(harness.requestCalls).toHaveLength(0)
    harness.click(buttonsOf(harness.list)[0])
    expect(harness.requestCalls).toEqual([
      { origins: ['https://*.poe.com/*'], duringGesture: true }
    ])
  })

  it('shows the site as granted after the user allowed it', async () => {
    const harness = createHarness()
    await harness.settle()

    harness.click(buttonsOf(harness.list)[0])
    await harness.settle()

    expect(buttonsOf(harness.list)).toHaveLength(0)
    expect(textOf(harness.list.children[1])).toContain('İzin verilmiş')
  })

  it('asks a host the same way the service worker does', async () => {
    const harness = createHarness()
    await harness.settle()

    expect(harness.permissionQueries).toContain('https://*.wiki.example.com/*')
  })

  it('asks for the host of a site that is only partly granted', async () => {
    // The service worker needs every domain of a site: a site that may be read
    // only partly is a site the app may not import.
    const harness = createHarness({ granted: ['https://*.chatgpt.com/*'] })
    await harness.settle()

    const chatgpt = harness.list.children[0]
    const buttons = buttonsOf(chatgpt)
    expect(buttons).toHaveLength(1)

    harness.click(buttons[0])
    expect(harness.requestCalls[0].origins).toEqual(['https://*.openai.com/*'])
  })

  it('tells the user when the permission was refused', async () => {
    const harness = createHarness({ requestAnswer: false })
    await harness.settle()

    harness.click(buttonsOf(harness.list)[0])
    await harness.settle()

    expect(harness.status.textContent).toContain('İzin verilmedi')
    // The site still misses its permission, so the button is still there.
    expect(buttonsOf(harness.list)).toHaveLength(1)
  })

  it('tells the user when the permission request fails', async () => {
    const harness = createHarness({ requestThrows: true })
    await harness.settle()

    harness.click(buttonsOf(harness.list)[0])
    await harness.settle()

    expect(harness.status.textContent).toContain('İzin verilemedi')
    expect(harness.logs.some((entry) => entry.level === 'warn')).toBe(true)
  })

  it('never renders the internal id of a user-added site', async () => {
    const harness = createHarness()
    await harness.settle()

    // `custom:<id>` is a key of the app, not a name the user knows.
    const custom = harness.list.children[1]
    expect(titleOf(custom)).toBe('wiki.example.com')
    expect(textOf(custom)).not.toContain('custom:wiki')
  })

  it('keeps the readable id of a built-in site', async () => {
    const harness = createHarness()
    await harness.settle()

    expect(titleOf(harness.list.children[0])).toBe('chatgpt')
  })

  it('finds the site list in the local storage when the browser has no session storage', async () => {
    const harness = createHarness({ localStorageOnly: true })
    await harness.settle()

    expect(harness.storageQueries).toContain('local:knownTargets')
    expect(harness.list.children).toHaveLength(2)
  })

  it('reads the session storage when the browser has one', async () => {
    const harness = createHarness()
    await harness.settle()

    // The service worker writes the list into the session storage, so the
    // panel reads it from there and not from the local storage.
    expect(harness.storageQueries).toContain('knownTargets')
    expect(harness.storageQueries).not.toContain('local:knownTargets')
  })

  it('treats a permission it could not read as a missing one', async () => {
    const harness = createHarness({ permissionsThrow: true })
    await harness.settle()

    // A check that fails is a check that did not pass: the service worker
    // refuses the site as well, so the panel has to ask for the permission.
    expect(buttonsOf(harness.list)).toHaveLength(2)
    expect(harness.logs.some((entry) => entry.level === 'warn')).toBe(true)
  })

  it('tells the user to open the app when the extension knows no site yet', async () => {
    const harness = createHarness({ targets: null })
    await harness.settle()

    expect(harness.list.children).toHaveLength(0)
    expect(harness.status.textContent).toContain('Quizlab Reader')
  })

  it('never reads a cookie', async () => {
    const harness = createHarness()
    await harness.settle()

    expect(harness.cookieAccesses).toEqual([])
  })

  it('never asks the network for the site list', async () => {
    const harness = createHarness()
    await harness.settle()

    expect(harness.networkCalls).toEqual([])
  })
})
