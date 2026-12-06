/**
 * The manager is exercised through a stateful registry adapter, so these
 * tests never run `reg.exe` or touch the user's real HKCU entry.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  createShellIntegrationManager,
  extractRegistryValue,
  normalizeWindowsPath,
  parseShellCommand,
  type RegistryQueryResult,
  type ShellIntegrationAdapter
} from '../../../features/shell-open/shellIntegrationManager.js'

const SHELL_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\QuizlabReader'
const SHELL_COMMAND_KEY = `${SHELL_KEY}\\command`
const LEGACY_CLSID_KEY = 'HKCU\\Software\\Classes\\CLSID\\{C7D9E4A1-5B2F-4C8D-9E1F-2A3B4C5D6E7F}'
const PREFERENCE_KEY = 'HKCU\\Software\\Quizlab Reader\\Integrations'
const PREFERENCE_VALUE = 'PdfContextMenu'
const EXE = 'C:\\Users\\Test\\AppData\\Local\\Programs\\Quizlab Reader\\Quizlab Reader.exe'
const OLD_EXE = 'C:\\Old\\Quizlab Reader\\Quizlab Reader.exe'
const VALID_COMMAND = `"${EXE}" "%1"`

vi.mock('electron', () => ({
  app: {
    getLocale: () => 'en',
    getPath: () => EXE,
    isPackaged: true
  }
}))

interface StoredKey {
  default: string | null
  values: Map<string, string>
}

interface AdapterOptions {
  platform?: NodeJS.Platform
  packaged?: boolean
  exePath?: string
  registry?: Record<string, RegistryQueryResult>
  existingPaths?: string[]
  failRun?: (args: string[], call: number) => boolean
  skipWrite?: (args: string[]) => boolean
  failRead?: (key: string, valueName?: string) => boolean
}

/**
 * Small in-memory HKCU-like store. `run` applies the same `reg add`/`reg
 * delete` arguments the production adapter sends, so a failed step leaves the
 * exact partial state a real machine would have.
 */
function createAdapter(options: AdapterOptions = {}) {
  const keys = new Map<string, StoredKey>()
  const readErrors = new Set<string>()
  const exePath = options.exePath ?? EXE
  const existing = new Set(options.existingPaths ?? [EXE])

  for (const [key, result] of Object.entries(options.registry ?? {})) {
    if (result.status === 'ok') {
      keys.set(key, { default: result.value, values: new Map() })
    } else if (result.status === 'error') {
      readErrors.add(key)
    }
  }

  let runCalls = 0
  const run = vi.fn(async (args: string[]) => {
    runCalls += 1
    if (options.failRun?.(args, runCalls)) throw new Error('reg failed')

    const [command, key] = args
    if (command === 'add') {
      if (options.skipWrite?.(args)) return { stdout: '' }
      const mode = args[2]
      const name = mode === '/v' ? args[3] : null
      const dataIndex = args.indexOf('/d')
      const value = dataIndex >= 0 ? (args[dataIndex + 1] ?? '') : ''
      const stored = keys.get(key) ?? { default: null, values: new Map() }
      if (mode === '/ve') stored.default = value
      else if (name) stored.values.set(name, value)
      keys.set(key, stored)
      return { stdout: '' }
    }

    if (command === 'delete') {
      for (const storedKey of keys.keys()) {
        if (storedKey === key || storedKey.startsWith(`${key}\\`)) keys.delete(storedKey)
      }
      readErrors.delete(key)
      return { stdout: '' }
    }

    throw new Error(`unexpected reg command: ${args.join(' ')}`)
  })

  const query = vi.fn(async (key: string, valueName?: string): Promise<RegistryQueryResult> => {
    if (readErrors.has(key) || options.failRead?.(key, valueName)) {
      return { status: 'error', value: null }
    }
    const stored = keys.get(key)
    if (!stored) return { status: 'missing', value: null }
    if (valueName) {
      const value = stored.values.get(valueName)
      return value === undefined ? { status: 'missing', value: null } : { status: 'ok', value }
    }
    return { status: 'ok', value: stored.default }
  })
  const exists = vi.fn((filePath: string) => existing.has(filePath))

  const adapter: ShellIntegrationAdapter = {
    environment: () => ({
      platform: options.platform ?? 'win32',
      packaged: options.packaged ?? true,
      exePath
    }),
    query,
    run,
    exists
  }

  return { adapter, run, query, exists, keys }
}

