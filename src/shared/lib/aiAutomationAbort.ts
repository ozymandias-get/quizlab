import type { AiContentController } from '@shared-core/types/aiContent'

/**
 * Pending automation run'larını iptal eden sayfa içi komut.
 *
 * `__quizlabSubmitAttempted` submit tetiklendikten sonra `true` olur. Bu
 * noktadan sonra abort etmek gönderimi geri alamaz; yalnızca teslimat
 * gözlemini yarıda kesip başarılı bir gönderimi "belirsiz" gibi gösterir.
 * Bu yüzden submit sonrası observation tamamlanmasına izin verilir.
 */
export const ABORT_PENDING_AUTOMATION_SCRIPT =
  'try{if(!window.__quizlabSubmitAttempted){window.__quizlabAbortController&&window.__quizlabAbortController.abort()}}catch(e){}'

/**
 * Bir content için henüz sonuçlanmamış abort komutu.
 *
 * Abort fire-and-forget bırakılırsa IPC/renderer gecikmesiyle A isteğinin
 * abort'u A bittikten **sonra** çalışabilir ve aynı sayfadaki B isteğinin
 * controller'ını iptal edebilir. Yeni görev başlamadan bu promise beklenir.
 *
 * Modül shared katmanda yaşar: AI send pipeline'ı (features) ve navigasyon
 * lifecycle'ı (shared hook) aynı sahipliği kullanır; shared katmanı feature
 * katmanına bağımlı olmaz.
 */
const contentAbortInFlight = new WeakMap<AiContentController, Promise<void>>()
/**
 * Aynı WebContentsView'a bakan yeni controller instance'ları da (focus-mode
 * handoff, host remount) eski abort'u beklemeli. `viewId` varsa anahtar odur;
 * yoksa controller nesnesi kullanılır.
 */
const viewAbortInFlight = new Map<string, Promise<void>>()

function getPendingAbort(content: AiContentController): Promise<void> | undefined {
  return content.viewId ? viewAbortInFlight.get(content.viewId) : contentAbortInFlight.get(content)
}

function setPendingAbort(content: AiContentController, run: Promise<void>): void {
  if (content.viewId) viewAbortInFlight.set(content.viewId, run)
  else contentAbortInFlight.set(content, run)
}

function clearPendingAbort(content: AiContentController, run: Promise<void>): void {
  if (content.viewId) {
    if (viewAbortInFlight.get(content.viewId) === run) viewAbortInFlight.delete(content.viewId)
  } else if (contentAbortInFlight.get(content) === run) {
    contentAbortInFlight.delete(content)
  }
}

/** Çalışan automation'ı iptal eder. Yok edilmiş content'e dokunmaz. */
export function requestAutomationAbort(content: AiContentController): Promise<void> {
  const executeAbort = async () => {
    if (content.isDestroyed?.() === true) return
    try {
      await content.executeJavaScript(ABORT_PENDING_AUTOMATION_SCRIPT)
    } catch {
      // Navigasyon dokümanı değiştirmiş olabilir; iptal zaten anlamsız.
    }
  }
  const previous = getPendingAbort(content)
  // İlk abort komutu senkron başlatılır: kullanıcı iptali ile script arasında
  // gereksiz bir mikro-görev gecikmesi oluşmasın. Bekleyen bir abort varsa
  // sırayı korumak için ona zincirlenir.
  const run = previous ? previous.catch(() => undefined).then(executeAbort) : executeAbort()
  setPendingAbort(content, run)
  void run.finally(() => {
    clearPendingAbort(content, run)
  })
  return run
}

/** Yeni bir script başlamadan önce bekleyen abort'ları kapatır. */
export async function waitForPendingAutomationAbort(content: AiContentController): Promise<void> {
  while (true) {
    const pending = getPendingAbort(content)
    if (!pending) return
    await pending.catch(() => undefined)
    if (getPendingAbort(content) === pending) return
  }
}
