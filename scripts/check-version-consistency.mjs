import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolved from this script's location, not the caller's cwd, so the gate
// checks the same repository no matter where it is invoked from.
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgPath = join(root, 'package.json')
const readmeEn = join(root, 'README.md')
const readmeTr = join(root, 'README_TR.md')
const buildYml = join(root, '.github', 'workflows', 'build.yml')

/** npm-style semver X.Y.Z with optional pre-release / build (loose) */
const SEMVER_RE = /^\d+\.\d+\.\d+(-[\d.A-Za-z-]+)?(\+[\d.A-Za-z-]+)?$/

const RAW_PACKAGE_JSON_ENC =
  'https%3A%2F%2Fraw.githubusercontent.com%2Fozymandias-get%2Fquizlab%2Fmaster%2Fpackage.json'
const DYNAMIC_QUERY = 'query=%24.version'

function fail(msg) {
  console.error(`[version-check] ${msg}`)
  process.exit(1)
}

const pkgRaw = readFileSync(pkgPath, 'utf8')
let pkg
try {
  pkg = JSON.parse(pkgRaw)
} catch {
  fail('package.json is not valid JSON')
}

const version = pkg.version
if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
  fail(`package.json "version" must be a valid semver string, got: ${JSON.stringify(pkg.version)}`)
}

for (const file of [readmeEn, readmeTr]) {
  if (!existsSync(file)) {
    fail(`missing ${relative(root, file)}`)
  }
  const text = readFileSync(file, 'utf8')

  if (!text.includes('img.shields.io/badge/dynamic/json')) {
    fail(`${relative(root, file)}: version badge must use shields dynamic/json`)
  }
  if (!text.includes(RAW_PACKAGE_JSON_ENC) || !text.includes(DYNAMIC_QUERY)) {
    fail(
      `${relative(root, file)}: version badge must read version from raw package.json on master (${RAW_PACKAGE_JSON_ENC} + ${DYNAMIC_QUERY})`
    )
  }

  if (/\/badge\/version-\d+\.\d+\.\d+-/.test(text)) {
    fail(`${relative(root, file)}: remove static English semver badge (use dynamic/json)`)
  }
  if (/%Cm-\d+\.\d+\.\d+-/.test(text)) {
    fail(`${relative(root, file)}: remove static Turkish semver badge (use dynamic/json)`)
  }
}

if (existsSync(buildYml)) {
  const yml = readFileSync(buildYml, 'utf8')
  if (/##[^\n]*\(v\d+\.\d+\.\d+\)/.test(yml)) {
    fail(
      '.github/workflows/build.yml: release body must not hardcode a version in parentheses; use ${{ github.ref_name }}'
    )
  }
}

const ref = process.env.GITHUB_REF
if (ref?.startsWith('refs/tags/')) {
  const tag = ref.slice('refs/tags/'.length)
  if (tag.startsWith('v')) {
    const expected = `v${version}`
    if (tag !== expected) {
      // Allow vX.Y to match vX.Y.0 for ergonomic tags like v5.4 -> 5.4.0
      const tagWithPatch = /^v\d+\.\d+$/.test(tag) ? `${tag}.0` : null
      const expectedShort = expected.replace(/\.0$/, '')
      if (tagWithPatch !== expected && tag !== expectedShort) {
        fail(
          `git tag ${JSON.stringify(tag)} does not match package.json version: expected ${JSON.stringify(expected)} (or ${JSON.stringify(expectedShort)} for x.y.0)`
        )
      }
    }
  }
}

process.exit(0)
