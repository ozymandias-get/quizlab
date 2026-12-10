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
/** Zaman aşımına uğramış komutun geç tamamlanabileceği ana kadar karantina. */
const quarantineUntilByView = new Map<string, number>()
const TIMEOUT_QUARANTINE_MS = 1_000

async function waitForQuarantine(viewId: string): Promise<void> {
  const until = quarantineUntilByView.get(viewId) ?? 0
  const remainingMs = until - Date.now()
  if (remainingMs > 0) await cdpSleep(remainingMs)
}

/** Aynı görünüme gelen CDP işlemlerini serileştirir; oturum asla çakışmaz. */
export function enqueueCdpForView<T>(viewId: string, run: () => Promise<T>): Promise<T> {
  const previous = operationTails.get(viewId) ?? Promise.resolve()
  const runAfterQuarantine = async (): Promise<T> => {
    await waitForQuarantine(viewId)
    return run()
  }
  const settled = previous.then(runAfterQuarantine, runAfterQuarantine)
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
  dispose: () => void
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

  const session: CdpDebuggerSession = {
    debugger: webContentsDebugger,
    attachedByUs,
    get wasDetached() {
      return wasDetached
    },
    sendCommand: (method, params, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS) => {
      let timer: NodeJS.Timeout | null = null
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          // Zaman aşımı komutu iptal etmez; geç tamamlanma sonraki işlemi
          // etkilemesin diye görünüm kısa süre karantinaya alınır.
          if (viewId) {
            quarantineUntilByView.set(viewId, Date.now() + TIMEOUT_QUARANTINE_MS)
          }
          reject(new Error('cdp_command_timeout'))
        }, timeoutMs)
        timer.unref?.()
      })
      return Promise.race([webContentsDebugger.sendCommand(method, params), timeout]).finally(
        () => {
          if (timer) clearTimeout(timer)
        }
      )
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
    dispose: () => {
      const wasDetachedDuringSession = wasDetached
      webContentsDebugger.removeListener('detach', onDetach)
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
