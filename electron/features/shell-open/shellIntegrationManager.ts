import { execFile } from 'child_process'
import { app } from 'electron'
import { existsSync } from 'fs'
import { promisify } from 'util'

import type { ShellIntegrationStatus } from '../../../shared/types/shellIntegration.js'
import { Logger } from '../../core/logger.js'

const execFileAsync = promisify(execFile)

// Per-user Explorer context-menu konumu. HKCU kullanıldığı için UAC
// gerekmez ve varsayılan PDF handler'ına dokunulmaz — sadece sağ tıkta
// ek bir "QuizLab ile Aç" girdisi çıkar.
const SHELL_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\QuizlabReader'
const SHELL_COMMAND_KEY = `${SHELL_KEY}\\command`

// v6.0.4'e kadar kaydedilen IExplorerCommand COM eklentisinin CLSID'i.
// Artık derlenmiyor/kaydedilmiyor; eski kurulumlarda ölü bir kayıt
// bırakmamak için remove sırasında temizlenir (installer da aynı anahtarı
// siler). Yeni kurulumlarda hiç oluşmaz.
const LEGACY_SHELL_EXT_CLSID_KEY =
  'HKCU\\Software\\Classes\\CLSID\\{C7D9E4A1-5B2F-4C8D-9E1F-2A3B4C5D6E7F}'

/**
 * Kalıcı kullanıcı tercihi. Yalnızca "kullanıcı entegrasyonu bilinçli olarak
 * kapattı mı?" sorusunu yanıtlar; Registry kaydının kendisi gerçek durumun
 * tek kaynağı olmaya devam eder. Installer güncelleme sırasında bu değeri
 * okuyarak kapalı bir entegrasyonu yeniden açmaz.
 */
const PREFERENCE_KEY = 'HKCU\\Software\\Quizlab Reader\\Integrations'
const PREFERENCE_VALUE = 'PdfContextMenu'

export type { ShellIntegrationStatus }

type RegistryQueryStatus = 'ok' | 'missing' | 'error'

export interface RegistryQueryResult {
  status: RegistryQueryStatus
  /** Default value of the key, when the query succeeded. */
  value: string | null
}

interface ShellIntegrationEnvironment {
  platform: NodeJS.Platform
  /** False in `npm run dev`; a DEV toggle must never rewrite a PROD entry. */
  packaged: boolean
  exePath: string
}

export interface ShellIntegrationAdapter {
  environment: () => ShellIntegrationEnvironment
  query: (key: string, valueName?: string) => Promise<RegistryQueryResult>
  run: (args: string[]) => Promise<{ stdout: string }>
  exists: (filePath: string) => boolean
}

export interface ShellIntegrationOperationResult {
  success: boolean
  error?: string
}

export interface ParsedShellCommand {
  executable: string
  /** True only when the command forwards the selected PDF (`%1`). */
  hasFileArg: boolean
}

export function getShellMenuLabel(locale?: string): string {
  const lang = (locale || app.getLocale()).toLowerCase()
  return lang.startsWith('tr') ? 'QuizLab ile Aç' : 'Open with QuizLab'
}

function currentExePath(): string {
  try {
    return app.getPath('exe')
  } catch {
    return process.execPath
  }
}

function isMissingExit(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  // `reg` reports a missing key with exit code 1. Access failures can share
  // that code, but their messages are localized, so this stays the only
  // language-independent signal; any other failure is treated as `error`
  // rather than as a disabled entry.
  return code === 1 || code === '1'
}

/**
 * `reg query KEY /ve` writes `(Default) REG_SZ <data>` for a set default and
 * `(Default) REG_SZ (value not set)` (localized inside the parentheses, hence
 * the pattern) when the key exists without one. Named values are never
 * returned by `/ve`, which matters because a key's `Icon` value is also
 * `REG_SZ` and would otherwise be read as the menu label.
 */
