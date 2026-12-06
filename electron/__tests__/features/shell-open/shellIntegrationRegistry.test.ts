/**
 * Production adapter classification, tested through an injected `reg` runner.
 * Exit code 1 is shared by "not found" and access failures, so the adapter
 * must verify the parent key (or the hive) before reporting `missing`.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  createRegistryQuery,
  createShellIntegrationManager,
  type RegRunner,
  type RegistryQueryResult
} from '../../../features/shell-open/shellIntegrationManager.js'

const SHELL_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\QuizlabReader'
const SHELL_PARENT_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell'
const SHELL_COMMAND_KEY = `${SHELL_KEY}\\command`
const SHELL_KEY_LONG = SHELL_KEY.replace(/^HKCU\\/, 'HKEY_CURRENT_USER\\')
const SHELL_PARENT_KEY_LONG = SHELL_PARENT_KEY.replace(/^HKCU\\/, 'HKEY_CURRENT_USER\\')
const SHELL_COMMAND_KEY_LONG = `${SHELL_KEY_LONG}\\command`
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

function runner(handler: (args: string[]) => { stdout: string }): RegRunner {
  return vi.fn(async (args: string[]) => handler(args))
}

function queryWith(handler: (args: string[]) => { stdout: string }) {
  return createRegistryQuery(runner(handler))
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
    const query = queryWith((args) => {
      expect(args).toEqual(['query', SHELL_KEY, '/ve'])
      return {
        stdout: `${SHELL_KEY}\n    (Default)    REG_SZ    Open with QuizLab\n`
      }
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({
      status: 'ok',
      value: 'Open with QuizLab'
    })
  })

  it('reports an existing key without a default value as ok/null', async () => {
    const query = queryWith(() => ({
      stdout: `${SHELL_KEY}\n    (Default)    REG_SZ    (value not set)\n`
    }))

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'ok', value: null })
  })

  it('reports a genuinely missing key as missing after the parent listing proves it', async () => {
    const query = queryWith((args) => {
      if (args[1] === SHELL_KEY) exitOne()
      if (args[1] === SHELL_PARENT_KEY) {
        return {
          stdout: `${SHELL_PARENT_KEY_LONG}\n    (Default)    REG_SZ    (value not set)\n`
        }
      }
      throw new Error(`unexpected query: ${args.join(' ')}`)
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'missing', value: null })
  })

  it('does not mistake a sibling with the same prefix for the key', async () => {
    const query = queryWith((args) => {
      if (args[1] === SHELL_KEY) exitOne()
      return {
        stdout: `${SHELL_PARENT_KEY_LONG}\n${SHELL_KEY_LONG}Legacy\n`
      }
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'missing', value: null })
  })

  it('reports missing when the whole parent branch is absent but the hive is readable', async () => {
    const query = queryWith((args) => {
      if (args[1] === 'HKCU\\Software') {
        return {
          stdout: 'HKEY_CURRENT_USER\\Software\nHKEY_CURRENT_USER\\Software\\Classes\n'
        }
      }
      // Both the key and its parent are absent.
      exitOne()
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'missing', value: null })
  })

  it('treats an exit-1 key that the parent still lists as unreadable, not missing', async () => {
    const query = queryWith((args) => {
      if (args[1] === SHELL_KEY) {
        // Localised access error; the text must not drive classification.
        exitOne('HATA: Erişim reddedildi.')
      }
      return {
        stdout: `${SHELL_PARENT_KEY_LONG}\n${SHELL_KEY_LONG}\n`
      }
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'error', value: null })
  })

  it('reports unreadable when the parent listing and the hive probe both fail', async () => {
    const query = queryWith(() => exitOne('HATA: Erişim reddedildi.'))

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'error', value: null })
  })

  it('reports an unexpected parent-listing failure as error', async () => {
    const query = queryWith((args) => {
      if (args[1] === SHELL_KEY) exitOne()
      throw Object.assign(new Error('spawn failed'), { code: 'EACCES' })
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'error', value: null })
  })

  it('reports a registry process that cannot start as error', async () => {
    const query = queryWith(() => {
      throw Object.assign(new Error('spawn reg ENOENT'), { code: 'ENOENT' })
    })

    await expect(query(SHELL_KEY)).resolves.toEqual({ status: 'error', value: null })
  })

  it('reports a missing named value as missing without a parent listing', async () => {
    const query = queryWith(() => exitOne())

    await expect(query(SHELL_KEY, 'PdfContextMenu')).resolves.toEqual({
      status: 'missing',
      value: null
    })
  })

  it('reads a named value', async () => {
    const query = queryWith((args) => {
      expect(args).toEqual(['query', SHELL_KEY, '/v', 'PdfContextMenu'])
      return { stdout: `${SHELL_KEY}\n    PdfContextMenu    REG_SZ    1\n` }
    })

    await expect(query(SHELL_KEY, 'PdfContextMenu')).resolves.toEqual({
      status: 'ok',
      value: '1'
    })
  })
})

describe('manager with the production query', () => {
  it('reports an unreadable command subkey as unknown, not repair', async () => {
    const query = queryWith((args) => {
      if (args[1] === SHELL_KEY && args.length === 3) {
        return {
          stdout: `${SHELL_KEY}\n    (Default)    REG_SZ    Open with QuizLab\n    Icon    REG_SZ    ${EXE},0\n`
        }
      }
      if (args[1] === SHELL_COMMAND_KEY) exitOne('HATA: Erişim reddedildi.')
      if (args[1] === SHELL_PARENT_KEY) {
        return {
          stdout: `${SHELL_PARENT_KEY_LONG}\n${SHELL_KEY_LONG}\n${SHELL_COMMAND_KEY_LONG}\n`
        }
      }
      throw new Error(`unexpected query: ${args.join(' ')}`)
    })

    const { adapter } = productionAdapter(query)
    await expect(createShellIntegrationManager(adapter).getStatus()).resolves.toMatchObject({
      installed: true,
      state: 'unknown'
    })
  })

  it('aborts remove without writing the preference when the verb is unreadable', async () => {
    const query = queryWith((args) => {
      if (args[1] === SHELL_KEY) exitOne('HATA: Erişim reddedildi.')
      return { stdout: `${SHELL_PARENT_KEY_LONG}\n${SHELL_KEY_LONG}\n` }
    })

    const { adapter, run } = productionAdapter(query)
    await expect(createShellIntegrationManager(adapter).remove()).resolves.toMatchObject({
      success: false
    })
    expect(run).not.toHaveBeenCalled()
  })
})
