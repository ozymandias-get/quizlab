/**
 * Focus appearance contract.
 *
 * The app-wide bug this file guards against was visual rather than functional:
 * `--focus` was derived from the user's PDF selection colour, so a bright
 * selection turned every HeroUI ring and every local `ring-focus` utility into a
 * colored frame. Container-level `focus-within:ring` made it worse by ringing a
 * whole composer when a child received focus.
 *
 * These assertions are intentionally narrow: they pin the token ownership and
 * the "no focus-within rings" rule, not individual Tailwind class strings.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const read = (relativePath: string): string => readFileSync(join(repoRoot, relativePath), 'utf-8')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      out.push(...sourceFiles(full))
      continue
    }
    if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

describe('focus appearance contract', () => {
  const theme = read('src/shared/styles/modules/_theme.css')

  it('keeps the focus token neutral and independent of the selection colour', () => {
    const focusValues = [...theme.matchAll(/--focus:\s*([^;]+);/g)].map((match) => match[1].trim())

    expect(focusValues).toEqual(['var(--muted)', 'var(--muted)'])
    expect(theme).not.toMatch(/--focus:[^;]*selection-color-source/)
  })

  it('keeps one neutral keyboard ring instead of the old 4px offset frame', () => {
    expect(theme).toMatch(/--ring-offset-width:\s*0px;/)
  })

  it('clears field rings centrally while keeping the border cue', () => {
    expect(theme).toContain('Field focus contract')
    expect(theme).toMatch(/--tw-ring-shadow:\s*0 0 #00000000;/)
    expect(theme).toMatch(/\.search-field__group/)
    expect(theme).toMatch(/\.textarea/)
  })

  it('does not paint a container ring when a child receives focus', () => {
    const offenders = sourceFiles(join(repoRoot, 'src')).filter((file) =>
      /focus-within:ring-/.test(readFileSync(file, 'utf-8'))
    )

    expect(offenders).toEqual([])
  })

  it('does not use danger as a focus ring colour', () => {
    const offenders = sourceFiles(join(repoRoot, 'src')).filter((file) =>
      /focus-visible:ring-danger/.test(readFileSync(file, 'utf-8'))
    )

    expect(offenders).toEqual([])
  })
})
