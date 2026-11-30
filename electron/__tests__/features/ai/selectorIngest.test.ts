/**
 * What the app does with a selector that arrived from Chrome.
 *
 * The Chrome extension verified the element against the real page DOM. This
 * suite pins the app-side contract: nothing is written as a primary, the other
 * locator and a working primary are preserved, and every write is CAS-guarded.
 * No managed view, script or DOM is part of the ingestion anymore.
 */
import { describe, expect, it, vi } from 'vitest'

import type { AiSelectorConfig } from '@shared-core/types'

import type { SelectorSiteTarget } from '../../../features/ai/selectorTargets.js'
import { locatorSnapshotSignature } from '../../../features/ai/aiConfigDomain.js'
import {
  createSelectorIngest,
  parseSelectorTransferPayload
} from '../../../features/ai/selectorIngest.js'

const CHATGPT: SelectorSiteTarget = {
  siteId: 'chatgpt',
  displayName: 'ChatGPT',
  hostname: 'chatgpt.com',
  hosts: ['chatgpt.com', 'openai.com'],
  fields: ['input', 'button'],
  canonicalHostname: 'openai.com',
  submitMode: 'mixed'
}

const KIMI: SelectorSiteTarget = {
  siteId: 'kimi',
  displayName: 'Kimi',
  hostname: 'kimi.com',
  hosts: ['kimi.com'],
  fields: ['input', 'button'],
  canonicalHostname: 'kimi.com',
  submitMode: 'enter_key'
}

const INPUT_FINGERPRINT = {
  tag: 'textarea',
  dataTestId: 'prompt',
  placeholder: 'Ask anything'
}

const BUTTON_FINGERPRINT = { tag: 'button', type: 'submit', ariaLabel: 'Send message' }

function payload(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    requestId: 'request-0123456789abcdef',
    hostname: 'chatgpt.com',
    field: 'input',
    selector: '#composer',
    candidates: ['#composer', 'textarea[data-testid="prompt"]'],
    fingerprint: INPUT_FINGERPRINT,
    sourceUrl: 'https://chatgpt.com/',
    ...overrides
  }
}

function pairPayload(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    requestId: 'request-0123456789abcdef',
    hostname: 'chatgpt.com',
    field: 'pair',
    input: {
      selector: '#composer',
      candidates: ['#composer'],
      fingerprint: INPUT_FINGERPRINT,
      sourceUrl: 'https://chatgpt.com/'
    },
    button: {
      selector: '#send',
      candidates: ['#send'],
      fingerprint: BUTTON_FINGERPRINT,
      sourceUrl: 'https://chatgpt.com/'
    },
    sourceUrl: 'https://chatgpt.com/',
    ...overrides
  }
}

function storedConfig(overrides: Partial<AiSelectorConfig & { timestamp: number }> = {}) {
  return {
    version: 2 as const,
    input: '#old-input',
    inputCandidates: ['#old-input'],
    inputFingerprint: { tag: 'textarea', dataTestId: 'old-prompt' },
    button: '#old-button',
    buttonCandidates: ['#old-button'],
    buttonFingerprint: { tag: 'button', type: 'submit' },
    submitMode: 'mixed' as const,
    health: 'ready' as const,
    timestamp: 1234,
    ...overrides
  }
}

function createIngest(
  options: {
    configs?: Record<string, AiSelectorConfig>
    readConfigs?: () => Promise<Record<string, AiSelectorConfig>>
    sites?: SelectorSiteTarget[]
    saveResult?: boolean
  } = {}
) {
  const savePatch = vi.fn(
    async (_hostname: string, _patch: AiSelectorConfig, _saveOptions?: Record<string, unknown>) =>
      options.saveResult ?? true
  )
  const broadcastConfigChanged = vi.fn()
  const ingest = createSelectorIngest({
    loadSites: async () => options.sites ?? [CHATGPT, KIMI],
    readConfigs: options.readConfigs ?? (async () => options.configs ?? {}),
    savePatch,
    broadcastConfigChanged
  })
  return { ingest, savePatch, broadcastConfigChanged }
}