function installedRegistry(command = VALID_COMMAND, label = 'Open with QuizLab') {
  return {
    [SHELL_KEY]: { status: 'ok' as const, value: label },
    [SHELL_COMMAND_KEY]: { status: 'ok' as const, value: command }
  }
}

describe('parseShellCommand', () => {
  it('accepts the exact command QuizLab writes, including spaces in the path', () => {
    expect(parseShellCommand(VALID_COMMAND)).toEqual({ executable: EXE })
  })

  it('rejects a missing or unquoted %1', () => {
    expect(parseShellCommand(`"${EXE}"`)).toBeNull()
    expect(parseShellCommand(`"${EXE}" %1`)).toBeNull()
  })

  it('rejects single-quoted %1 and extra arguments', () => {
    expect(parseShellCommand(`"${EXE}" '%1'`)).toBeNull()
    expect(parseShellCommand(`"${EXE}" "%1" --extra`)).toBeNull()
  })

  it('rejects unquoted executables and broken quotes', () => {
    expect(parseShellCommand('C:\\QuizLab\\QuizlabReader.exe "%1"')).toBeNull()
    expect(parseShellCommand(`"${EXE}`)).toBeNull()
    expect(parseShellCommand(`"${EXE}" "%1`)).toBeNull()
    expect(parseShellCommand('   ')).toBeNull()
  })
})

describe('extractRegistryValue', () => {
  it('returns the label from a /ve response', () => {
    expect(
      extractRegistryValue(
        'HKEY_CURRENT_USER\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\QuizlabReader\n    (Default)    REG_SZ    Open with QuizLab\n'
      )
    ).toBe('Open with QuizLab')
  })

  it('treats the localized "(value not set)" placeholder as no value', () => {
    expect(
      extractRegistryValue(
        'HKEY_CURRENT_USER\\...\\QuizlabReader\n    (Default)    REG_SZ    (value not set)\n'
      )
    ).toBeNull()
    expect(
      extractRegistryValue(
        'HKEY_CURRENT_USER\\...\\QuizlabReader\n    (Default)    REG_SZ    (değer ayarlanmadı)\n'
      )
    ).toBeNull()
  })

  it('returns null when the response has no REG_SZ value', () => {
    expect(extractRegistryValue('HKEY_CURRENT_USER\\...\\QuizlabReader\n')).toBeNull()
  })
})

describe('normalizeWindowsPath', () => {
  it('compares paths case-insensitively with mixed separators and quotes', () => {
    expect(normalizeWindowsPath(`"${EXE}"`)).toBe(normalizeWindowsPath(EXE.replaceAll('\\', '/')))
    expect(normalizeWindowsPath(`${EXE}\\`)).toBe(normalizeWindowsPath(EXE))
  })

  it('does not conflate a different installation directory', () => {
    expect(normalizeWindowsPath(EXE)).not.toBe(normalizeWindowsPath(OLD_EXE))
  })
})

describe('shell integration status', () => {
  it('reports a valid entry as enabled', async () => {
    const { adapter } = createAdapter({ registry: installedRegistry() })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      supported: true,
      installed: true,
      state: 'enabled',
      canModify: true,
      label: 'Open with QuizLab'
    })
  })

  it('normalises case and separators when comparing the executable path', async () => {
    const { adapter } = createAdapter({
      registry: installedRegistry(`"${EXE.toUpperCase().replaceAll('\\', '/')}" "%1"`)
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      state: 'enabled'
    })
  })

  it('reports a missing entry as disabled', async () => {
    const { adapter } = createAdapter()

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      supported: true,
      installed: false,
      state: 'disabled'
    })
  })

  it('reports an entry pointing at an old installation as needing repair', async () => {
    const { adapter } = createAdapter({
      registry: installedRegistry(`"${OLD_EXE}" "%1"`)
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'repair'
    })
  })

  it.each([
    ['without %1', `"${EXE}"`],
    ['with unquoted %1', `"${EXE}" %1`],
    ['with single-quoted %1', `"${EXE}" '%1'`],
    ['with an extra argument', `"${EXE}" "%1" --extra`],
    ['with an unquoted executable', `${EXE} "%1"`],
    ['with a broken executable quote', `"${EXE}`]
  ])('reports a command %s as needing repair', async (_label, command) => {
    const { adapter } = createAdapter({ registry: installedRegistry(command) })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'repair'
    })
  })

  it('reports a missing executable as needing repair', async () => {
    const { adapter } = createAdapter({
      registry: installedRegistry(),
      existingPaths: []
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'repair'
    })
  })

  it('reports a missing label as needing repair', async () => {
    const { adapter } = createAdapter({
      registry: {
        [SHELL_KEY]: { status: 'ok', value: null },
        [SHELL_COMMAND_KEY]: { status: 'ok', value: VALID_COMMAND }
      }
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'repair'
    })
  })

  it('does not confuse a read failure with a disabled entry', async () => {
    const { adapter } = createAdapter({
      registry: { [SHELL_KEY]: { status: 'error', value: null } }
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: false,
      state: 'unknown'
    })
  })

  it('does not confuse a command read failure with a disabled entry', async () => {
    const { adapter } = createAdapter({
      registry: {
        [SHELL_KEY]: { status: 'ok', value: 'Open with QuizLab' },
        [SHELL_COMMAND_KEY]: { status: 'error', value: null }
      }
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'unknown'
    })
  })

  it('is unsupported outside Windows', async () => {
    const { adapter, query } = createAdapter({ platform: 'darwin' })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      supported: false,
      state: 'unsupported',
      canModify: false
    })
    expect(query).not.toHaveBeenCalled()
  })

  it('reads the real entry in DEV but marks it read-only', async () => {
    const { adapter } = createAdapter({
      packaged: false,
      exePath: 'C:\\dev\\node_modules\\electron\\electron.exe',
      registry: installedRegistry()
    })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      supported: true,
      installed: true,
      state: 'enabled',
      canModify: false
    })
  })
})

