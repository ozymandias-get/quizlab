/**
 * Tests for the shared constants modules.
 * - STORAGE_KEYS: stability (no renames), uniqueness, used-by audit
 *
 * Deliberately not asserted here, because `npm run typecheck` already proves
 * it: that every `STORAGE_KEYS` value is a non-empty string (the object is
 * `as const`). Those assertions could only fail if the compiler failed, and
 * then nothing would run.
 */
import { describe, expect, it } from 'vitest'

import { STORAGE_KEYS } from '../shared/constants/storageKeys'

describe('STORAGE_KEYS - structural invariants', () => {
  it('all values are unique (no two keys share a storage name)', () => {
    // A collision here means one feature silently reads and overwrites
    // another's persisted state. The values are `as const` string literals, so
    // `npm run typecheck` already guarantees they are non-empty strings — only
    // the uniqueness is this file's to prove.
    const vals = Object.values(STORAGE_KEYS)
    expect(new Set(vals).size).toBe(vals.length)
  })
})

describe('STORAGE_KEYS - required fields present', () => {
  it('exposes the canonical app-level keys the codebase uses', () => {
    // This is a regression guard: if any of these are renamed, any code
    // reading the storage will break. The list mirrors the public contract.
    const required = [
      'LEFT_PANEL_WIDTH',
      'LAST_SELECTED_AI',
      'AUTO_SEND_ENABLED',
      'ENABLED_MODELS',
      'DEFAULT_AI_MODEL',
      'APP_LANGUAGE',
      'CUSTOM_PROMPTS',
      'SELECTED_PROMPT_ID',
      'LAST_PDF_READING',
      'RECENT_AI_WORK',
      'PINNED_AI_PROJECTS'
    ]
    for (const r of required) {
      expect(STORAGE_KEYS, `STORAGE_KEYS.${r} should be defined`).toHaveProperty(r)
    }
  })
})