describe('direct selector transfer', () => {
  it('stages an input pick without writing a primary selector', async () => {
    const deps = createIngest()
    const result = await deps.ingest(payload())

    expect(result).toEqual({
      status: 'saved',
      hostname: 'chatgpt.com',
      field: 'input',
      staged: ['input']
    })
    expect(deps.savePatch).toHaveBeenCalledTimes(1)
    const [hostname, patch, saveOptions] = deps.savePatch.mock.calls[0]!
    expect(hostname).toBe('chatgpt.com')
    expect(patch.input).toBeUndefined()
    expect(patch.inputCandidates).toBeUndefined()
    // The staged fingerprint lives on the candidate, never on the primary slot.
    expect(patch.inputFingerprint).toBeUndefined()
    expect(patch.repair).toMatchObject({
      input: {
        selector: '#composer',
        strategy: 'candidate',
        confidenceLevel: 'high',
        successCount: 0,
        consecutiveSuccessCount: 0,
        baseSelector: null,
        sourceFingerprint: INPUT_FINGERPRINT
      }
    })
    expect(patch.repairIntent).toMatchObject({ input: 'update' })
    expect(patch.sourceUrl).toBe('https://chatgpt.com/')
    expect(patch.sourceHostname).toBe('chatgpt.com')
    expect(patch.canonicalHostname).toBe('chatgpt.com')
    expect(patch.submitMode).toBe('mixed')
    expect(saveOptions).toMatchObject({
      expectedTimestamp: 0,
      expectedSignature: locatorSnapshotSignature(undefined),
      preserveAbsentLocators: true
    })
    expect(deps.broadcastConfigChanged).toHaveBeenCalledWith('chatgpt.com')
  })

  it('stages both fields of a pair together and keeps their relation', async () => {
    const deps = createIngest()
    const result = await deps.ingest(pairPayload())

    expect(result).toEqual({
      status: 'saved',
      hostname: 'chatgpt.com',
      field: 'pair',
      staged: ['input', 'button']
    })
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.input).toBeUndefined()
    expect(patch.button).toBeUndefined()
    expect(patch.repair).toMatchObject({
      input: {
        selector: '#composer',
        baseSelector: null,
        sourceFingerprint: INPUT_FINGERPRINT
      },
      button: {
        selector: '#send',
        baseSelector: null,
        sourceFingerprint: BUTTON_FINGERPRINT
      }
    })
    expect(patch.repairIntent).toMatchObject({ input: 'update', button: 'update' })
    expect(patch.inputFingerprint).toBeUndefined()
    expect(patch.buttonFingerprint).toBeUndefined()
  })

  it('preserves a working primary and stages the new pick as a candidate', async () => {
    const existing = storedConfig()
    const deps = createIngest({ configs: { 'chatgpt.com': existing } })
    const result = await deps.ingest(payload())

    expect(result).toMatchObject({ status: 'saved', staged: ['input'] })
    const [, patch, saveOptions] = deps.savePatch.mock.calls[0]!
    // The working primary and its identity are untouched.
    expect(patch.input).toBeUndefined()
    expect(patch.inputCandidates).toBeUndefined()
    expect(patch.inputFingerprint).toBeUndefined()
    expect(patch.button).toBeUndefined()
    // The new locator is a staged candidate against that primary.
    expect(patch.repair?.input).toMatchObject({
      selector: '#composer',
      strategy: 'candidate',
      successCount: 0,
      consecutiveSuccessCount: 0,
      baseSelector: '#old-input'
    })
    expect(saveOptions).toMatchObject({
      expectedTimestamp: 1234,
      expectedSignature: locatorSnapshotSignature(existing)
    })
  })

  it('keeps the other locator, its staged state and the stored submit mode', async () => {
    const existing = storedConfig({
      submitMode: 'enter_key',
      input: null,
      inputCandidates: null,
      inputFingerprint: null,
      repair: {
        button: {
          selector: '#pending-button',
          strategy: 'candidate',
          confidenceScore: 90,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2,
          baseSelector: '#old-button'
        }
      }
    })
    const deps = createIngest({ configs: { 'chatgpt.com': existing } })
    await deps.ingest(payload())

    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.button).toBeUndefined()
    expect(patch.buttonFingerprint).toBeUndefined()
    expect(patch.submitMode).toBeUndefined()
    expect(patch.repair?.button).toEqual(existing.repair?.button)
    expect(patch.repair?.input?.selector).toBe('#composer')
  })

  it('inherits the platform submit mode when the site has no stored config', async () => {
    const deps = createIngest()
    await deps.ingest(payload({ hostname: 'kimi.com', sourceUrl: 'https://kimi.com/' }))

    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.submitMode).toBe('enter_key')
  })

  it('keeps the counters of the same staged candidate on a repeated transfer', async () => {
    const existing = storedConfig({
      input: null,
      inputCandidates: null,
      inputFingerprint: INPUT_FINGERPRINT,
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2,
          baseSelector: '#old-input',
          sourceFingerprint: INPUT_FINGERPRINT
        }
      }
    })
    const deps = createIngest({ configs: { 'chatgpt.com': existing } })
    const result = await deps.ingest(payload())

    expect(result).toMatchObject({ status: 'saved', staged: [] })
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input).toMatchObject({
      selector: '#composer',
      successCount: 2,
      consecutiveSuccessCount: 2,
      origin: 'manual',
      candidates: ['#composer', 'textarea[data-testid="prompt"]'],
      sourceFingerprint: INPUT_FINGERPRINT
    })
  })

  it('does not rewrite an identical repeated transfer', async () => {
    const existing = storedConfig({
      sourceUrl: 'https://chatgpt.com/',
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2,
          origin: 'manual',
          candidates: ['#composer', 'textarea[data-testid="prompt"]'],
          baseSelector: '#old-input',
          // Stored fingerprints come back from the sanitizer in its canonical
          // key order; the comparison signs the persisted shape, not the
          // order a caller happened to build.
          sourceFingerprint: {
            tag: 'textarea',
            placeholder: 'Ask anything',
            dataTestId: 'prompt'
          }
        }
      }
    })
    const deps = createIngest({ configs: { 'chatgpt.com': existing } })
    const result = await deps.ingest(payload())

    expect(result).toMatchObject({ status: 'saved', hostname: 'chatgpt.com', staged: [] })
    // No locator state changed, so there is nothing to persist and no reason to
    // invalidate a concurrent reader's CAS timestamp.
    expect(deps.savePatch).not.toHaveBeenCalled()
    expect(deps.broadcastConfigChanged).not.toHaveBeenCalled()
  })

  it('resets success counters when the same CSS selector describes a different identity', async () => {
    const existing = storedConfig({
      input: null,
      inputCandidates: null,
      inputFingerprint: { tag: 'textarea', dataTestId: 'old-prompt' },
      repair: {
        input: {
          selector: '#composer',
          strategy: 'candidate',
          confidenceScore: 95,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 2,
          consecutiveSuccessCount: 2,
          baseSelector: '#old-input',
          sourceFingerprint: { tag: 'textarea', dataTestId: 'old-prompt' }
        }
      }
    })
    const deps = createIngest({ configs: { 'chatgpt.com': existing } })
    const result = await deps.ingest(payload())

    expect(result).toMatchObject({ status: 'saved', staged: ['input'] })
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input).toMatchObject({
      selector: '#composer',
      successCount: 0,
      consecutiveSuccessCount: 0,
      sourceFingerprint: INPUT_FINGERPRINT,
      origin: 'manual'
    })
    expect(patch.inputFingerprint).toBeUndefined()
  })

  it('keeps bounded alternative selectors inside the staged candidate', async () => {
    const deps = createIngest()
    const result = await deps.ingest(
      payload({
        candidates: [
          '#composer',
          'textarea[data-testid="prompt"]',
          'textarea[placeholder="Ask anything"]'
        ]
      })
    )

    expect(result).toMatchObject({ status: 'saved', staged: ['input'] })
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input?.candidates).toEqual([
      '#composer',
      'textarea[data-testid="prompt"]',
      'textarea[placeholder="Ask anything"]'
    ])
    // Alternatives stay inside the staged record, never the primary list.
    expect(patch.inputCandidates).toBeUndefined()
    expect(patch.input).toBeUndefined()
  })

  it('replaces a different, unproven staged candidate with the explicit new pick', async () => {
    const existing = storedConfig({
      input: null,
      inputCandidates: null,
      inputFingerprint: null,
      repair: {
        input: {
          selector: '#old-candidate',
          strategy: 'candidate',
          confidenceScore: 80,
          confidenceLevel: 'medium',
          firstSeenAt: 1,
          lastSeenAt: 2,
          successCount: 0,
          consecutiveSuccessCount: 0,
          baseSelector: null
        }
      }
    })
    const deps = createIngest({ configs: { 'chatgpt.com': existing } })
    await deps.ingest(payload())

    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input?.selector).toBe('#composer')
    expect(patch.repair?.input?.confidenceScore).toBe(95)
  })

  it('merges a subdomain pick into the canonical config instead of shadowing it', async () => {
    const canonical = storedConfig()
    const deps = createIngest({ configs: { 'chatgpt.com': canonical } })
    const result = await deps.ingest(
      payload({
        hostname: 'chat.chatgpt.com',
        sourceUrl: 'https://chat.chatgpt.com/c/1'
      })
    )

    expect(result).toMatchObject({ status: 'saved', hostname: 'chat.chatgpt.com' })
    expect(deps.savePatch.mock.calls[0]![0]).toBe('chatgpt.com')
    expect(deps.broadcastConfigChanged).toHaveBeenCalledWith('chatgpt.com')
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input?.selector).toBe('#composer')
    expect(patch.input).toBeUndefined()
  })

  it('keeps sourceUrl free of query strings and fragments', async () => {
    const deps = createIngest()
    await deps.ingest(payload({ sourceUrl: 'https://chatgpt.com/c/abc?token=secret#frag' }))

    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.sourceUrl).toBe('https://chatgpt.com/c/abc')
  })

  it('returns save_failed and does not announce a change when the write is refused', async () => {
    const deps = createIngest({ saveResult: false })
    const result = await deps.ingest(payload())

    expect(result).toEqual({ status: 'save_failed' })
    expect(deps.broadcastConfigChanged).not.toHaveBeenCalled()
  })

  it('aborts before the write when the caller disconnected', async () => {
    const deps = createIngest()
    const controller = new AbortController()
    controller.abort()

    const result = await deps.ingest(payload(), { signal: controller.signal })
    expect(result).toEqual({ status: 'cancelled' })
    expect(deps.savePatch).not.toHaveBeenCalled()
  })

  it('refuses a site id that disagrees with the hostname registry', async () => {
    const deps = createIngest()
    const result = await deps.ingest(payload({ siteId: 'gemini' }))

    expect(result).toEqual({ status: 'invalid_payload', reason: 'site_id_mismatch' })
    expect(deps.savePatch).not.toHaveBeenCalled()
  })

  it('refuses a field the site does not support', async () => {
    const deps = createIngest({
      sites: [{ ...CHATGPT, fields: ['input'] }]
    })
    const result = await deps.ingest(
      payload({ field: 'button', selector: '#send', candidates: ['#send'] })
    )

    expect(result).toEqual({ status: 'invalid_payload', reason: 'unsupported_field' })
    expect(deps.savePatch).not.toHaveBeenCalled()
  })

  it('refuses an unknown and an ambiguous site', async () => {
    const unknown = createIngest({ sites: [KIMI] })
    expect(await unknown.ingest(payload())).toEqual({ status: 'unknown_site' })

    const ambiguous = createIngest({
      sites: [
        CHATGPT,
        { ...CHATGPT, siteId: 'other', hostname: 'chatgpt.com', canonicalHostname: 'chatgpt.com' }
      ]
    })
    expect(await ambiguous.ingest(payload())).toEqual({ status: 'ambiguous_site' })
  })
})

