// `@shared-core/*` rather than a relative path into `shared/`: the renderer
// names the cross-process tree by alias, and this was the one place that
// reached it relatively.
import type * as ErrorClassifier from '@shared-core/lib/errorClassifier'
import {
  normalizeSubmitMode,
  toAutomationConfig as normalizeAutomationConfig
} from '@shared-core/selectorConfig'
import type { AiPlatform, AiSelectorConfig, SelectorHealth } from '@shared-core/types'
import type { AiContentController } from '@shared-core/types/aiContent'

import { AI_CONFIG_KEY } from '@platform/electron/api/useAiApi'

import { configCacheEpochValue, invalidateConfigCaches } from '@shared/lib/configCacheEpoch'
import { getElectronApi } from '@shared/lib/electronApi'
import { reportSuppressedError } from '@shared/lib/logger'

import type { QueryClient } from '@tanstack/react-query'
import type { RefObject } from 'react'

import type {
  AiErrorClassification,
  AiSendOptions,
  SendImageResult,
  SendTextResult
} from '../model/types'

let errorClassifierPromise: Promise<typeof ErrorClassifier> | null = null
function loadErrorClassifier() {
  if (!errorClassifierPromise) {
    errorClassifierPromise = import('@shared-core/lib/errorClassifier')
  }
  return errorClassifierPromise
}

export interface AiConfig extends AiSelectorConfig {
  domainRegex?: string
  imageWaitTime?: number
  /** Görsel yapıştırdıktan sonra ek notu sona ekle; false = tüm alanı yeniden yaz */
  appendPromptAfterPaste?: boolean
  health?: SelectorHealth
}

interface CacheData {
  config: AiConfig
  regex: RegExp | null
}

export interface ConfigCache {
  key: string | null
  cache: CacheData | null
}

export interface UseAiSenderReturn {
  sendTextToAI: (text: string, options?: AiSendOptions) => Promise<SendTextResult>
  sendImageToAI: (imageDataUrl: string, options?: AiSendOptions) => Promise<SendImageResult>
  /**
   * Çoklu görseli tek mesaj olarak gönderir (web içerikleri).
   * Tüm ekler sırayla yapıştırılır, prompt bir kez eklenir, tek submit yapılır.
   */
  sendBulkToAI?: (imageDataUrls: string[], options?: AiSendOptions) => Promise<SendImageResult>
  /**
   * Bu hook'a bağlı content için bekleyen/işleyen tüm gönderimleri iptal
   * eder. Sıradaki `executePipelineStep` çağrısı `cancelled` hatasıyla
   * erken döner. Yeni bir istek tetiklendiğinde **otomatik** olarak da
   * çağrılır ("en yeni istek kazanır" semantiği).
   */
  cancelOngoing: () => void
}

export const POST_PASTE_PROMPT_DELAY = 900
export const IMAGE_UPLOAD_WAIT_DELAY = 1000
export const IMAGE_SUBMIT_READY_SETTLE_DELAY = 1200
export const IMAGE_SUBMIT_READY_TIMEOUT_BUFFER = 6000

/**
 * Native taraftaki `isAborted()` bayrağını set eden enjekte edilebilir komut.
 *
 * Renderer iptali (`cancelContentSends` / yeni istek) tek başına yalnızca
 * **sonraki** pipeline adımlarını durdurur. Çalışan bir script uzun metin
 * yazarken veya submit beklerken bundan habersiz devam eder; bu yüzden iptal,
 * sayfadaki `AbortController` üzerinden çalışan scripte de iletilir.
 *
 * Script preamble'ı her koşuda `getAbortSignal()` çağırır ve aborted bir
 * controller'ı taze bir controller ile değiştirir, böylece bu sinyal bir
 * sonraki gönderime sızmaz.
 */
const ABORT_PENDING_AUTOMATION_SCRIPT =
  'try{window.__quizlabAbortController&&window.__quizlabAbortController.abort()}catch(e){}'

/**
 * Bir content için henüz sonuçlanmamış abort komutu.
 *
 * Abort fire-and-forget bırakılırsa IPC/renderer gecikmesiyle A isteğinin
 * abort'u A bittikten **sonra** çalışabilir ve aynı sayfadaki B isteğinin
 * controller'ını iptal edebilir. Yeni görev başlamadan bu promise beklenir;
 * böylece gecikmiş abort yeni çalıştırmaya sızamaz.
 */
const contentAbortInFlight = new WeakMap<AiContentController, Promise<void>>()

