/**
 * Regression: an inherited locator must not look "re-picked".
 *
 * The send-time snapshot comes from the merged registry config, which
 * materialises `input: null` / `button: null` for every built-in platform. The
 * persisted config written by automatic discovery deliberately *omits* those
 * keys (`preserveAbsentLocators`). Comparing the two raw turned `null !==
 * undefined` into "the user re-picked the locator", so every self-healing
 * observation was dropped and the staged candidate could never be promoted.
 *
 * These tests drive the real orchestrator and store; they assert the persisted
 * counter, because that is the value the previous (broken) comparison silently
 * froze at zero.
 */
import {
  createRepairStore,
  createSendDiagnostics,
  healthyDiagnostics,
  loggerMockFactory,
  mockGetElectronApi,
  recoveredDiagnostics,
  repairElectronApiMockFactory,
  scriptDiagnostics
} from './repairStore.test-helpers'

import type { AiSelectorConfig } from '@shared-core/types'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ConfigCache } from '@features/ai/lib/aiSenderSupport'
import { reportSelectorRepair } from '@features/ai/lib/selectorRepair/reportSelectorRepair'

vi.mock('@shared/lib/electronApi', () => repairElectronApiMockFactory())

vi.mock('@shared/lib/logger', () => loggerMockFactory())

const HOST = 'example.com'
const URL = 'https://example.com/chat'
const STAGED_SELECTOR = 'textarea[data-testid="ask"]'

/** Shape written by `selectorAutoDiscovery`: staged candidate, no primary key. */
const DISCOVERED_CONFIG: AiSelectorConfig = {
  version: 2,
  repair: {
    input: {
      selector: STAGED_SELECTOR,
      strategy: 'candidate',
      confidenceScore: 95,
      confidenceLevel: 'high',
      firstSeenAt: 1_700_000_000_000,
      lastSeenAt: 1_700_000_000_000,
      successCount: 0,
      consecutiveSuccessCount: 0,
      origin: 'discovery',
      candidates: [STAGED_SELECTOR],
      baseSelector: null,
      sourceFingerprint: { tag: 'textarea', dataTestId: 'ask' }
    }
  },
  health: 'ready'
}

/** Shape the pipeline resolves at send start: registry defaults are explicit null. */
const SEND_TIME_CONFIG: AiSelectorConfig = {
  ...DISCOVERED_CONFIG,
  input: null,
  button: null,
  waitFor: null
}

let store = createRepairStore({ initial: {} })
const queryClient = { invalidateQueries: vi.fn() } as unknown as Parameters<
  typeof reportSelectorRepair
>[0]['queryClient']
const configCache: ConfigCache = { key: null, cache: null }

function send() {
  return reportSelectorRepair({
    aiConfig: SEND_TIME_CONFIG,
    currentUrl: URL,
    diagnostics: createSendDiagnostics({
      script: scriptDiagnostics(recoveredDiagnostics('input'), healthyDiagnostics('button'))
    }),
    queryClient,
    configCache
  })
}

describe('selector repair with an inherited locator', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    store = createRepairStore({ initial: { [HOST]: DISCOVERED_CONFIG } })
    mockGetElectronApi.mockReturnValue(store)
    configCache.key = null
    configCache.cache = null
  })

  it('keeps accruing staged successes instead of dropping them as stale', async () => {
    await send()
    expect(store.read(HOST)?.repair?.input?.consecutiveSuccessCount).toBe(1)

    await send()
    expect(store.read(HOST)?.repair?.input?.consecutiveSuccessCount).toBe(2)

    await send()
    const promoted = store.read(HOST)
    expect(promoted?.input).toBe(STAGED_SELECTOR)
    expect(promoted?.health).toBe('repaired')
  })
})
