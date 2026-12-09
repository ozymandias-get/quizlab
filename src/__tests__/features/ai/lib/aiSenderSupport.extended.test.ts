/**
 * Extended AI sender support tests covering resolveAutoSend, getCachedAiConfig,
 * and additional edge cases for the merge/normalize utilities.
 */
import type { AiContentController } from '@shared-core/types/aiContent'

import { getElectronApi } from '@shared/lib/electronApi'

import type { AiConfig } from '@features/ai/lib/aiSenderSupport'
import {
  __resetDiscoveryRetryForTests,
  buildPromptText,
  getCachedAiConfig,
  mergeAiConfigs,
  normalizeSendErrorCode,
  resolveAutoSend,
  toAutomationConfig
} from '@features/ai/lib/aiSenderSupport'

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/lib/electronApi', () => ({
  getElectronApi: vi.fn(() => ({
    getAiConfig: vi.fn().mockResolvedValue({ input: 'remote-input' })
  }))
}))

vi.mock('@shared/lib/logger', () => ({
  reportSuppressedError: vi.fn(),
  Logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}))

const makeController = (
  url: string | null = 'https://chatgpt.com/?model=gpt-4'
): AiContentController =>
  ({
    isDestroyed: () => false,
    getURL: () => url
  }) as unknown as AiContentController

const makeQueryClient = (fetchResult: unknown) =>
  ({
    fetchQuery: vi.fn().mockResolvedValue(fetchResult)
  }) as any

describe('resolveAutoSend', () => {
  // A defined per-call option wins; an absent one falls back to the global
  // preference. The rows that matter most are the last two: a disabled global
  // must stay un-bypassable (the removed `forceAutoSend` escape hatch let the
  // composer submit anyway).
  it.each([
    ['a per-call true overrides a false global', false, { autoSend: true }, true],
    ['a per-call false overrides a true global', true, { autoSend: false }, false],
    ['no options falls back to a true global', true, undefined, true],
    ['no options falls back to a false global', false, undefined, false],
    ['empty options falls back to a true global', true, {}, true],
    ['empty options falls back to a false global', false, {}, false],
    ['a false global cannot be bypassed by a false per-call', false, { autoSend: false }, false],
    ['a false global cannot be bypassed by no options', false, {}, false]
  ])('%s', (_case, globalPref, options, expected) => {
    expect(resolveAutoSend(globalPref as boolean, options as any)).toBe(expected)
  })
})

describe('getCachedAiConfig', () => {
  let cache: { key: string | null; cache: any }

  beforeEach(() => {
    cache = { key: null, cache: null }
    __resetDiscoveryRetryForTests()
  })

  it.each([
    ['content has no getURL method', () => ({}) as AiContentController],
    ['getURL returns null', () => makeController(null)]
  ])('returns base config when %s', async (_label, makeContent) => {
    const base: AiConfig = { input: 'i' }
    const result = await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient: makeQueryClient(null),
      content: makeContent()
    })
    expect(result.config).toBe(base)
    expect(result.regex).toBeNull()
  })

  it('fetches and caches the merged config on first call', async () => {
    const base: AiConfig = { input: 'base-input', submitMode: 'mixed' }
    const remote = { input: 'remote-input', domainRegex: '^chatgpt\\.' }

    const result = await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient: makeQueryClient(remote),
      content: makeController('https://chatgpt.com/c/abc')
    })

    // Override should win
    expect(result.config.input).toBe('remote-input')
    expect(result.regex).toBeInstanceOf(RegExp)
    // Cache should be populated
    expect(cache.key).toContain('chatgpt')
    expect(cache.cache).toBe(result)
  })

  it('returns cached entry on second call with the same key', async () => {
    const base: AiConfig = { input: 'i' }
    const content = makeController('https://chatgpt.com/c/abc')
    const queryClient = makeQueryClient({ input: 'remote' })

    const first = await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content
    })

    // Second call should not re-fetch
    const second = await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content
    })

    expect(second).toBe(first)
    expect(queryClient.fetchQuery).toHaveBeenCalledTimes(1)
  })

  it('busts cache when AI key changes', async () => {
    const base: AiConfig = { input: 'i' }
    const content = makeController('https://chatgpt.com/c/abc')
    const queryClient = makeQueryClient({ input: 'remote' })

    await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content
    })

    await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'gemini', // different AI
      queryClient,
      content
    })

    expect(queryClient.fetchQuery).toHaveBeenCalledTimes(2)
  })

  it('busts cache when base config changes', async () => {
    const content = makeController('https://chatgpt.com/c/abc')
    const queryClient = makeQueryClient({ input: 'remote' })

    await getCachedAiConfig({
      baseConfig: { input: 'first' },
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content
    })

    await getCachedAiConfig({
      baseConfig: { input: 'second' }, // different config
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content
    })

    expect(queryClient.fetchQuery).toHaveBeenCalledTimes(2)
  })

  it('returns base config and suppresses error on fetch failure', async () => {
    const base: AiConfig = { input: 'i' }
    const queryClient = {
      fetchQuery: vi.fn().mockRejectedValue(new Error('IPC down'))
    } as any
    const reportSuppressedError = (await import('@shared/lib/logger'))
      .reportSuppressedError as unknown as ReturnType<typeof vi.fn>
    reportSuppressedError.mockClear()

    const result = await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content: makeController()
    })

    expect(result.config).toBe(base)
    expect(result.regex).toBeNull()
    expect(reportSuppressedError).toHaveBeenCalled()
  })

  it.each([
    ['null custom config', null],
    ['non-object custom config', 'not-an-object']
  ])('handles %s gracefully', async (_label, remote) => {
    const base: AiConfig = { input: 'i' }
    const result = await getCachedAiConfig({
      baseConfig: base,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient: makeQueryClient(remote),
      content: makeController()
    })
    // Should not crash; base wins. (A null override returns the base itself;
    // a non-object merge may copy, so only the field is pinned there.)
    if (remote === null) {
      expect(result.config).toBe(base)
    } else {
      expect(result.config.input).toBe('i')
    }
  })
})