describe('automatic discovery evidence', () => {
  function automaticPair(discovery: Record<string, unknown>) {
    return pairPayload({ discovery })
  }

  it('accepts a strong automatic pair and stages it with its measured confidence', async () => {
    const deps = createIngest()
    const result = await deps.ingest(
      automaticPair({
        stage: 'pair',
        confidence: 90,
        buttonConfidence: 82,
        pairScore: 80,
        inputGap: 40,
        buttonGap: 35,
        probeCleanedUp: true
      })
    )

    expect(result).toMatchObject({ status: 'saved', staged: ['input', 'button'] })
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input).toMatchObject({ confidenceScore: 90, confidenceLevel: 'high' })
    expect(patch.repair?.button).toMatchObject({ confidenceScore: 82, confidenceLevel: 'high' })
  })

  it('keeps the manual half of a mixed pair at full confidence', async () => {
    const deps = createIngest()
    const result = await deps.ingest(
      automaticPair({
        stage: 'semantic',
        origin: 'auto_input',
        confidence: 90,
        buttonConfidence: 0,
        pairScore: 80,
        inputGap: 40,
        buttonGap: 0
      })
    )

    expect(result).toMatchObject({ status: 'saved', staged: ['input', 'button'] })
    const patch = deps.savePatch.mock.calls[0]![1]
    expect(patch.repair?.input).toMatchObject({
      confidenceScore: 90,
      confidenceLevel: 'high',
      origin: 'discovery'
    })
    expect(patch.repair?.button).toMatchObject({
      confidenceScore: 95,
      confidenceLevel: 'high',
      origin: 'manual'
    })
  })

  it('refuses weak automatic evidence before writing anything', async () => {
    const deps = createIngest()
    const result = await deps.ingest(
      automaticPair({
        stage: 'pair',
        confidence: 60,
        buttonConfidence: 80,
        pairScore: 80,
        inputGap: 4,
        buttonGap: 35
      })
    )

    expect(result).toEqual({
      status: 'invalid_payload',
      reason: 'discovery_confidence_insufficient'
    })
    expect(deps.savePatch).not.toHaveBeenCalled()
  })

  it('refuses an automatic pair whose fingerprints are bare tags', async () => {
    const deps = createIngest()
    const result = await deps.ingest(
      pairPayload({
        discovery: {
          stage: 'pair',
          confidence: 90,
          buttonConfidence: 90,
          pairScore: 80,
          inputGap: 40,
          buttonGap: 35
        },
        input: {
          selector: 'div',
          candidates: ['div'],
          fingerprint: { tag: 'div' },
          sourceUrl: 'https://chatgpt.com/'
        },
        button: {
          selector: 'button',
          candidates: ['button'],
          fingerprint: { tag: 'button' },
          sourceUrl: 'https://chatgpt.com/'
        }
      })
    )

    expect(result).toEqual({
      status: 'invalid_payload',
      reason: 'discovery_identity_insufficient'
    })
    expect(deps.savePatch).not.toHaveBeenCalled()
  })

  it('refuses an automatic probe that reported an unclean composer', async () => {
    const deps = createIngest()
    const result = await deps.ingest(
      automaticPair({
        stage: 'pair',
        confidence: 90,
        buttonConfidence: 90,
        pairScore: 80,
        inputGap: 40,
        buttonGap: 35,
        probeCleanedUp: false
      })
    )

    expect(result).toEqual({
      status: 'invalid_payload',
      reason: 'discovery_probe_cleanup_failed'
    })
    expect(deps.savePatch).not.toHaveBeenCalled()
  })
})