describe('shell integration mutations', () => {
  it('records the preference before writing the verb and verifies the result', async () => {
    const { adapter, run, query } = createAdapter()

    await expect(
      createShellIntegrationManager(adapter).install('Open with QuizLab')
    ).resolves.toEqual({ success: true })

    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['add', PREFERENCE_KEY, '/v', PREFERENCE_VALUE, '/d', '1', '/f'],
      ['add', SHELL_KEY, '/ve', '/d', 'Open with QuizLab', '/f'],
      ['add', SHELL_KEY, '/v', 'Icon', '/d', `${EXE},0`, '/f'],
      ['add', SHELL_COMMAND_KEY, '/ve', '/d', VALID_COMMAND, '/f']
    ])
    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'ok',
      value: '1'
    })
  })

  it('records the disabled intent before deleting and verifies the result', async () => {
    const { adapter, run, query } = createAdapter({
      registry: {
        ...installedRegistry(),
        [LEGACY_CLSID_KEY]: { status: 'ok', value: null }
      }
    })

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toEqual({
      success: true
    })

    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['add', PREFERENCE_KEY, '/v', PREFERENCE_VALUE, '/d', '0', '/f'],
      ['delete', SHELL_KEY, '/f'],
      ['delete', LEGACY_CLSID_KEY, '/f']
    ])
    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'ok',
      value: '0'
    })
  })

  it('treats missing keys as already removed instead of failing', async () => {
    const { adapter, run } = createAdapter()

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toEqual({
      success: true
    })

    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['add', PREFERENCE_KEY, '/v', PREFERENCE_VALUE, '/d', '0', '/f']
    ])
  })

  it('refuses to touch anything when the registry state is unknown', async () => {
    const { adapter, run } = createAdapter({
      registry: { [SHELL_KEY]: { status: 'error', value: null } }
    })

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toMatchObject({
      success: false
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses to install from an unpackaged DEV build', async () => {
    const { adapter, run } = createAdapter({ packaged: false })

    await expect(createShellIntegrationManager(adapter).install('x')).resolves.toEqual({
      success: false,
      error: 'unsupported_environment'
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses to install outside Windows', async () => {
    const { adapter, run } = createAdapter({ platform: 'linux' })

    await expect(createShellIntegrationManager(adapter).install('x')).resolves.toEqual({
      success: false,
      error: 'unsupported_platform'
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses to remove from an unpackaged DEV build', async () => {
    const { adapter, run } = createAdapter({ packaged: false })

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toEqual({
      success: false,
      error: 'unsupported_environment'
    })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('partial operation recovery', () => {
  it('does not report success when the label is written but the command fails', async () => {
    const { adapter, query } = createAdapter({
      failRun: (args) => args[0] === 'add' && args[1] === SHELL_COMMAND_KEY
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.install('Open with QuizLab')).resolves.toMatchObject({
      success: false
    })

    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'ok',
      value: '1'
    })
    await expect(query(SHELL_KEY)).resolves.toEqual({
      status: 'ok',
      value: 'Open with QuizLab'
    })
    await expect(query(SHELL_COMMAND_KEY)).resolves.toEqual({
      status: 'missing',
      value: null
    })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'repair' })
  })

  it('recovers a partial install on retry', async () => {
    let failCommand = true
    const { adapter } = createAdapter({
      failRun: (args) => failCommand && args[0] === 'add' && args[1] === SHELL_COMMAND_KEY
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.install('Open with QuizLab')).resolves.toMatchObject({
      success: false
    })
    failCommand = false

    await expect(manager.install('Open with QuizLab')).resolves.toEqual({ success: true })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'enabled' })
  })

  it('recovers a verb that exists while the preference is still missing', async () => {
    let failPreference = true
    const { adapter, query } = createAdapter({
      registry: installedRegistry(),
      failRun: (args) => failPreference && args[0] === 'add' && args[1] === PREFERENCE_KEY
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.install('Open with QuizLab')).resolves.toMatchObject({
      success: false
    })
    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'missing',
      value: null
    })

    failPreference = false
    await expect(manager.install('Open with QuizLab')).resolves.toEqual({ success: true })
    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'ok',
      value: '1'
    })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'enabled' })
  })

  it('writes no shell keys when the preference cannot be written', async () => {
    const { adapter, run } = createAdapter({
      failRun: (args) => args[0] === 'add' && args[1] === PREFERENCE_KEY
    })

    await expect(
      createShellIntegrationManager(adapter).install('Open with QuizLab')
    ).resolves.toMatchObject({ success: false })

    expect(run.mock.calls.some(([args]) => args[0] === 'add' && args[1] !== PREFERENCE_KEY)).toBe(
      false
    )
  })

  it('does not continue when the preference write cannot be read back', async () => {
    const { adapter, run } = createAdapter({
      skipWrite: (args) => args[0] === 'add' && args[1] === PREFERENCE_KEY
    })

    await expect(
      createShellIntegrationManager(adapter).install('Open with QuizLab')
    ).resolves.toMatchObject({ success: false, error: 'preference_verification_failed' })

    expect(run.mock.calls.some(([args]) => args[0] === 'add' && args[1] !== PREFERENCE_KEY)).toBe(
      false
    )
  })

  it('does not claim success when the post-install status read fails', async () => {
    let shellReads = 0
    const { adapter } = createAdapter({
      failRead: (key) => {
        if (key !== SHELL_KEY) return false
        shellReads += 1
        return shellReads === 2
      }
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.install('Open with QuizLab')).resolves.toEqual({
      success: false,
      error: 'verification_failed'
    })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'enabled' })
  })

  it('removes the menu even when legacy cleanup fails, and retries it later', async () => {
    let failLegacy = true
    const { adapter, query } = createAdapter({
      registry: {
        ...installedRegistry(),
        [LEGACY_CLSID_KEY]: { status: 'ok', value: null }
      },
      failRun: (args) => failLegacy && args[0] === 'delete' && args[1] === LEGACY_CLSID_KEY
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.remove()).resolves.toEqual({ success: true })

    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'ok',
      value: '0'
    })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'disabled' })
    await expect(query(LEGACY_CLSID_KEY)).resolves.toEqual({
      status: 'ok',
      value: null
    })

    failLegacy = false
    await expect(manager.remove()).resolves.toEqual({ success: true })
    await expect(query(LEGACY_CLSID_KEY)).resolves.toEqual({
      status: 'missing',
      value: null
    })
  })

  it('leaves the verb enabled when the disabled preference cannot be written', async () => {
    const { adapter } = createAdapter({
      registry: installedRegistry(),
      failRun: (args) => args[0] === 'add' && args[1] === PREFERENCE_KEY
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.remove()).resolves.toMatchObject({ success: false })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'enabled' })
  })

  it('does not claim removal when the post-remove status read fails', async () => {
    let shellReads = 0
    const { adapter } = createAdapter({
      registry: installedRegistry(),
      failRead: (key) => {
        if (key !== SHELL_KEY) return false
        shellReads += 1
        return shellReads === 3
      }
    })
    const manager = createShellIntegrationManager(adapter)

    await expect(manager.remove()).resolves.toEqual({
      success: false,
      error: 'verification_failed'
    })
    await expect(manager.getStatus()).resolves.toMatchObject({ state: 'disabled' })
  })
})
