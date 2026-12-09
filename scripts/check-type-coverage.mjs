import { execSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const THRESHOLDS = { app: 98.0, node: 98.0 }

let hasErrors = false

for (const [project, threshold] of Object.entries(THRESHOLDS)) {
  const projectPath = `config/tsconfig.${project}.json`
  const label = projectPath
  const msg = `Type coverage (${label} >= ${threshold}%) ...`
  try {
    const output = execSync(
      [
        'npx type-coverage --strict',
        `--project ${projectPath}`,
        '--ignore-files "**/*.test.*"',
        '--ignore-files "**/*.spec.*"',
        '--ignore-files "**/__tests__/**"'
      ].join(' '),
      {
        encoding: 'utf-8',
        cwd: ROOT
      }
    )
    const m = output.match(/\((\d+)\s*\/\s*(\d+)\)\s*([\d.]+)%/)
    if (m) {
      const pct = Number(m[3])
      if (pct < threshold) {
        console.error(`${msg} FAILED: ${pct}% < ${threshold}%`)
        hasErrors = true
      } else {
        console.log(`${msg} ${pct}% (OK)`)
      }
    } else {
      // An unparseable report proves nothing about coverage, so it fails the
      // gate instead of warning and passing — the same rule the sibling
      // gates apply to unreadable reports.
      console.error(`${msg} Could not parse:\n${output}`)
      hasErrors = true
    }
  } catch (error) {
    console.error(`${msg} Error: ${error.message}`)
    hasErrors = true
  }
}

process.exit(hasErrors ? 1 : 0)