/** Çalışan scripti iptal eder. Yok edilmiş content'e dokunmaz. */
function abortRunningAutomation(content: AiContentController): Promise<void> {
  const executeAbort = async () => {
    if (content.isDestroyed?.() === true) return
    try {
      await content.executeJavaScript(ABORT_PENDING_AUTOMATION_SCRIPT)
    } catch {
      // Navigasyon dokümanı değiştirmiş olabilir; iptal zaten anlamsız.
    }
  }
  const previous = contentAbortInFlight.get(content)
  // İlk abort komutu senkron başlatılır: kullanıcı iptali ile script arasında
  // gereksiz bir mikro-görev gecikmesi oluşmasın. Bekleyen bir abort varsa
  // sırayı korumak için ona zincirlenir.
  const run = previous ? previous.catch(() => undefined).then(executeAbort) : executeAbort()
  contentAbortInFlight.set(content, run)
  void run.finally(() => {
    if (contentAbortInFlight.get(content) === run) contentAbortInFlight.delete(content)
  })
  return run
}

/** Yeni bir script başlamadan önce bekleyen abort'ları kapatır. */
async function waitForPendingAbort(content: AiContentController): Promise<void> {
  const pending = contentAbortInFlight.get(content)
  if (pending) await pending.catch(() => undefined)
}

const contentQueues = new WeakMap<AiContentController, Promise<unknown>>()

/**
 * Per-content iptal bayrağı. `cancelContentSends` ile set edildiğinde,
 * sıradaki `executePipelineStep` çağrısı `cancelled` hatasıyla erken döner.
 * Bu sayede yeni bir istek geldiğinde eski istek yarı yolda iptal edilir.
 */
const contentCancelFlags = new WeakMap<AiContentController, { cancelled: boolean }>()
const contentVersions = new WeakMap<AiContentController, number>()
const contentRunningVersions = new WeakMap<AiContentController, number>()

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Resolves the effective auto-send flag for a single send request. The global
 * preference applies unless a caller overrides it per send; there is no "force"
 * override, so a disabled auto-send is never bypassed.
 */
export { normalizeSendErrorCode, resolveAutoSend } from './sendUtils'

/**
 * Bir hata kodunu sınıflandırır. Pipeline içindeki son adım hata kodu
 * döndüğünde çağrılır; sonuç `AiSendDiagnostics.classification` alanına
 * yazılır ve UI katmanı tarafından (toast i18n, fallback kararı) tüketilir.
 *
 * Bu fonksiyon `classifyAutomationError` (electron) ile aynı tabloyu
 * paylaşır; burada yalnızca renderer'ın ihtiyaç duyduğu alt kümeyi
 * (toastKey + retry + triggerFallback) taşır.
 */
export async function classifyAiSendError(raw: unknown): Promise<AiErrorClassification> {
  const mod = await loadErrorClassifier()
  const cls = mod.classifyAutomationError(raw)
  return {
    code: cls.code,
    category: cls.category,
    retry: cls.retry,
    toastKey: cls.toastKey,
    triggerFallback: cls.triggerFallback,
    isUserActionable: cls.isUserActionable
  }
}

/**
 * Per-content iptal bayrağı kaynağı. `getOrCreateCancelFlag` ile aynı
 * content için paylaşılan bir `{cancelled: boolean}` nesnesi döner; bu
 * nesne `cancelContentSends` ile set edilince sıradaki `executePipelineStep`
 * çağrısı "cancelled" hatasıyla erken döner.
 *
 * Bu sayede kullanıcı yeni bir istek tetiklediğinde, daha önce başlamış
 * ama henüz tamamlanmamış scriptler erken sonlandırılır — sayfa artık
 * yeni içerikle uğraşırken eski içerik için boşuna `executeJavaScript`
 * çağrısı yapılmaz.
 */
export function getOrCreateCancelFlag(content: AiContentController): { cancelled: boolean } {
  let flag = contentCancelFlags.get(content)
  if (!flag) {
    flag = { cancelled: false }
    contentCancelFlags.set(content, flag)
  }
  return flag
}

/**
 * Belirli bir content'e bağlı tüm bekleyen/işlem gören istekleri iptal eder.
 * Sonraki `executePipelineStep` çağrısı `cancelled` hatasıyla erken döner.
 *
 * Bayrak yoksa `getOrCreateCancelFlag` ile oluşturur (cancelled=false) ve
 * hemen true yapar. Bu sayede hiç `queueForContent` çağrısı yapılmamış
 * content'ler için de çağrı işe yarar.
 */