describe('selector transfer payload validation', () => {
  it('accepts the documented payload', () => {
    expect('payload' in parseSelectorTransferPayload(payload())).toBe(true)
  })

  it('rejects an unknown version', () => {
    expect(parseSelectorTransferPayload(payload({ version: 2 }))).toEqual({
      reason: 'unsupported_version'
    })
  })

  it('rejects a request id that is too short to be one', () => {
    expect(parseSelectorTransferPayload(payload({ requestId: 'x' }))).toEqual({
      reason: 'invalid_request_id'
    })
  })

  it('rejects a primary selector that is not in the candidates', () => {
    expect(parseSelectorTransferPayload(payload({ selector: '#other' }))).toEqual({
      reason: 'primary_not_in_candidates'
    })
  })

  it('rejects a selector that smuggles code', () => {
    expect(parseSelectorTransferPayload(payload({ selector: 'a{}', candidates: ['a{}'] }))).toEqual(
      { reason: 'invalid_selector' }
    )
  })

  it('rejects a source url whose host is not the picked host', () => {
    expect(parseSelectorTransferPayload(payload({ sourceUrl: 'https://claude.ai/' }))).toEqual({
      reason: 'hostname_url_mismatch'
    })
  })

  it('rejects a non-https source url', () => {
    expect(parseSelectorTransferPayload(payload({ sourceUrl: 'http://chatgpt.com/' }))).toEqual({
      reason: 'invalid_url'
    })
  })

  it('rejects a fingerprint without a tag', () => {
    expect(parseSelectorTransferPayload(payload({ fingerprint: { role: 'textbox' } }))).toEqual({
      reason: 'missing_fingerprint_tag'
    })
  })

  it('drops unknown fingerprint fields instead of storing them', () => {
    const parsed = parseSelectorTransferPayload(
      payload({
        fingerprint: {
          tag: 'textarea',
          dataTestId: 'prompt',
          pageContent: 'a private prompt',
          classTokens: ['composer', '', 42]
        }
      })
    )
    expect('payload' in parsed).toBe(true)
    if (!('payload' in parsed) || parsed.payload.field === 'pair') return
    expect(parsed.payload.fingerprint).toEqual({
      tag: 'textarea',
      dataTestId: 'prompt',
      classTokens: ['composer']
    })
  })

  it('rejects a site id that is not a bounded string', () => {
    expect(parseSelectorTransferPayload(payload({ siteId: 42 }))).toEqual({
      reason: 'invalid_site_id'
    })
    expect(parseSelectorTransferPayload(payload({ siteId: 'x'.repeat(200) }))).toEqual({
      reason: 'invalid_site_id'
    })
  })

  it('rejects discovery metadata on a single-field payload', () => {
    expect(parseSelectorTransferPayload(payload({ discovery: { stage: 'pair' } }))).toEqual({
      reason: 'discovery_requires_pair'
    })
  })
})