describe('automatic discovery trigger', () => {
  let cache: { key: string | null; cache: any }

  beforeEach(() => {
    cache = { key: null, cache: null }
    __resetDiscoveryRetryForTests()
  })

  function stubApi(discoverSelectors: ReturnType<typeof vi.fn>) {
    ;(getElectronApi as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      getAiConfig: vi.fn().mockResolvedValue(null),
      aiView: { discoverSelectors }
    })
  }

  // Discovery starts only when the effective pair is genuinely missing: a
  // working default, an enter-key site (no button needed) and staged
  // candidates — stored or carried by the base config itself (there is no
  // stored override in that last case; the cache gate reads coverage from
  // the effective config either way) — all count as coverage.
  it.each([
    [
      'the effective default config already works',
      { input: '#default-input', button: '#default-button', submitMode: 'mixed' },
      null,
      false
    ],
    [
      'an enter-key site needs no button',
      { input: '#default-input', submitMode: 'enter_key' },
      null,
      false
    ],
    ['the effective pair is genuinely missing', {}, null, true],
    [
      'a staged candidate in the stored override covers both fields',
      {},
      {
        repair: {
          input: { selector: '#staged-input', strategy: 'candidate' },
          button: { selector: '#staged-button', strategy: 'candidate' }
        }
      },
      false
    ],
    [
      'staged candidates carried by the base config cover both fields',
      {
        submitMode: 'mixed',
        repair: {
          input: { selector: '#base-staged-input', strategy: 'candidate' },
          button: { selector: '#base-staged-button', strategy: 'candidate' }
        }
      },
      null,
      false
    ]
  ])('discovery trigger: %s', async (_label, baseConfig, remote, shouldDiscover) => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'existing_ok' })
    stubApi(discoverSelectors)

    await getCachedAiConfig({
      baseConfig: baseConfig as AiConfig,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient: makeQueryClient(remote),
      content: makeController()
    })

    if (shouldDiscover) {
      expect(discoverSelectors).toHaveBeenCalledTimes(1)
    } else {
      expect(discoverSelectors).not.toHaveBeenCalled()
    }
  })

  it('keeps the default input when only the button is missing', async () => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'detected' })
    const getAiConfig = vi.fn().mockResolvedValue({
      version: 2,
      repair: {
        button: {
          selector: '#staged-button',
          strategy: 'candidate',
          confidenceScore: 90,
          confidenceLevel: 'high',
          firstSeenAt: 1,
          lastSeenAt: 1,
          successCount: 0,
          consecutiveSuccessCount: 0
        }
      }
    })
    ;(getElectronApi as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      getAiConfig,
      aiView: { discoverSelectors }
    })
    const queryClient = {
      fetchQuery: vi.fn().mockResolvedValue(null),
      invalidateQueries: vi.fn().mockResolvedValue(undefined)
    } as any

    const baseInputFingerprint = { tag: 'div', contentEditable: true, ariaLabel: 'Message' }
    const result = await getCachedAiConfig({
      baseConfig: {
        input: '#base-input',
        inputCandidates: ['#base-input', '#base-input-alt'],
        inputFingerprint: baseInputFingerprint,
        waitFor: '#base-input',
        submitMode: 'mixed'
      },
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content: makeController()
    })

    expect(discoverSelectors).toHaveBeenCalledWith(
      'chatgpt.com',
      expect.objectContaining({
        missingFields: ['button'],
        submitMode: 'mixed',
        preservedInput: expect.objectContaining({ selector: '#base-input' })
      })
    )
    // The stored auto-discovery record has no input key, so the platform default
    // (primary, candidates, fingerprint and waitFor) is preserved instead of being
    // shadowed by nulls.
    expect(result.config.input).toBe('#base-input')
    expect(result.config.inputCandidates).toEqual(['#base-input', '#base-input-alt'])
    expect(result.config.inputFingerprint).toEqual(baseInputFingerprint)
    expect(result.config.waitFor).toBe('#base-input')
  })

  it('keeps the default button when only the input is missing', async () => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'detected' })
    stubApi(discoverSelectors)

    const baseButtonFingerprint = { tag: 'button', type: 'submit', ariaLabel: 'Send message' }
    await getCachedAiConfig({
      baseConfig: {
        button: '#base-button',
        buttonCandidates: ['#base-button', '#base-button-alt'],
        buttonFingerprint: baseButtonFingerprint,
        submitMode: 'mixed'
      },
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient: makeQueryClient(null),
      content: makeController()
    })

    expect(discoverSelectors).toHaveBeenCalledWith(
      'chatgpt.com',
      expect.objectContaining({
        missingFields: ['input'],
        submitMode: 'mixed',
        preservedButton: expect.objectContaining({
          selector: '#base-button',
          candidates: ['#base-button', '#base-button-alt'],
          fingerprint: baseButtonFingerprint
        })
      })
    )
  })

  it('retries a failed discovery only after the bounded backoff', async () => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'needs_manual' })
    stubApi(discoverSelectors)
    const queryClient = makeQueryClient(null)
    const options = {
      baseConfig: {},
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content: makeController()
    }

    await getCachedAiConfig(options)
    expect(discoverSelectors).toHaveBeenCalledTimes(1)

    // A cached incomplete config does not probe again inside the window.
    await getCachedAiConfig(options)
    expect(discoverSelectors).toHaveBeenCalledTimes(1)

    const now = Date.now()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(now + 31_000)
      await getCachedAiConfig(options)
      expect(discoverSelectors).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the cache hit after backoff when staged repairs cover the cached config', async () => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'needs_manual' })
    stubApi(discoverSelectors)
    const queryClient = makeQueryClient({ submitMode: 'mixed' })
    const options = {
      baseConfig: {} as AiConfig,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content: makeController()
    }

    // First call probes and schedules the retry; the cached config it leaves
    // behind has neither primary locator.
    await getCachedAiConfig(options)
    expect(discoverSelectors).toHaveBeenCalledTimes(1)

    // A staged repair lands in the cached effective config between calls.
    cache.cache.config.repair = {
      input: { selector: '#staged-input', strategy: 'candidate' },
      button: { selector: '#staged-button', strategy: 'candidate' }
    }

    const now = Date.now()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(now + 31_000)
      await getCachedAiConfig(options)
      // The backoff has expired, so only the gate's repair coverage can keep
      // this a cache hit: no re-fetch and no new probe.
      expect(queryClient.fetchQuery).toHaveBeenCalledTimes(1)
      expect(discoverSelectors).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the cache hit after backoff for an enter-key config missing only its button', async () => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'needs_manual' })
    stubApi(discoverSelectors)
    const queryClient = makeQueryClient({ submitMode: 'enter_key' })
    const options = {
      baseConfig: {} as AiConfig,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content: makeController()
    }

    await getCachedAiConfig(options)
    expect(discoverSelectors).toHaveBeenCalledTimes(1)

    // The input is covered by the time of the second call; only the button
    // is missing, and an enter-key site never needs one.
    cache.cache.config.input = '#covered-input'

    const now = Date.now()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(now + 31_000)
      await getCachedAiConfig(options)
      expect(queryClient.fetchQuery).toHaveBeenCalledTimes(1)
      expect(discoverSelectors).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('serves an incomplete cached config as a normal hit when no retry was ever scheduled', async () => {
    const discoverSelectors = vi.fn().mockResolvedValue({ status: 'existing_ok' })
    stubApi(discoverSelectors)
    const queryClient = makeQueryClient({ submitMode: 'mixed' })
    const options = {
      baseConfig: { input: '#base-input', button: '#base-button', submitMode: 'mixed' } as AiConfig,
      configCache: cache,
      currentAI: 'chatgpt',
      queryClient,
      content: makeController()
    }

    const first = await getCachedAiConfig(options)
    expect(discoverSelectors).not.toHaveBeenCalled()

    // The cached config becomes incomplete without any discovery attempt
    // having scheduled a retry for this host (`retryAt` stays 0).
    delete cache.cache.config.input
    delete cache.cache.config.button

    const second = await getCachedAiConfig(options)
    expect(second).toBe(first)
    expect(queryClient.fetchQuery).toHaveBeenCalledTimes(1)
    expect(discoverSelectors).not.toHaveBeenCalled()
  })
})

