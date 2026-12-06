/**
 * Production adapter classification, tested through an injected `reg` runner.
 * Exit code 1 is shared by "not found" and access failures, so the adapter
 * must verify the parent branch (walking up only as far as needed) before it
 * reports `missing`.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  createRegistryQuery,
  createShellIntegrationManager,
  type RegRunner,
  type RegistryQueryResult
} from '../../../features/shell-open/shellIntegrationManager.js'

const HKCU_KEY = 'HKCU'
const SOFTWARE_KEY = 'HKCU\\Software'
const CLASSES_KEY = 'HKCU\\Software\\Classes'
const SFA_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations'
const PDF_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf'
const SHELL_PARENT_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell'
const SHELL_KEY = `${SHELL_PARENT_KEY}\\QuizlabReader`
const SHELL_COMMAND_KEY = `${SHELL_KEY}\\command`
const PREFERENCE_KEY = 'HKCU\\Software\\Quizlab Reader\\Integrations'
const PREFERENCE_VALUE = 'PdfContextMenu'
const EXE = 'C:\\Apps\\Quizlab Reader.exe'

vi.mock('electron', () => ({
  app: {
    getLocale: () => 'en',
    getPath: () => EXE,
    isPackaged: true
  }
}))

function exitOne(
  stderr = 'ERROR: The system was unable to find the specified registry key.'
): never {
  throw Object.assign(new Error(stderr), { code: 1, stderr })
}

function longKey(key: string): string {
  return key.replace(/^HKCU\\/i, 'HKEY_CURRENT_USER\\')
}

interface FakeKey {
  readable?: boolean
  default?: string | null
  values?: Record<string, string>
  children?: string[]
}

/**
 * Models the parts of a registry tree that `reg query` exposes: a key can be
 * absent, unreadable, readable with a default value, and readable with
 * children. Children are listed even when the child itself is unreadable.
 */
function treeRunner(tree: Record<string, FakeKey>): RegRunner {
  return vi.fn(async (args: string[]) => {
    const key = args[1]
    const node = tree[key]
    if (!node || node.readable === false) exitOne('HATA: Erişim reddedildi.')

    if (args[2] === '/ve') {
      const value = typeof node.default === 'string' ? node.default : '(value not set)'
      return { stdout: `${longKey(key)}\n    (Default)    REG_SZ    ${value}\n` }
    }

    if (args[2] === '/v') {
      const name = args[3]
      const value = name ? node.values?.[name] : undefined
      if (value === undefined) exitOne()
      return { stdout: `${longKey(key)}\n    ${name}    REG_SZ    ${value}\n` }
    }

    const children = (node.children ?? []).map((child) => `${longKey(key)}\\${child}`)
    return { stdout: [longKey(key), ...children].join('\n') + '\n' }
  }) as RegRunner
}

function readableChain(overrides: Record<string, FakeKey> = {}): Record<string, FakeKey> {
  return {
    [HKCU_KEY]: { children: ['Software'] },
    [SOFTWARE_KEY]: { children: ['Classes'] },
    [CLASSES_KEY]: { children: ['SystemFileAssociations'] },
    [SFA_KEY]: { children: ['.pdf'] },
    [PDF_KEY]: { children: ['shell'] },
    [SHELL_PARENT_KEY]: { children: [] },
    ...overrides
  }
}

function queryWith(tree: Record<string, FakeKey>) {
  return createRegistryQuery(treeRunner(tree))
}

function productionAdapter(
  query: (key: string, valueName?: string) => Promise<RegistryQueryResult>
) {
  const run = vi.fn(async () => ({ stdout: '' }))
  return {
    run,
    adapter: {
      environment: () => ({ platform: 'win32' as const, packaged: true, exePath: EXE }),
      query,
      run,
      exists: () => true
    }
  }
}