export function cancelContentSends(content: AiContentController): void {
  const flag = getOrCreateCancelFlag(content)
  flag.cancelled = true
  const v = (contentVersions.get(content) ?? 0) + 1
  contentVersions.set(content, v)
  // Çalışan bir script varsa iptali sayfaya da ilet: version bayrağı yalnızca
  // sonraki adımı durdurur, devam eden uzun yazımı/submit beklemesini durdurmaz.
  if (contentRunningVersions.has(content)) abortRunningAutomation(content)
}

/**
 * İptal bayrağını kontrol eder. Pipeline adımları `executeJavaScript`
 * çağrısı öncesinde bunu kontrol eder.
 */
export function isContentCancelled(content: AiContentController): boolean {
  const running = contentRunningVersions.get(content)
  if (running !== undefined) {
    const current = contentVersions.get(content)
    if (current !== undefined && current !== running) return true
  }
  return contentCancelFlags.get(content)?.cancelled === true
}

/**
 * Merges two AiConfigs, prioritizing the second one (override) if properties are defined.
 */
export function mergeAiConfigs(base: AiConfig, override: AiConfig | null | undefined): AiConfig {
  if (!override || typeof override !== 'object') return base

  const merged: AiConfig = { ...base }
  const keys = Object.keys(override) as (keyof AiConfig)[]

  for (const key of keys) {
    const val = override[key]
    if (val !== undefined) {
      if (key === 'appendPromptAfterPaste') {
        merged[key] = val !== false
      } else {
        Object.assign(merged, { [key]: val })
      }
    }
  }

  // Handle submitMode normalization specifically if it changed
  merged.submitMode =
    normalizeSubmitMode(override.submitMode) || normalizeSubmitMode(base.submitMode) || 'mixed'

  return merged
}

/**
 * Belirli bir content için kuyruğa bir görev ekler. Yeni görev başlamadan
 * önce `contentCancelFlags` üzerinden iptal kontrolü yapılır; eğer önceki
 * istek iptal edildiyse yenisi sıraya girmeden erken döner.
 *
 * Bu fonksiyonun bir başka sorumluluğu: yeni bir istek geldiğinde
 * `cancelContentSends` mantığını çağırarak **eski** kuyruktaki görevin
 * iptal bayrağını set eder. Yani "en yeni istek kazanır" semantiği.
 */
export function queueForContent<T>(
  content: AiContentController,
  task: () => Promise<T>
): Promise<T> {
  // Version-based cancellation: each queue entry gets a monotonic version.
  // If a newer entry arrives while this one is queued or running, the older
  // one is discarded via version mismatch (covers both queue wait and
  // mid-pipeline isContentCancelled checks via contentRunningVersions).
  const myVersion = (contentVersions.get(content) ?? 0) + 1
  contentVersions.set(content, myVersion)
  // Keep flag compatibility for external cancelContentSends callers
  const flag: { cancelled: boolean } = { cancelled: false }
  contentCancelFlags.set(content, flag)
  // Mark any previous running task as cancelled via version bump
  // (the previous flag object remains reachable by its task's closure via
  // version mismatch, not via shared mutation).
  //
  // Version mismatch only stops the *next* pipeline step. If a script is
  // already executing, tell the page to abort it as well so a long typing run
  // or submit wait cannot keep writing while the new send is queued.
  if (contentRunningVersions.has(content)) abortRunningAutomation(content)

  const previous = contentQueues.get(content) ?? Promise.resolve()
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      if ((contentVersions.get(content) ?? 0) !== myVersion) {
        // Bu görev **hiç çalışmadı**: sıraya girmeden önce sürümü ezildi.
        // Hedefe bu yüzden dokunulmadığı kesin, dolayısıyla aşama açıkça
        // bildirilir ve otomatik tekrar güvenli kalır. Aşamasız bir iptal
        // "belirsiz" sayılıp tekrarı kapatacağı için burada atlansaydı
        // güvenli bir durum gereksiz yere kullanıcı müdahalesine kalırdı.
        return { success: false, error: 'cancelled', stage: 'not_started' } as unknown as T
      }
      // Gecikmiş bir abort komutu yeni script başladıktan sonra çalışırsa bu
      // isteğin controller'ını iptal ederdi. Yeni görev, bekleyen abort
      // tamamlanmadan başlamaz.
      await waitForPendingAbort(content)
      contentRunningVersions.set(content, myVersion)
      try {
        return await task()
      } finally {
        if (contentRunningVersions.get(content) === myVersion) {
          contentRunningVersions.delete(content)
        }
      }
    })
  contentQueues.set(
    content,
    next.catch(() => undefined)
  )
  return next
}

export const toAutomationConfig = normalizeAutomationConfig