describe('mergeAiConfigs - additional edge cases', () => {
  it('handles empty override object', () => {
    const base: AiConfig = { input: 'i', button: 'b' }
    const result = mergeAiConfigs(base, {})
    expect(result.input).toBe('i')
    expect(result.button).toBe('b')
  })

  it('falls back to base submitMode when override is empty string', () => {
    // 'enter' is normalized to 'enter_key' inside normalizeSubmitMode
    const base: AiConfig = { submitMode: 'enter_key' }
    const result = mergeAiConfigs(base, { submitMode: '' as any })
    expect(result.submitMode).toBe('enter_key')
  })

  it('appends non-undefined keys from override', () => {
    const base: AiConfig = { input: 'i' }
    const result = mergeAiConfigs(base, {
      input: 'override',
      button: 'btn',
      waitFor: 'wait'
    })
    expect(result.input).toBe('override')
    expect(result.button).toBe('btn')
    expect(result.waitFor).toBe('wait')
  })

  it('does not override with undefined values', () => {
    const base: AiConfig = { input: 'i', button: 'b' }
    const result = mergeAiConfigs(base, { input: undefined, button: undefined })
    expect(result.input).toBe('i')
    expect(result.button).toBe('b')
  })
})

describe('toAutomationConfig - additional edge cases', () => {
  it.each([
    [
      'null nullable fields stay null',
      { input: null, button: null, waitFor: null },
      { input: null, button: null, waitFor: null }
    ],
    [
      'non-array candidates become null',
      { inputCandidates: 'not-array', buttonCandidates: 42 },
      { inputCandidates: null, buttonCandidates: null }
    ],
    ['an empty input yields null everywhere', {}, { inputFingerprint: null }],
    [
      'array candidates are kept as-is',
      { inputCandidates: ['a', 'b'], buttonCandidates: ['c', 'd'] },
      { inputCandidates: ['a', 'b'], buttonCandidates: ['c', 'd'] }
    ],
    [
      'non-string sourceUrl/sourceHostname become null',
      { sourceUrl: 123, sourceHostname: null },
      { sourceUrl: null, sourceHostname: null }
    ]
  ])('%s', (_case, input, expected) => {
    expect(toAutomationConfig(input as any)).toMatchObject(expected)
  })
})

