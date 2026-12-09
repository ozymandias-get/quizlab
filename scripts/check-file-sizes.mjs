/**
 * File size limit checker.
 * Enforces (see GENERAL_LIMIT / COMPONENT_HOOK_LIMIT below, and the limits
 * documented in docs/CODING_STANDARD.md):
 *   - 700 lines max for general files
 *   - 650 lines max for hooks (use*.ts) and components (*.tsx)
 *
 * Discovery uses node:fs globSync (Node 22+; CI pins 24) instead of the `glob`
 * package. `glob` was never declared here: it only resolved because npm hoisted
 * glob@7 out of @doyensec/electronegativity's dependency tree, so a CI gate
 * depended on an unrelated package's transitive shape — and on a glob major
 * that is EOL and carries known advisories. Node's glob understands the same
 * patterns (`**`, `{ts,tsx}`) and takes its exclusions as `exclude` instead of
 * `ignore`; the matched file list is byte-for-byte identical on this tree.
 *
 * Usage: node scripts/check-file-sizes.mjs
 */

import { globSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const GENERAL_LIMIT = 700
const COMPONENT_HOOK_LIMIT = 650

const patterns = [
  join(ROOT, 'src/**/*.{ts,tsx}').replaceAll('\\', '/'),
  join(ROOT, 'electron/**/*.{ts,tsx}').replaceAll('\\', '/'),
  join(ROOT, 'shared/**/*.{ts,tsx}').replaceAll('\\', '/')
]

const exclude = [
  '**/node_modules/**',
  '**/dist/**',
  '**/__tests__/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*.d.ts'
]

let files = []
let hasErrors = false
for (const pattern of patterns) {
  try {
    const matches = globSync(pattern, { exclude })
    files = [...files, ...matches]
  } catch (error) {
    // A pattern that fails to run scanned nothing; like the sibling gates, an
    // unreadable scan must fail rather than read as clean.
    console.error(`[file-sizes] error with pattern ${pattern}: ${error.message}`)
    hasErrors = true
  }
}

for (const file of files) {
  const content = readFileSync(file, 'utf-8')
  const lines = content.split('\n').length
  const filename = relative(ROOT, file).replaceAll('\\', '/')
  const isHook = filename.endsWith('.ts') && filename.includes('/use')
  const isComponent = filename.endsWith('.tsx')
  const limit = isHook || isComponent ? COMPONENT_HOOK_LIMIT : GENERAL_LIMIT

  if (lines > limit) {
    const type = isHook ? 'hook' : isComponent ? 'component' : 'general'
    console.error(
      `[file-sizes] ${filename} (${lines} lines) exceeds ${type} limit of ${limit} lines ` +
        `by ${lines - limit} lines`
    )
    hasErrors = true
  }
}

if (hasErrors) {
  process.exit(1)
}

console.log('[file-sizes] all files within size limits.')
