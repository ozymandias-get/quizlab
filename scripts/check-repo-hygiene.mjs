import { execSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolved from this script's location, not the caller's cwd, so the gate
// always lists this repository's tracked files.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

let output
try {
  output = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
} catch (error) {
  // A gate that cannot list the tree has not passed: report it the same way as
  // a violation instead of dying with a raw child_process stack.
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[hygiene] git ls-files failed: ${message.split('\n')[0]}`)
  process.exit(1)
}
const tracked = output
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)

const generatedPatterns = [
  /^dist[/\\]/,
  /^dist-electron[/\\]/,
  /^release[/\\]/,
  /^coverage[/\\]/,
  /^\.cache[/\\]/,
  /\.tsbuildinfo$/
]
const forbidden = tracked.filter((file) => generatedPatterns.some((pattern) => pattern.test(file)))
const mixedSeparators = tracked.filter((file) => file.includes('\\'))
const canonicalPathCollisions = (() => {
  const canonicalToOriginal = new Map()
  const collisions = []
  for (const file of tracked) {
    const canonical = file.replaceAll('\\', '/').toLowerCase()
    const existing = canonicalToOriginal.get(canonical)
    if (existing && existing !== file) {
      collisions.push([existing, file])
      continue
    }
    canonicalToOriginal.set(canonical, file)
  }
  return collisions
})()

if (forbidden.length > 0) {
  console.error('[hygiene] generated artifacts are tracked:')
  for (const file of forbidden) {
    console.error(` - ${file}`)
  }
  process.exit(1)
}

if (mixedSeparators.length > 0) {
  console.error('[hygiene] non-portable git paths found (use forward slashes):')
  for (const file of mixedSeparators) {
    console.error(` - ${file}`)
  }
  process.exit(1)
}

if (canonicalPathCollisions.length > 0) {
  console.error('[hygiene] canonical path collisions found:')
  for (const [left, right] of canonicalPathCollisions) {
    console.error(` - ${left} <-> ${right}`)
  }
  process.exit(1)
}

process.exit(0)