describe('production registry query classification', () => {
  it('reads a valid default value', async () => {
    const query = queryWith(readableChain({ [SHELL_KEY]: { default: 'Open with QuizLab' } }))

    await expect(query(SHELL_KEY)).resolves.toEqual({
      status: 'ok',
      value: 'Open with QuizLab'
    })
  })

  it('reports an existing key without a default value as ok/null', async () => {
    const query = queryWith(readableChain({ [SHELL_KEY]: {} }))

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'ok', value: null })
  })

  it('reports a genuinely missing key as missing when its parent is readable', async () => {
    const query = queryWith(readableChain())

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'missing', value: null })
  })

  it('reports missing when the whole parent branch is absent', async () => {
    const tree = readableChain({ [PDF_KEY]: { children: [] } })
    delete tree[SHELL_PARENT_KEY]

    await expect(queryWith(tree)(SHELL_KEY)).resolves.toEqual({
      status: 'missing',
      value: null
    })
  })

  it('reports an existing but unreadable parent as error', async () => {
    const tree = readableChain({
      [SHELL_PARENT_KEY]: { readable: false, children: ['QuizlabReader'] }
    })

    await expect(queryWith(tree)(SHELL_KEY)).resolves.toEqual({
      status: 'error',
      value: null
    })
  })

  it('does not call a deep key missing just because HKCU\\Software is readable', async () => {
    // .pdf exists but cannot be listed; its readable parent still shows it.
    const tree = {
      [HKCU_KEY]: { children: ['Software'] },
      [SOFTWARE_KEY]: { children: ['Classes'] },
      [CLASSES_KEY]: { children: ['SystemFileAssociations'] },
      [SFA_KEY]: { children: ['.pdf'] },
      [PDF_KEY]: { readable: false }
    }

    await expect(queryWith(tree)(SHELL_KEY)).resolves.toEqual({
      status: 'error',
      value: null
    })
  })

  it('does not mistake a sibling with the same prefix for the key', async () => {
    const query = queryWith(
      readableChain({ [SHELL_PARENT_KEY]: { children: ['QuizlabReaderLegacy'] } })
    )

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'missing', value: null })
  })

  it('reports an unexpected parent-listing failure as error', async () => {
    const query = createRegistryQuery(
      vi.fn(async (args: string[]) => {
        if (args[1] === SHELL_KEY) exitOne()
        throw Object.assign(new Error('spawn failed'), { code: 'EACCES' })
      }) as RegRunner
    )

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'error', value: null })
  })

  it('reports a registry process that cannot start as error', async () => {
    const query = createRegistryQuery(
      vi.fn(async () => {
        throw Object.assign(new Error('spawn reg ENOENT'), { code: 'ENOENT' })
      }) as RegRunner
    )

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'error', value: null })
  })

  it('reports a missing named value as missing without an ancestor walk', async () => {
    const query = queryWith(readableChain({ [PREFERENCE_KEY]: { values: {} } }))

    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'missing',
      value: null
    })
  })

  it('reads a named value', async () => {
    const query = queryWith(
      readableChain({ [PREFERENCE_KEY]: { values: { [PREFERENCE_VALUE]: '1' } } })
    )

    await expect(query(PREFERENCE_KEY, PREFERENCE_VALUE)).resolves.toEqual({
      status: 'ok',
      value: '1'
    })
  })
})

describe('manager with the production query', () => {
  it('reports an unreadable command subkey as unknown, not repair', async () => {
    const tree = readableChain({
      [SHELL_KEY]: { default: 'Open with QuizLab', children: ['command'] },
      [SHELL_COMMAND_KEY]: { readable: false }
    })

    const { adapter } = productionAdapter(queryWith(tree))
    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'unknown'
    })
  })

  it('keeps a genuinely missing verb disabled', async () => {
    const { adapter } = productionAdapter(queryWith(readableChain()))

    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: false,
      state: 'disabled'
    })
  })

  it('aborts remove without writing the preference when the verb is unreadable', async () => {
    const tree = readableChain({
      [SHELL_PARENT_KEY]: { children: ['QuizlabReader'] },
      [SHELL_KEY]: { readable: false }
    })

    const { adapter, run } = productionAdapter(queryWith(tree))
    await expect(createShellIntegrationManager(adapter).remove()).resolves.toMatchObject({
      success: false
    })
    expect(run).not.toHaveBeenCalled()
  })
})
