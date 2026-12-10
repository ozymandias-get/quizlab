import type { WebContents } from 'electron'

import { Logger } from '../../core/logger.js'
import { getManagedAiView, liveUrlOf, type ManagedAiView, views } from './aiViewState.js'
import { isUrlTrustedForTarget } from './aiViewTargets.js'

/**
 * CDP oturumu ve belge koruması.
 *
 * Bu modül tek sorumluluk taşır: hedef `WebContents`'i kayıt defterinden
 * çözümlemek, belge kimliği + origin kilidini yakalamak, debugger oturumunu
 * (attach/detach, komut zaman aşımı, detach izleme) yönetmek ve aynı
 * görünüme gelen işlemleri serileştirmek. Başka bir bileşene ait debugger
 * oturumu asla bozulmaz: `attachedByUs` değilse `detach` çağrılmaz.
 */

type CdpDebugger = WebContents['debugger']

const DEFAULT_COMMAND_TIMEOUT_MS = 15_000
const EVALUATE_TIMEOUT_MS = 10_000

/** Aktif belge kilidi: hedef kimliği, belge sürümü, origin ve URL birlikte tutulur. */
export interface DocumentGuard {
  entry: ManagedAiView
  documentToken: string
  origin: string
  url: string
}

export function documentTokenOf(entry: ManagedAiView): string {
  return `${entry.generation}:${entry.documentRevision}`
}

export function isDocumentGuardCurrent(guard: DocumentGuard): boolean {
  const { entry } = guard
  if (views.get(entry.viewId) !== entry) return false
  if (entry.webContents.isDestroyed()) return false
  if (documentTokenOf(entry) !== guard.documentToken) return false
  const liveUrl = liveUrlOf(entry)
  if (liveUrl !== guard.url) return false
  let origin: string
  try {
    origin = new URL(liveUrl).origin
  } catch {
    return false
  }
  return origin === guard.origin
}

export type DocumentGuardResult = { ok: true; guard: DocumentGuard } | { ok: false; reason: string }

export function captureDocumentGuard(viewId: string, expectedUrl?: string): DocumentGuardResult {
  const entry = getManagedAiView(viewId)
  if (!entry) return { ok: false, reason: 'view_not_found' }
  const url = liveUrlOf(entry)
  if (expectedUrl !== undefined && url !== expectedUrl) {
    return { ok: false, reason: 'url_changed' }
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'invalid_url' }
  }
  if (parsed.protocol !== 'https:' || !isUrlTrustedForTarget(entry.target, url)) {
    return { ok: false, reason: 'untrusted_origin' }
  }
  return {
    ok: true,
    guard: { entry, documentToken: documentTokenOf(entry), origin: parsed.origin, url }
  }
}

const operationTails = new Map<string, Promise<void>>()
/**
 * Zaman aşımı sonrası drenajı doğrulanamayan görünümler. Bu görünümlerde yeni
 * mutasyon, aynı kanalda işaretçi komutu tamamlanmadan başlatılmaz.
 */
const unverifiedViews = new Set<string>()
const DRAIN_TIMEOUT_MS = 3_000

export class CdpSessionUnverifiedError extends Error {
  constructor() {
    super('cdp_session_unverified')
    this.name = 'CdpSessionUnverifiedError'
  }
}

/** Aynı görünüme gelen CDP işlemlerini serileştirir; oturum asla çakışmaz. */
export function enqueueCdpForView<T>(viewId: string, run: () => Promise<T>): Promise<T> {
  const previous = operationTails.get(viewId) ?? Promise.resolve()
  const settled = previous.then(run, run)
  const tail = settled.then(
    () => undefined,
    () => undefined
  )
  operationTails.set(viewId, tail)
  void tail.then(() => {
    if (operationTails.get(viewId) === tail) operationTails.delete(viewId)
  })
  return settled
}