describe('normalizeSendErrorCode - additional edge cases', () => {
  it.each([
    ['a real code passes through', 'webview_not_ready', 'webview_not_ready'],
    ['a spaces-only string falls back', '   ', 'fb'],
    ['a tab/newline-only string falls back', '\t\n', 'fb'],
    ['a boolean falls back', true, 'fb'],
    ['false falls back', false, 'fb'],
    ['an array falls back', [1, 2, 3], 'fb'],
    ['a number is stringified', 0, '0'],
    ['a negative number is stringified', -1, '-1'],
    ['the string "0" is preserved, not falsy-coerced', '0', '0']
  ])('%s', (_case, raw, expected) => {
    expect(normalizeSendErrorCode(raw, 'fb')).toBe(expected)
  })
})

describe('buildPromptText - PDF formatting survives the AI transfer boundary', () => {
  it('prepends the prompt without collapsing paragraphs, tables or Unicode', () => {
    const extracted =
      '## Başlık\n\n' +
      'Kronik böbrek hastalığı ilerleyici ve kalıcı kayıpla karakterizedir.\n\n' +
      '| Hastalık | MCV | Retikülosit |\n' +
      '| --- | --- | --- |\n' +
      '| Demir eksikliği | Düşük | Düşük |\n\n' +
      'Na⁺ 140 mmol/L, HCO₃⁻ 24 mmol/L, HbA1c %5–10.'

    const finalText = buildPromptText(extracted, 'Aşağıdaki metni özetle:')

    expect(finalText).toBe(`Aşağıdaki metni özetle:\n\n${extracted}`)
    expect(finalText).toContain('| --- | --- |')
    expect(finalText).toContain('Na⁺ 140 mmol/L')
    expect(finalText).toContain('HCO₃⁻ 24 mmol/L')
    expect(finalText.split('\n\n').length).toBeGreaterThan(3)
  })
})