export function extractRegistryValue(stdout: string): string | null {
  const match = /REG_(?:EXPAND_)?SZ\s+(.*)$/m.exec(stdout)
  if (!match) return null
  const value = match[1].trim()
  if (!value || /^\(.*\)$/.test(value)) return null
  return value
}

/**
 * Reads the default value of a key. `/ve` is used deliberately: it makes
 * "key missing" (exit 1) distinguishable from "key present without a default
 * value" (exit 0 + localized placeholder) without parsing error messages.
 */
async function regQuery(key: string, valueName?: string): Promise<RegistryQueryResult> {
  const args = valueName ? ['query', key, '/v', valueName] : ['query', key, '/ve']
  try {
    const { stdout } = await execFileAsync('reg', args, { windowsHide: true })
    return { status: 'ok', value: extractRegistryValue(stdout) }
  } catch (error) {
    return { status: isMissingExit(error) ? 'missing' : 'error', value: null }
  }
}

async function reg(args: string[]): Promise<{ stdout: string }> {
  const result = await execFileAsync('reg', args, { windowsHide: true })
  return { stdout: result.stdout }
}

const defaultAdapter: ShellIntegrationAdapter = {
  environment: () => ({
    platform: process.platform,
    packaged: app.isPackaged,
    exePath: currentExePath()
  }),
  query: regQuery,
  run: reg,
  exists: existsSync
}

/** Normalises a Windows path only for comparison; never writes it back. */
export function normalizeWindowsPath(filePath: string): string {
  return filePath
    .trim()
    .replaceAll('"', '')
    .replaceAll('/', '\\')
    .replaceAll(/\\{2,}/g, '\\')
    .replaceAll(/\\+$/g, '')
    .toLowerCase()
}

function splitArguments(value: string): string[] {
  return value
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      if (part.length >= 2) {
        const first = part[0]
        const last = part[part.length - 1]
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
          return part.slice(1, -1)
        }
      }
      return part
    })
}

/**
 * Splits a registry command without executing it. The only supported shape is
 * `"<exe>" "<arg>..."` (what Explorer writes); an unquoted executable is still
 * parsed so a broken value can be reported instead of silently treated as
 * healthy.
 */
export function parseShellCommand(raw: string): ParsedShellCommand | null {
  const command = raw.trim()
  if (!command) return null

  let executable: string
  let rest: string

  if (command.startsWith('"')) {
    const closing = command.indexOf('"', 1)
    if (closing <= 1) return null
    executable = command.slice(1, closing).trim()
    rest = command.slice(closing + 1).trim()
  } else {
    const spaceIndex = command.search(/\s/)
    if (spaceIndex === -1) return null
    executable = command.slice(0, spaceIndex).trim()
    rest = command.slice(spaceIndex + 1).trim()
  }

  if (!executable) return null

  return {
    executable,
    hasFileArg: splitArguments(rest).includes('%1')
  }
}

function sameExecutable(left: string, right: string): boolean {
  return normalizeWindowsPath(left) === normalizeWindowsPath(right)
}

function baseStatus(
  exePath: string,
  canModify: boolean
): Omit<ShellIntegrationStatus, 'installed' | 'label' | 'state'> {
  return { supported: true, exePath, canModify }
}

function unsupportedStatus(): ShellIntegrationStatus {
  return {
    supported: false,
    installed: false,
    label: null,
    exePath: null,
    state: 'unsupported',
    canModify: false
  }
}

/**
 * Builds the manager around a small registry adapter. Production uses
 * `reg.exe`; tests (and future safe test environments) can pass a fake
 * adapter without ever touching the real user hive.
 */