export function cdpSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export interface CdpDebuggerSession {
  debugger: CdpDebugger
  /** DevTools zaten bağlıysa oturum bizim değildir ve biz detach etmeyiz. */
  attachedByUs: boolean
  /** İşlem sırasında detach oldu mu? */
  wasDetached: boolean
  sendCommand(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<unknown>
  evaluate(expression: string): Promise<unknown>
  dispose: () => Promise<void>
}

/**
 * Debugger oturumu edinir. Attach hatasında `detach` dinleyicisi geri alınır;
 * aksi halde her başarısız denemede dinleyici birikir (sızıntı). Önceden bağlı
 * bir oturum bulunursa ona ait dinleyici yalnızca kendi `wasDetached`
 * bayrağını işaretler ve dispose oturumu kapatmaz.
 *
 * @throws attach hatası — dinleyici temizlenmiş olarak yeniden fırlatılır.
 */
export function acquireCdpDebugger(webContents: WebContents, viewId?: string): CdpDebuggerSession {
  const webContentsDebugger = webContents.debugger
  let wasDetached = false
  const onDetach = () => {
    wasDetached = true
  }
  webContentsDebugger.on('detach', onDetach)
  let attachedByUs = false
  try {
    if (!webContentsDebugger.isAttached()) {
      webContentsDebugger.attach()
      attachedByUs = true
    }
  } catch (error) {
    webContentsDebugger.removeListener('detach', onDetach)
    throw error
  }

  let hasTimedOutCommand = false
  let isDrainVerified = !(viewId && unverifiedViews.has(viewId))

  const rawSend = (
    method: string,
    params: Record<string, unknown> | undefined,
    timeoutMs: number
  ): Promise<unknown> => {
    let timer: NodeJS.Timeout | null = null
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('cdp_command_timeout')), timeoutMs)
      timer.unref?.()
    })
    return Promise.race([webContentsDebugger.sendCommand(method, params), timeout]).finally(() => {
      if (timer) clearTimeout(timer)
    })
  }

  // Aynı kanalda işaretçi komutu: yanıtı, önceki gecikmiş komutun işlendiğini
  // (ya da düştüğünü) kanıtlar; kanal sıralıdır.
  const drainMarker = (): Promise<unknown> =>
    rawSend('Runtime.evaluate', { expression: '1+1', returnByValue: true }, DRAIN_TIMEOUT_MS)

  const session: CdpDebuggerSession = {
    debugger: webContentsDebugger,
    attachedByUs,
    get wasDetached() {
      return wasDetached
    },
    sendCommand: async (method, params, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS) => {
      if (viewId && !isDrainVerified) {
        try {
          await drainMarker()
        } catch {
          throw new CdpSessionUnverifiedError()
        }
        isDrainVerified = true
        unverifiedViews.delete(viewId)
      }
      try {
        return await rawSend(method, params, timeoutMs)
      } catch (error) {
        if (error instanceof Error && error.message === 'cdp_command_timeout') {
          hasTimedOutCommand = true
        }
        throw error
      }
    },
    evaluate: async (expression) => {
      const result = (await session.sendCommand(
        'Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true },
        EVALUATE_TIMEOUT_MS
      )) as { result?: { value?: unknown }; exceptionDetails?: unknown } | undefined
      if (result?.exceptionDetails) throw new Error('cdp_evaluate_failed')
      return result?.result?.value
    },
    dispose: async () => {
      const wasDetachedDuringSession = wasDetached
      webContentsDebugger.removeListener('detach', onDetach)
      // Zaman aşımı olmuşsa kapatmadan önce aynı kanalda drenaj doğrulanır;
      // doğrulanamazsa görünüm zehirli işaretlenir ve sonraki mutasyonlar
      // drenaj tamamlanmadan başlamaz.
      if (hasTimedOutCommand && !wasDetachedDuringSession && webContentsDebugger.isAttached()) {
        try {
          await drainMarker()
        } catch {
          if (viewId) unverifiedViews.add(viewId)
        }
      } else if (hasTimedOutCommand && wasDetachedDuringSession && viewId) {
        unverifiedViews.add(viewId)
      }
      // Ara dönemde detach olduysa bağlı oturum artık bizimki olmayabilir
      // (harici yeniden bağlanma); eski işlem onu kapatmaz.
      if (attachedByUs && !wasDetachedDuringSession) {
        try {
          if (webContentsDebugger.isAttached()) webContentsDebugger.detach()
        } catch (error) {
          Logger.warn('[AiViewCdp] debugger detach failed:', error)
        }
      }
    }
  }
  return session
}