/**
 * Invalidates all in-memory sender config caches across hooks (e.g. after a
 * manual Magic Selector pick or selector settings update/deletion).
 *
 * Re-exported rather than reimplemented: the platform hooks that write the
 * config have to be able to fire this, and they sit below `@features/ai` in the
 * layer order. See `@shared/lib/configCacheEpoch`.
 */

/**
 * Drops the memoized per-content AI config.
 *
 * The cache key embeds the URL, the current AI and the *base* registry config
 * — none of which change when a selector repair is promoted on disk. Without
 * this reset the runtime would keep feeding the pre-repair selectors into the
 * next send even though the persisted config is already correct.
 */
export function resetConfigCache(configCache: ConfigCache): void {
  invalidateConfigCaches()
  configCache.key = null
  configCache.cache = null
}

export function buildPromptText(text: string, prompt?: string | null) {
  if (!prompt) {
    return text
  }

  return `${prompt}\n\n${text}`
}

export function mergePromptText(basePrompt?: string | null, extraPrompt?: string | null) {
  const normalizedBase = basePrompt?.trim()
  const normalizedExtra = extraPrompt?.trim()

  if (normalizedBase && normalizedExtra) {
    return `${normalizedBase}\n\n${normalizedExtra}`
  }

  return normalizedExtra || normalizedBase || ''
}

export function isContentUsable(
  contentRef: RefObject<AiContentController | null>,
  content: AiContentController,
  expected?: AiContentController | null
) {
  if (expected && content !== expected) {
    return false
  }
  if (contentRef.current !== content) {
    return false
  }
  return content.isDestroyed?.() !== true
}

/**
 * Renderer-side retry gate for automatic discovery.
 *
 * A failed discovery still caches the merged config (so sends are not blocked),
 * but the cache must not hide the next safe retry forever. This mirrors the main
 * process cooldown: within the window the cached config is returned without any
 * IPC; after it, the cache entry is bypassed once and discovery can run again.
 */
const DISCOVERY_RETRY_MS = 30_000
const discoveryRetryAt = new Map<string, number>()

function configNeedsDiscovery(config: AiConfig): boolean {
  const submitMode = normalizeSubmitMode(config.submitMode) || 'mixed'
  const repair = config.repair ?? null
  const needsInput = !config.input && !repair?.input?.selector
  const needsButton = submitMode !== 'enter_key' && !config.button && !repair?.button?.selector
  return needsInput || needsButton
}

/** Test seam: the retry backoff is per renderer process. */
export function __resetDiscoveryRetryForTests(): void {
  discoveryRetryAt.clear()
}

