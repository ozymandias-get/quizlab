/**
 * Electron runtime integrity guard.
 *
 * Dependency install scripts are deliberately not approved here (see .npmrc),
 * so nothing re-checks node_modules/electron after the initial extract. An
 * interrupted or antivirus-blocked extract can leave dist with electron.exe but
 * without the V8/Chromium payload, and Electron then dies before any app code
 * runs:
 *
 *   FATAL:gin\v8_initializer.cc:664] Error loading V8 startup snapshot file
 *
 * This guard detects that half-installed state and re-extracts through
 * Electron's own installer, which serves the download from the local cache when
 * it is still present.
 *
 * Usage: node scripts/ensure-electron-runtime.mjs
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ELECTRON_PACKAGE_DIR = join(ROOT, 'node_modules', 'electron')
const ELECTRON_DIST_DIR = join(ELECTRON_PACKAGE_DIR, 'dist')
const ELECTRON_INSTALLER = join(ELECTRON_PACKAGE_DIR, 'install.js')

// Files Electron cannot boot without, and the ones a partial extract drops
// first. `version` is handled separately because Electron's installer uses it
// to decide whether the runtime is already installed.
const REQUIRED_RUNTIME_FILES = [
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'resources.pak',
  'icudtl.dat'
]

function readText(filePath) {
  try {
    return readFileSync(filePath, 'utf8').trim()
  } catch {
    return null
  }
}

function expectedElectronVersion() {
  try {
    return JSON.parse(readText(join(ELECTRON_PACKAGE_DIR, 'package.json')) ?? '{}').version ?? null
  } catch {
    return null
  }
}

/**
 * @returns {string[]} human-readable problems, empty when the runtime is usable
 */
function findRuntimeProblems() {
  const problems = []

  if (!existsSync(ELECTRON_PACKAGE_DIR)) {
    return ['node_modules/electron is missing; run npm install']
  }

  const executable = readText(join(ELECTRON_PACKAGE_DIR, 'path.txt'))
  if (!executable) {
    problems.push('path.txt is missing')
  } else if (!existsSync(join(ELECTRON_DIST_DIR, executable))) {
    problems.push(`dist/${executable} is missing`)
  }

  const installedVersion = readText(join(ELECTRON_DIST_DIR, 'version'))
  const expectedVersion = expectedElectronVersion()
  if (!installedVersion) {
    problems.push('dist/version is missing')
  } else if (expectedVersion && installedVersion.replace(/^v/, '') !== expectedVersion) {
    problems.push(`dist/version is ${installedVersion}, expected ${expectedVersion}`)
  }

  for (const fileName of REQUIRED_RUNTIME_FILES) {
    const filePath = join(ELECTRON_DIST_DIR, fileName)
    if (!existsSync(filePath)) {
      problems.push(`dist/${fileName} is missing`)
      continue
    }
    if (statSync(filePath).size === 0) {
      problems.push(`dist/${fileName} is empty`)
    }
  }

  return problems
}

function runInstaller() {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [ELECTRON_INSTALLER], { stdio: 'inherit' })
    child.on('error', rejectPromise)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolvePromise()
        return
      }
      rejectPromise(new Error(`Electron installer exited with ${signal ?? `code ${code}`}.`))
    })
  })
}

/**
 * Repairs a half-installed Electron runtime. Returns true when a repair ran.
 *
 * @returns {Promise<boolean>}
 */
export async function ensureElectronRuntime() {
  const problems = findRuntimeProblems()
  if (problems.length === 0) return false

  console.log(`[electron] Runtime is incomplete: ${problems.join('; ')}. Re-extracting...`)

  // Electron's installer exits early while dist/version matches, so drop it to
  // force a re-extract. The archive comes from the local Electron cache when
  // available, so this normally needs no network.
  rmSync(join(ELECTRON_DIST_DIR, 'version'), { force: true })

  await runInstaller()

  const remaining = findRuntimeProblems()
  if (remaining.length > 0) {
    throw new Error(
      `Electron runtime is still incomplete after re-extract: ${remaining.join('; ')}. ` +
        'Delete node_modules/electron and run npm install again.'
    )
  }

  console.log('[electron] Runtime repaired.')
  return true
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  try {
    await ensureElectronRuntime()
  } catch (error) {
    console.error(`[electron] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
