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

/** Bounded ancestor walk for ambiguous `reg query` exit codes. */
const MAX_ANCESTOR_QUERIES = 8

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
}

/**
 * QuizLab writes exactly one shape:
 *   "<executable>" "%1"
 * Anything else — unquoted paths, single-quoted `%1`, extra arguments, a
 * missing file argument — is not executable by Explorer the way QuizLab
 * expects and is reported as `repair`.
 */
const SHELL_COMMAND_PATTERN = /^\s*"([^"]+)"\s+"%1"\s*$/

export function parseShellCommand(raw: string): ParsedShellCommand | null {
  const match = SHELL_COMMAND_PATTERN.exec(raw)
  if (!match) return null
  const executable = match[1].trim()
  return executable ? { executable } : null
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
  // that code, and their messages are localized, so a bare exit code is never
  // enough on its own. `createRegistryQuery` verifies the parent key (and the
  // registry hive) before it calls a result `missing`.
  return code === 1 || code === '1'
}

/** Small seam so the production classification can be tested without a real hive. */
export interface RegRunner {
  (args: string[]): Promise<{ stdout: string }>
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

function parentRegistryKey(key: string): string | null {
  const index = key.lastIndexOf('\\')
  return index > 0 ? key.slice(0, index) : null
}

/** `reg query` prints the long root name even when the input used `HKCU`. */
function expandRegistryRoot(key: string): string {
  return key
    .replace(/^HKCU\\/i, 'HKEY_CURRENT_USER\\')
    .replace(/^HKLM\\/i, 'HKEY_LOCAL_MACHINE\\')
    .toLowerCase()
}

/** Exact key-name match; avoids a sibling such as `QuizlabReaderLegacy`. */
function doesListingContainKey(stdout: string, key: string): boolean {
  const normalized = expandRegistryRoot(key)
  return stdout.split(/\r?\n/).some((line) => expandRegistryRoot(line.trim()) === normalized)
}

/**
 * Builds the read side of the production adapter around an injected `reg`
 * runner. Exit code 1 is ambiguous, so `missing` is only returned after a
 * readable parent listing proves the key is absent. If that listing is
 * unreadable, the same check walks up one ancestor at a time: an unreadable
 * branch is `error`, an absent branch is `missing`, and running out of
 * ancestors without proof is `error`.
 */
export function createRegistryQuery(run: RegRunner) {
  async function classifyExitOne(key: string): Promise<RegistryQueryResult> {
    let current = key

    // The target keys are shallow; this bound only protects the helper from a
    // malformed caller. It is not a registry scan.
    for (let depth = 0; depth < MAX_ANCESTOR_QUERIES; depth += 1) {
      const parent = parentRegistryKey(current)
      if (!parent) return { status: 'error', value: null }

      try {
        const { stdout } = await run(['query', parent])
        return doesListingContainKey(stdout, current)
          ? // The key exists but its values could not be read.
            { status: 'error', value: null }
          : // The whole branch is absent.
            { status: 'missing', value: null }
      } catch (error) {
        if (!isMissingExit(error)) return { status: 'error', value: null }
        // The parent itself may be absent or unreadable. Walk up and ask its
        // parent whether this branch exists at all.
        current = parent
      }
    }

    return { status: 'error', value: null }
  }

  return async function query(key: string, valueName?: string): Promise<RegistryQueryResult> {
    const args = valueName ? ['query', key, '/v', valueName] : ['query', key, '/ve']
    try {
      const { stdout } = await run(args)
      return { status: 'ok', value: extractRegistryValue(stdout) }
    } catch (error) {
      if (!isMissingExit(error)) return { status: 'error', value: null }
      // A named value that cannot be read is reported as missing; the caller
      // (preference verification) only accepts an exact, readable value.
      if (valueName) return { status: 'missing', value: null }
      return classifyExitOne(key)
    }
  }
}

async function runReg(args: string[]): Promise<{ stdout: string }> {
  const result = await execFileAsync('reg', args, { windowsHide: true })
  return { stdout: result.stdout }
}

const regQuery = createRegistryQuery(runReg)

const defaultAdapter: ShellIntegrationAdapter = {
  environment: () => ({
    platform: process.platform,
    packaged: app.isPackaged,
    exePath: currentExePath()
  }),
  query: regQuery,
  run: runReg,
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

function isSameExecutable(left: string, right: string): boolean {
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
    if (!parsed) {
      return { ...base, installed: true, label, state: 'repair' }
    }

    // A packaged build must point at its own executable. A DEV build only
    // checks that the existing entry still resolves to an executable, so
    // showing the status never implies the user's PROD entry is broken.
    const isExecutableOk = canModify
      ? isSameExecutable(parsed.executable, env.exePath) && adapter.exists(env.exePath)
      : adapter.exists(parsed.executable)

    if (!isExecutableOk || !label) {
      return { ...base, installed: true, label, state: 'repair' }
    }

    return { ...base, installed: true, label, state: 'enabled' }
  }

  async function writePreference(isEnabled: boolean): Promise<void> {
    const expected = isEnabled ? '1' : '0'
    await adapter.run(['add', PREFERENCE_KEY, '/v', PREFERENCE_VALUE, '/d', expected, '/f'])
    // The preference is the installer's only record of user intent. Never
    // continue with the shell keys unless the write is readable back.
    const stored = await adapter.query(PREFERENCE_KEY, PREFERENCE_VALUE)
    if (stored.status !== 'ok' || stored.value?.trim() !== expected) {
      throw new Error('preference_verification_failed')
    }
  }

  async function assertRegistryReadable(): Promise<void> {
    const current = await adapter.query(SHELL_KEY)
    if (current.status === 'error') {
      // Do not write a preference when the real menu state is unknown.
      throw new Error('registry_query_failed')
    }
  }

  async function deleteKeyIfPresent(key: string): Promise<void> {
    const existing = await adapter.query(key)
    if (existing.status === 'missing') return
    // An unreadable key must not be reported as removed. The caller returns a
    // failure; a retry can finish the cleanup with the recorded preference.
    if (existing.status === 'error') throw new Error('registry_query_failed')
    await adapter.run(['delete', key, '/f'])
  }

  /**
   * The environment when the Explorer menu can be managed, or the refusal that
   * both install and remove return.
   */
  function resolveSupportedEnvironment():
    | { env: ShellIntegrationEnvironment }
    | { error: 'unsupported_platform' | 'unsupported_environment' } {
    const env = adapter.environment()
    if (env.platform !== 'win32') return { error: 'unsupported_platform' }
    if (!env.packaged) return { error: 'unsupported_environment' }
    return { env }
  }

  async function install(label?: string): Promise<ShellIntegrationOperationResult> {
    const supported = resolveSupportedEnvironment()
    if ('error' in supported) return { success: false, error: supported.error }
    const { env } = supported

    const menuLabel = label?.trim() || getShellMenuLabel()
    const command = `"${env.exePath}" "%1"`

    try {
      await assertRegistryReadable()
      // Preference first: if any later step fails, the installer still knows
      // the user's last intent and can repair/clean up on the next run. A
      // preference write that cannot be verified aborts before the verb is
      // touched, so the registry and preference never diverge silently.
      await writePreference(true)
      await adapter.run(['add', SHELL_KEY, '/ve', '/d', menuLabel, '/f'])
      await adapter.run(['add', SHELL_KEY, '/v', 'Icon', '/d', `${env.exePath},0`, '/f'])
      await adapter.run(['add', SHELL_COMMAND_KEY, '/ve', '/d', command, '/f'])

      const status = await readStatus()
      if (status.state !== 'enabled') {
        return { success: false, error: 'verification_failed' }
      }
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
    const supported = resolveSupportedEnvironment()
    if ('error' in supported) return { success: false, error: supported.error }

    try {
      await assertRegistryReadable()
      // Record the disabled intent before deleting anything. If a later step
      // fails, the installer will not re-enable the entry on the next upgrade;
      // a retry can finish the cleanup.
      await writePreference(false)
      await deleteKeyIfPresent(SHELL_KEY)
      // The legacy CLSID is an inert leftover from v6.0.4 and is not part of
      // the user-visible menu. Cleanup is best-effort: a failure here must not
      // turn a successful menu removal into a failure the off switch cannot
      // retry. The next install/uninstall retries this key.
      try {
        await deleteKeyIfPresent(LEGACY_SHELL_EXT_CLSID_KEY)
      } catch (error) {
        Logger.warn(
          '[ShellIntegration] Legacy COM cleanup failed; will retry on the next install/uninstall:',
          error
        )
      }

      const status = await readStatus()
      if (status.state !== 'disabled') {
        return { success: false, error: 'verification_failed' }
      }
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