export async function getCachedAiConfig(options: {
  baseConfig: AiPlatform | AiConfig
  configCache: ConfigCache
  currentAI: string
  queryClient: QueryClient
  content: AiContentController
}): Promise<CacheData> {
  const { baseConfig, configCache, currentAI, queryClient, content } = options

  if (typeof content.getURL !== 'function') {
    return { config: baseConfig, regex: null }
  }

  const currentUrl = content.getURL()
  if (!currentUrl) {
    return { config: baseConfig, regex: null }
  }

  let hostname = ''
  try {
    hostname = new URL(currentUrl).hostname
  } catch {
    return { config: baseConfig, regex: null }
  }

  const queryInvalidated =
    typeof queryClient?.getQueryState === 'function' &&
    queryClient.getQueryState(AI_CONFIG_KEY(hostname))?.isInvalidated === true

  const configSignature = JSON.stringify(baseConfig || {})
  const cacheKey = `${currentUrl}::${currentAI}::${configSignature}::${configCacheEpochValue()}`

  if (!queryInvalidated && configCache.key === cacheKey && configCache.cache) {
    const retryAt = discoveryRetryAt.get(hostname) ?? 0
    // Only a previously attempted discovery schedules a retry. Without one, an
    // incomplete cached config is still a normal cache hit (the caller may be a
    // unit test or a host with no managed view).
    const retryPending = retryAt > 0 && Date.now() >= retryAt
    if (!configNeedsDiscovery(configCache.cache.config) || !retryPending) {
      return configCache.cache
    }
  }

  try {
    const api = getElectronApi()
    let customConfig = (await queryClient.fetchQuery({
      queryKey: AI_CONFIG_KEY(hostname),
      queryFn: () => {
        if (!api) return null
        return api.getAiConfig(hostname)
      },
      staleTime: 1000 * 60 * 5
    })) as AiConfig | null

    // First-run setup: no effective composer pair yet. Ask the managed view to
    // discover it automatically; the main process re-verifies every candidate
    // against this same DOM and refuses to overwrite an existing locator. A
    // failure simply leaves the manual Magic Selector as the next step.
    //
    // The check runs against the *effective* config (platform default + user
    // override), not the stored override alone: a working default selector must
    // never trigger an IPC call or a probe. Only a genuinely missing locator
    // does. An enter-key site does not need a button at all, and a staged
    // candidate already covers its field while it earns promotion.
    const effectiveConfig = mergeAiConfigs(baseConfig, customConfig as AiConfig | null)
    const effectiveSubmitMode =
      normalizeSubmitMode(effectiveConfig.submitMode) ||
      normalizeSubmitMode(baseConfig.submitMode) ||
      'mixed'
    const storedRepair = (customConfig as AiConfig | null)?.repair ?? null
    const hasStagedInput = Boolean(storedRepair?.input?.selector)
    const hasStagedButton = Boolean(storedRepair?.button?.selector)
    const needsInput = !effectiveConfig.input && !hasStagedInput
    const needsButton =
      effectiveSubmitMode !== 'enter_key' && !effectiveConfig.button && !hasStagedButton
    const needsDiscovery = needsInput || needsButton
    const discoveryAllowed =
      needsDiscovery &&
      Boolean(api) &&
      typeof api?.aiView?.discoverSelectors === 'function' &&
      content.isDestroyed?.() !== true &&
      !isContentCancelled(content)
    if (discoveryAllowed && api) {
      try {
        const outcome = await api.aiView.discoverSelectors(hostname, {
          ...(typeof content.viewId === 'string' && content.viewId
            ? { viewId: content.viewId }
            : {}),
          submitMode: effectiveSubmitMode,
          missingFields: [
            ...(needsInput ? (['input'] as const) : []),
            ...(needsButton ? (['button'] as const) : [])
          ],
          ...(!needsInput && effectiveConfig.input
            ? {
                preservedInput: {
                  selector: effectiveConfig.input,
                  candidates:
                    Array.isArray(effectiveConfig.inputCandidates) &&
                    effectiveConfig.inputCandidates.length > 0
                      ? effectiveConfig.inputCandidates
                      : [effectiveConfig.input],
                  fingerprint: effectiveConfig.inputFingerprint ?? null
                }
              }
            : {}),
          ...(!needsButton && effectiveSubmitMode !== 'enter_key' && effectiveConfig.button
            ? {
                preservedButton: {
                  selector: effectiveConfig.button,
                  candidates:
                    Array.isArray(effectiveConfig.buttonCandidates) &&
                    effectiveConfig.buttonCandidates.length > 0
                      ? effectiveConfig.buttonCandidates
                      : [effectiveConfig.button],
                  fingerprint: effectiveConfig.buttonFingerprint ?? null
                }
              }
            : {})
        })
        if (outcome?.status === 'detected') {
          discoveryRetryAt.delete(hostname)
          invalidateConfigCaches()
          await queryClient.invalidateQueries({ queryKey: AI_CONFIG_KEY(hostname) })
          customConfig = (await api.getAiConfig(hostname)) as AiConfig | null
        } else {
          // Cooldown, in-flight, cancellation and failures all back off. The
          // cached config is still returned so the send is never blocked.
          discoveryRetryAt.set(hostname, Date.now() + DISCOVERY_RETRY_MS)
        }
      } catch (err) {
        discoveryRetryAt.set(hostname, Date.now() + DISCOVERY_RETRY_MS)
        reportSuppressedError('discoverAiSelectors', { cause: err })
      }
    } else if (needsDiscovery) {
      // No managed view / no API yet (for example the first render before the
      // composer exists). Schedule the same bounded retry instead of pinning an
      // incomplete config in the cache forever.
      discoveryRetryAt.set(hostname, Date.now() + DISCOVERY_RETRY_MS)
    }

    const selectorConfig = customConfig && typeof customConfig === 'object' ? customConfig : null

    const finalConfig = mergeAiConfigs(baseConfig, selectorConfig)

    let regex: RegExp | null = null
    if (finalConfig.domainRegex) {
      if (finalConfig.domainRegex.length <= 200) {
        try {
          regex = new RegExp(finalConfig.domainRegex)
        } catch {
          // invalid pattern — regex stays null
        }
      }
    }

    const data = {
      config: finalConfig,
      regex
    }

    configCache.key = cacheKey
    configCache.cache = data
    return data
  } catch (err) {
    reportSuppressedError('getCachedAiConfig', { cause: err })
    return { config: baseConfig, regex: null }
  }
}