export function createShellIntegrationManager(adapter: ShellIntegrationAdapter) {
  async function readStatus(): Promise<ShellIntegrationStatus> {
    const env = adapter.environment()
    if (env.platform !== 'win32') return unsupportedStatus()

    // DEV is read-only: it may report the real entry, but toggling it would
    // rewrite the production installation's command to the Electron binary.
    const canModify = env.packaged
    const base = baseStatus(env.exePath, canModify)

    const root = await adapter.query(SHELL_KEY)
    if (root.status === 'error') {
      return { ...base, installed: false, label: null, state: 'unknown' }
    }
    if (root.status === 'missing') {
      return { ...base, installed: false, label: null, state: 'disabled' }
    }

    const label = root.value?.trim() || null
    const command = await adapter.query(SHELL_COMMAND_KEY)
    if (command.status === 'error') {
      return { ...base, installed: true, label, state: 'unknown' }
    }
    if (command.status === 'missing' || !command.value) {
      return { ...base, installed: true, label, state: 'repair' }
    }

    const parsed = parseShellCommand(command.value)
    if (!parsed || !parsed.hasFileArg) {
      return { ...base, installed: true, label, state: 'repair' }
    }

    // A packaged build must point at its own executable. A DEV build only
    // checks that the existing entry still resolves to an executable, so
    // showing the status never implies the user's PROD entry is broken.
    const executableOk = canModify
      ? sameExecutable(parsed.executable, env.exePath) && adapter.exists(env.exePath)
      : adapter.exists(parsed.executable)

    if (!executableOk || !label) {
      return { ...base, installed: true, label, state: 'repair' }
    }

    return { ...base, installed: true, label, state: 'enabled' }
  }

  async function writePreference(enabled: boolean): Promise<void> {
    await adapter.run([
      'add',
      PREFERENCE_KEY,
      '/v',
      PREFERENCE_VALUE,
      '/d',
      enabled ? '1' : '0',
      '/f'
    ])
  }

  async function deleteKeyIfPresent(key: string): Promise<void> {
    const existing = await adapter.query(key)
    if (existing.status === 'missing') return
    // An unreadable key must not be reported as removed. The caller surfaces
    // the failure instead of writing a "disabled" preference it cannot trust.
    if (existing.status === 'error') throw new Error('registry_query_failed')
    await adapter.run(['delete', key, '/f'])
  }

  async function install(label?: string): Promise<ShellIntegrationOperationResult> {
    const env = adapter.environment()
    if (env.platform !== 'win32') {
      return { success: false, error: 'unsupported_platform' }
    }
    if (!env.packaged) {
      return { success: false, error: 'unsupported_environment' }
    }

    const menuLabel = label?.trim() || getShellMenuLabel()
    const command = `"${env.exePath}" "%1"`

    try {
      await adapter.run(['add', SHELL_KEY, '/ve', '/d', menuLabel, '/f'])
      await adapter.run(['add', SHELL_KEY, '/v', 'Icon', '/d', `${env.exePath},0`, '/f'])
      await adapter.run(['add', SHELL_COMMAND_KEY, '/ve', '/d', command, '/f'])
      // Written last: a partial install keeps the previous preference and is
      // reported as a failure, so the UI can re-check the real registry.
      await writePreference(true)
      return { success: true }
    } catch (error) {
      Logger.error('[ShellIntegration] Install failed:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async function remove(): Promise<ShellIntegrationOperationResult> {
    const env = adapter.environment()
    if (env.platform !== 'win32') {
      return { success: false, error: 'unsupported_platform' }
    }
    if (!env.packaged) {
      return { success: false, error: 'unsupported_environment' }
    }

    try {
      await deleteKeyIfPresent(SHELL_KEY)
      // Eski sürümlerden kalan COM kaydını da temizle; aksi halde
      // paketlenmeyen bir DLL'e işaret eden ölü bir giriş kalır.
      await deleteKeyIfPresent(LEGACY_SHELL_EXT_CLSID_KEY)
      await writePreference(false)
      return { success: true }
    } catch (error) {
      Logger.error('[ShellIntegration] Remove failed:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  return { getStatus: readStatus, install, remove }
}

const manager = createShellIntegrationManager(defaultAdapter)

export const getShellIntegrationStatus = manager.getStatus
export const installShellIntegration = manager.install
export const removeShellIntegration = manager.remove
