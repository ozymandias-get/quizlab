/**
 * The manager is exercised through its registry adapter, so these tests never
 * run `reg.exe` or touch the user's real HKCU entry.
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

interface AdapterOptions {
  platform?: NodeJS.Platform
  packaged?: boolean
  exePath?: string
  registry?: Record<string, RegistryQueryResult>
  existingPaths?: string[]
  failRunCall?: number
}

function createAdapter(options: AdapterOptions = {}) {
  const registry = options.registry ?? {}
  const existing = new Set(options.existingPaths ?? [EXE])
  let runCalls = 0

  const run = vi.fn(async (_args: string[]) => {
    runCalls += 1
    if (options.failRunCall === runCalls) throw new Error('reg failed')
    return { stdout: '' }
  })
  const query = vi.fn(async (key: string): Promise<RegistryQueryResult> => {
    return registry[key] ?? { status: 'missing', value: null }
  })
  const exists = vi.fn((filePath: string) => existing.has(filePath))

  const adapter: ShellIntegrationAdapter = {
    environment: () => ({
      platform: options.platform ?? 'win32',
      packaged: options.packaged ?? true,
      exePath: options.exePath ?? EXE
    }),
    query,
    run,
    exists
  }

  return { adapter, run, query, exists }
}

function installedRegistry(command = VALID_COMMAND, label = 'Open with QuizLab') {
  return {
    [SHELL_KEY]: { status: 'ok' as const, value: label },
    [SHELL_COMMAND_KEY]: { status: 'ok' as const, value: command }
  }
}

describe('parseShellCommand', () => {
  it('reads a quoted executable and requires the %1 file argument', () => {
    expect(parseShellCommand(VALID_COMMAND)).toEqual({
      executable: EXE,
      hasFileArg: true
    })
  })

  it('reports a command without %1', () => {
    expect(parseShellCommand(`"${EXE}"`)).toEqual({
      executable: EXE,
      hasFileArg: false
    })
  })

  it('rejects an unterminated quote and an empty command', () => {
    expect(parseShellCommand(`"${EXE}`)).toBeNull()
    expect(parseShellCommand('   ')).toBeNull()
  })

  it('parses an unquoted executable so a broken value can be repaired', () => {
    expect(parseShellCommand('C:\\QuizLab\\QuizlabReader.exe "%1"')).toEqual({
      executable: 'C:\\QuizLab\\QuizlabReader.exe',
      hasFileArg: true
    })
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

  it('reports a command without %1 as needing repair', async () => {
    const { adapter } = createAdapter({ registry: installedRegistry(`"${EXE}"`) })

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'repair'
    })
  })

  it('reports a malformed command as needing repair', async () => {
    const { adapter } = createAdapter({
      registry: installedRegistry(`"${EXE}`)
    })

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
  it('installs label, icon, command and preference in order', async () => {
    const { adapter, run } = createAdapter()

    await expect(
      createShellIntegrationManager(adapter).install('Open with QuizLab')
    ).resolves.toEqual({ success: true })

    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['add', SHELL_KEY, '/ve', '/d', 'Open with QuizLab', '/f'],
      ['add', SHELL_KEY, '/v', 'Icon', '/d', `${EXE},0`, '/f'],
      ['add', SHELL_COMMAND_KEY, '/ve', '/d', VALID_COMMAND, '/f'],
      ['add', PREFERENCE_KEY, '/v', 'PdfContextMenu', '/d', '1', '/f']
    ])
  })

  it('does not write success when a step of the install fails', async () => {
    const { adapter, run } = createAdapter({ failRunCall: 3 })

    await expect(
      createShellIntegrationManager(adapter).install('Open with QuizLab')
    ).resolves.toMatchObject({ success: false })

    expect(run).toHaveBeenCalledTimes(3)
    expect(run.mock.calls.some(([args]) => String(args[1]) === PREFERENCE_KEY)).toBe(false)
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

  it('removes both the verb and the legacy CLSID, then records the preference', async () => {
    const { adapter, run } = createAdapter({
      registry: {
        ...installedRegistry(),
        [LEGACY_CLSID_KEY]: { status: 'ok', value: null }
      }
    })

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toEqual({
      success: true
    })

    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['delete', SHELL_KEY, '/f'],
      ['delete', LEGACY_CLSID_KEY, '/f'],
      ['add', PREFERENCE_KEY, '/v', 'PdfContextMenu', '/d', '0', '/f']
    ])
  })

  it('treats missing keys as already removed instead of failing', async () => {
    const { adapter, run } = createAdapter()

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toEqual({
      success: true
    })

    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['add', PREFERENCE_KEY, '/v', 'PdfContextMenu', '/d', '0', '/f']
    ])
  })

  it('does not write a disabled preference when the registry cannot be read', async () => {
    const { adapter, run } = createAdapter({
      registry: { [SHELL_KEY]: { status: 'error', value: null } }
    })

    await expect(createShellIntegrationManager(adapter).remove()).resolves.toMatchObject({
      success: false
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
