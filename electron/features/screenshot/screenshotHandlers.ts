import { BrowserWindow, nativeImage } from 'electron'

import { failure, success } from '../../../shared/lib/typedIpc.js'
import { APP_CONFIG } from '../../app/constants.js'
import { requireTrustedIpcSender } from '../../core/ipcSecurity.js'
import { Logger } from '../../core/logger.js'
import {
  type ClipboardSnapshotData,
  enqueueClipboardWrite,
  readClipboardSnapshotWithStatus,
  writeClipboardImageUnlocked,
  writeClipboardSnapshotUnlocked
} from '../../core/systemHandlers/clipboardApi.js'
import { registerIpcHandler } from '../../core/typedIpcMain.js'

const MAX_CAPTURE_DIMENSION = 16384
const MAX_CAPTURE_AREA = 50 * 1024 * 1024 // ~50MP — prevents OOM via 16384x16384 (268MP) rect
const MAX_DATA_URL_LENGTH = 50 * 1024 * 1024 // 50 MB — prevents memory exhaustion via oversized base64 payloads

/** Minimum interval between successive screen captures (ms). */
const CAPTURE_THROTTLE_MS = 500
/** Maximum concurrent capture operations. */
const MAX_CONCURRENT_CAPTURES = 1

let lastCaptureTime = 0
let activeCaptures = 0

interface ClipboardSnapshot {
  text?: string
  html?: string
  image?: { mimeType: string; bytes: Buffer }
  /**
   * Ownership key of a send transaction. Every COPY_IMAGE of one send passes
   * the same scope: the first copy pushes the entry, later copies reuse it, and
   * exactly one RESTORE_CLIPBOARD(scope) releases it — even when a later copy
   * in the same send fails.
   */
  scope?: string
}

/**
 * Kapsam anahtarı deseni. Renderer tarafından üretilir; geçersiz anahtar
 * reddedilir ki bozuk bir sahiplik anahtarı yanlış girdiyi eşleştirmesin.
 */
const CLIPBOARD_SCOPE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Stack of clipboard snapshots taken right before COPY_IMAGE overwrites the
 * clipboard.
 *
 * Compatibility note: an unscoped restore pops the top entry and only writes
 * when it unwinds the whole stack (legacy nested-send behaviour). Scoped
 * restores remove exactly their own entry; the write is deferred until the
 * last entry unwinds so an active concurrent send keeps reading its own
 * clipboard image instead of the user's original content.
 */
const MAX_CLIPBOARD_SNAPSHOTS = 8
let clipboardSnapshots: ClipboardSnapshot[] = []

/**
 * Borrow cycle boyunca uygulamanın panoya bıraktığı son görsel.
 *
 * Sahiplik tek bir snapshot girdisine bağlanamaz: A kapsamı görsel yazıp önce
 * çözülebilir, B kapsamı hiç yazamadan son kalan olabilir. Son kalan girdinin
 * "ben yazmadım" demesi, A'nın bıraktığı görselin geri yüklenmemesi anlamına
 * gelmemelidir. Bu yüzden yazma kanıtı tüm borrow cycle için tutulur.
 */
let borrowCycleWroteImage = false
let lastAppClipboardImage: { mimeType: string; bytes: Buffer } | null = null

function resetBorrowCycle(): void {
  borrowCycleWroteImage = false
  lastAppClipboardImage = null
}

interface SnapshotReservation {
  /** True when this call pushed a new entry (and may discard it on failure). */
  pushed: boolean
  /** The scope's ownership entry, or null when no snapshot could be taken. */
  entry: ClipboardSnapshot | null
}

/**
 * Reserves the clipboard state for a COPY_IMAGE call.
 *
 * - Scoped calls reserve only once per scope: a multi-image send stays at one
 *   snapshot, so a single restore can hand the user's real clipboard back.
 * - While any entry exists the clipboard may hold an app-written temporary
 *   image; reading it would snapshot garbage. New entries reference the
 *   oldest entry's content instead — the one true pre-overwrite state.
 * - When the stack is full the caller must refuse the copy: overwriting the
 *   clipboard without a way back loses the user's content.
 */
/**
 * Pano hâlâ uygulamanın en son yazdığı görseli mi taşıyor?
 *
 * Ek metin/HTML varlığı "bizim görselimiz + kullanıcının yeni içeriği" demektir;
 * bu durumda pano bizim değildir. Okuma başarısızsa sahiplik kanıtlanamaz.
 */
async function clipboardStillHoldsAppImage(): Promise<boolean> {
  if (!lastAppClipboardImage) return false
  const current = await readClipboardSnapshotWithStatus()
  if (!current.ok) return false
  if (current.data.text !== undefined || current.data.html !== undefined) return false
  return Boolean(
    current.data.image && sameClipboardImage(lastAppClipboardImage, current.data.image)
  )
}

/** Borrow cycle hiç görsel yazamadıysa pano hâlâ ilk snapshot'la aynı mı? */
async function clipboardStillMatches(snapshot: ClipboardSnapshot): Promise<boolean> {
  const current = await readClipboardSnapshotWithStatus()
  if (!current.ok) return false
  return sameClipboardContent(snapshot, current.data)
}

async function reserveClipboardSnapshot(scope?: string): Promise<SnapshotReservation> {
  try {
    if (scope) {
      // Checked before the await below on purpose: copies of one send arrive
      // sequentially from `imageSendPipeline.ts` (`await` per image in the paste
      // loop) and all carry the same scope, so a second copy of the same scope
      // cannot be racing this lookup. Concurrent copies would need a real lock.
      const existing = clipboardSnapshots.find((snapshot) => snapshot.scope === scope)
      if (existing) {
        // Aynı gönderimin sonraki görseli: pano hâlâ uygulamanın bıraktığı
        // görseli mi taşıyor? Kullanıcı araya yeni metin/görsel kopyaladıysa
        // sonraki görseli yazmak o içeriği ezerdi.
        if (borrowCycleWroteImage && !(await clipboardStillHoldsAppImage())) {
          Logger.warn('[Clipboard] Copy refused: clipboard changed during send')
          return { pushed: false, entry: null }
        }
        return { pushed: false, entry: existing }
      }
    }

    const source = clipboardSnapshots[0]
    if (source) {
      // Yeni bir scope aktif borrow cycle'a katılıyor. Görsel yazıldıysa pano
      // hâlâ o görsel olmalı; hiç yazılamadıysa (başarısız copy) pano hâlâ
      // ilk snapshot ile aynı olmalı. Aksi halde kullanıcı araya içerik
      // kopyalamıştır ve eski snapshot üzerinden ilerlemek onu ezerdi.
      const unchanged = borrowCycleWroteImage
        ? await clipboardStillHoldsAppImage()
        : await clipboardStillMatches(source)
      if (!unchanged) {
        Logger.warn('[Clipboard] Snapshot refused: clipboard changed during active borrow cycle')
        return { pushed: false, entry: null }
      }
    }

    if (clipboardSnapshots.length >= MAX_CLIPBOARD_SNAPSHOTS) {
      Logger.warn('[Clipboard] Snapshot refused: stack is full')
      return { pushed: false, entry: null }
    }

    let snapshot: ClipboardSnapshotData
    if (source) {
      snapshot = { text: source.text, html: source.html, image: source.image }
    } else {
      const read = await readClipboardSnapshotWithStatus()
      // The read is asynchronous, so a concurrent handler may have pushed an
      // entry — and overwritten the clipboard — while it was in flight. The
      // entry holds the one true pre-overwrite state; this read may have
      // landed after that write and captured the temporary image instead.
      const raced = clipboardSnapshots[0]
      if (raced) {
        snapshot = { text: raced.text, html: raced.html, image: raced.image }
      } else if (!read.ok) {
        // Okunamayan/eksik pano "boş pano" değildir. Yedek alınamadan yazmak,
        // kullanıcının içeriğini geri dönüşsüz siler.
        Logger.warn('[Clipboard] Snapshot refused: clipboard could not be read reliably')
        return { pushed: false, entry: null }
      } else {
        snapshot = read.data
      }
    }

    const entry: ClipboardSnapshot = {
      text: snapshot.text,
      html: snapshot.html,
      image: snapshot.image,
      scope
    }
    clipboardSnapshots.push(entry)
    return { pushed: true, entry }
  } catch (error) {
    Logger.warn('[Clipboard] Failed to snapshot clipboard:', error)
    return { pushed: false, entry: null }
  }
}

/**
 * Undoes a snapshot that was pushed for a write which then failed. Removes the
 * exact entry this call pushed — not `pop()` — so a concurrent handler that
 * pushed its own entry mid-retry cannot lose its snapshot.
 */
function discardClipboardSnapshot(entry: ClipboardSnapshot): void {
  const index = clipboardSnapshots.indexOf(entry)
  if (index !== -1) clipboardSnapshots.splice(index, 1)
}

/**
 * Releases a snapshot reservation.
 *
 * - Scoped: removes the scope's own entry. The user's content is written back
 *   only when no other reservation remains — that is the true end of the
 *   clipboard borrow, and it keeps concurrent sends from clobbering each
 *   other's clipboard image mid-flight.
 * - Unscoped: legacy nested-send behaviour (pop top, write only when the
 *   stack becomes empty).
 *
 * Returns false when there was nothing to release, so callers can report the
 * failure instead of pretending the clipboard was restored.
 */
/**
 * Releases every outstanding snapshot.
 *
 * The renderer usually calls `RESTORE_CLIPBOARD` from a `finally`, but a crash
 * or reload never reaches it. Eight such orphans fill the ledger and make every
 * later image copy fail with "no snapshot available". The main window closing
 * is the last point at which the owner is definitely gone.
 */
export async function resetClipboardSnapshots(): Promise<void> {
  // `restoreClipboard` başarısız/skip olsa bile ilgili girdiyi önceden çıkarır;
  // bu yüzden döngü yığın boşalana kadar devam edebilir.
  while (clipboardSnapshots.length > 0) {
    await restoreClipboard()
  }
  resetBorrowCycle()
}

/**
 * Snapshot'ın sahip olduğu içerikle şu anki panonun **aynı** olup olmadığı.
 * Aynıysa geri yazmak no-op'tur; farklıysa kullanıcı (veya başka bir uygulama)
 * panoyu değiştirmiştir.
 */
function sameClipboardContent(a: ClipboardSnapshotData, b: ClipboardSnapshotData): boolean {
  const aHasImage = a.image !== undefined
  const bHasImage = b.image !== undefined
  if (aHasImage !== bHasImage) return false
  if (a.image && b.image) {
    if (!sameClipboardImage(a.image, b.image)) return false
  }
  return (a.text ?? '') === (b.text ?? '') && (a.html ?? '') === (b.html ?? '')
}

function hasClipboardContent(data: ClipboardSnapshotData): boolean {
  return data.text !== undefined || data.html !== undefined || data.image !== undefined
}

/** İki görsel aynı mı? Önce baytlar, gerekirse çözülmüş pikseller. */
function sameClipboardImage(
  a: { mimeType: string; bytes: Buffer },
  b: { mimeType: string; bytes: Buffer }
): boolean {
  if (a.mimeType === b.mimeType && a.bytes.equals(b.bytes)) return true
  try {
    // OS pano görseli yeniden kodlayabilir; piksel karşılaştırması bu durumda
    // bayt karşılaştırmasından daha güvenilirdir.
    const imageA = nativeImage.createFromBuffer(a.bytes)
    const imageB = nativeImage.createFromBuffer(b.bytes)
    if (imageA.isEmpty() || imageB.isEmpty()) return false
    const sizeA = imageA.getSize()
    const sizeB = imageB.getSize()
    if (sizeA.width !== sizeB.width || sizeA.height !== sizeB.height) return false
    return Buffer.compare(imageA.toBitmap(), imageB.toBitmap()) === 0
  } catch {
    return false
  }
}

/**
 * Geri yazmadan önce: pano hâlâ bizim bıraktığımız görseli mi taşıyor?
 *
 * Electron 45'in clipboard API'sinde sequence/change-count yoktur; bu yüzden
 * görselin birebir bizim yazdığımız görsel olduğu **kanıtlanamaz** (işletim
 * sistemi yeniden kodlayabilir). Yalnızca güvenilir negatif kanıt kullanılır:
 * pano okunabildiyse ve artık **görsel içermiyorsa**, bizim görselimiz bir
 * kullanıcı kopyasıyla değiştirilmiştir. İçerik snapshot'la aynıysa geri yazma
 * zaten no-op'tur. Görsel hâlâ varsa veya pano okunamıyorsa mevcut davranış
 * korunur; bu, raporlanan kalan yarıştır.
 *
 * @returns true: snapshot geri yazılabilir; false: kullanıcı içeriği korunmalı.
 */
async function shouldRestoreSnapshot(entry: ClipboardSnapshot): Promise<boolean> {
  if (!borrowCycleWroteImage || !lastAppClipboardImage) return false

  const current = await readClipboardSnapshotWithStatus()
  // Okunamayan pano "boş pano" değildir; sahiplik doğrulanamıyorsa yazma.
  if (!current.ok) return false
  if (!hasClipboardContent(current.data)) {
    // Pano boş: snapshot da boşsa yazmak no-op; doluysa kullanıcı temizledi.
    return !hasClipboardContent(entry)
  }
  if (sameClipboardContent(entry, current.data)) return true
  if (current.data.image) {
    // Pano bizim yazdığımız görseli taşıyorsa geri yazılabilir; ancak yanına
    // yeni metin/HTML eklendiyse bu kullanıcının yeni içeriğidir, ezilmez.
    return (
      sameClipboardImage(lastAppClipboardImage, current.data.image) &&
      current.data.text === undefined &&
      current.data.html === undefined
    )
  }
  // Pano artık görsel değil ve snapshot'la da aynı değil: kullanıcı içeriği.
  return false
}

/**
 * Restores one snapshot through the clipboard write queue.
 *
 * Ownership is verified and the write happens in the same FIFO slice, so
 * another app copy cannot consume the snapshot in between. A snapshot whose
 * content no longer matches the clipboard is dropped: the user's current
 * content is preserved and the caller is told the restore failed.
 */
function restoreSnapshot(snapshot: ClipboardSnapshot): Promise<boolean> {
  return enqueueClipboardWrite(async () => {
    if (!(await shouldRestoreSnapshot(snapshot))) {
      Logger.info(
        '[Clipboard] Restore skipped: clipboard content cannot be verified as ours; user content preserved'
      )
      resetBorrowCycle()
      return false
    }
    const restored = await writeClipboardSnapshotUnlocked(snapshot)
    resetBorrowCycle()
    return restored
  })
}

async function restoreClipboard(scope?: string): Promise<boolean> {
  try {
    if (scope) {
      const index = clipboardSnapshots.findIndex((snapshot) => snapshot.scope === scope)
      if (index === -1) return false
      const [snapshot] = clipboardSnapshots.splice(index, 1)
      if (clipboardSnapshots.length > 0) return true
      // The ownership check and the real write share one FIFO slice, so another
      // app copy cannot slip in and consume the snapshot.
      return restoreSnapshot(snapshot)
    }

    const snapshot = clipboardSnapshots.pop()
    if (!snapshot) return false

    // Inner cycle of a nested send: leave the current content in place; the
    // outermost restore writes the user's original content back.
    if (clipboardSnapshots.length > 0) return true

    return restoreSnapshot(snapshot)
  } catch (error) {
    // A clipboard refusal is logged and reported as `false` by the adapter
    // itself, so this only catches an unexpected throw — but dropping it would
    // turn a broken restore into a generic IPC failure the renderer does not
    // recognise as a restore failure.
    Logger.error('[Clipboard] Failed to restore clipboard:', error)
    return false
  }
}

export function registerScreenshotHandlers() {
  const { IPC_CHANNELS } = APP_CONFIG

  registerIpcHandler(
    IPC_CHANNELS.CAPTURE_SCREEN,
    async (event, rect?) => {
      try {
        const now = Date.now()
        if (
          now - lastCaptureTime < CAPTURE_THROTTLE_MS ||
          activeCaptures >= MAX_CONCURRENT_CAPTURES
        ) {
          Logger.warn('[Screenshot] Capture rejected: rate-limited')
          return failure('internal_error', 'Capture rejected: rate-limited')
        }

        const win = BrowserWindow.fromWebContents(event.sender)
        if (!win || win.isDestroyed()) return failure('internal_error', 'Window not available')

        if (rect) {
          if (
            typeof rect.x !== 'number' ||
            typeof rect.y !== 'number' ||
            typeof rect.width !== 'number' ||
            typeof rect.height !== 'number' ||
            !Number.isFinite(rect.x) ||
            !Number.isFinite(rect.y) ||
            !Number.isFinite(rect.width) ||
            !Number.isFinite(rect.height) ||
            rect.width <= 0 ||
            rect.height <= 0 ||
            rect.width > MAX_CAPTURE_DIMENSION ||
            rect.height > MAX_CAPTURE_DIMENSION ||
            rect.width * rect.height > MAX_CAPTURE_AREA
          ) {
            Logger.warn('[Screenshot] Capture rejected: invalid or out-of-bounds rect', {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height
            })
            return failure('internal_error', 'Invalid or out-of-bounds rect')
          }
        }

        lastCaptureTime = now
        activeCaptures++
        try {
          const image = await win.webContents.capturePage(rect)
          // `toPNG()` still compresses synchronously (NativeImage has no async
          // encoder), but it avoids the additional base64 pass `toDataURL()`
          // runs in the main process, and keeps that 33% inflation off IPC.
          return success(image.toPNG())
        } finally {
          activeCaptures--
        }
      } catch (error) {
        Logger.error('[Screenshot] Capture failed:', error)
        return failure('internal_error', (error as Error).message)
      }
    },
    requireTrustedIpcSender,
    failure('unauthorized', 'Not authorized')
  )

  registerIpcHandler(
    IPC_CHANNELS.COPY_IMAGE,
    async (_event, dataUrl: string, scope?: string) => {
      // Declared outside the try so the finally below can unwind a snapshot that
      // was taken for a write which never landed.
      let pushedEntry: ClipboardSnapshot | null = null
      let writeSucceeded = false
      const hasValidScope =
        scope === undefined || (typeof scope === 'string' && CLIPBOARD_SCOPE_PATTERN.test(scope))

      try {
        if (!dataUrl?.startsWith('data:image/')) return success(false)
        if (!hasValidScope) {
          Logger.warn('[Clipboard] Copy rejected: invalid scope')
          return success(false)
        }
        if (dataUrl.length > MAX_DATA_URL_LENGTH) {
          Logger.warn('[Clipboard] Copy rejected: data URL exceeds size limit')
          return success(false)
        }

        if (dataUrl.length > 1024 * 1024) {
          Logger.info(
            `[Clipboard] Decoding large image: ${(dataUrl.length / 1024 / 1024).toFixed(1)} MB Base64`
          )
          await new Promise<void>((resolve) => setImmediate(resolve))
        }

        let image = nativeImage.createFromDataURL(dataUrl)

        // Chromium's GURL constructor has a ~2MB limit (kMaxURLChars = 2*1024*1024).
        // High-res screenshots and full-page renders larger than 2MB cause createFromDataURL
        // to return an empty image. Fallback: decode base64 to Buffer and use createFromBuffer.
        if (image.isEmpty() && typeof nativeImage.createFromBuffer === 'function') {
          try {
            const commaIndex = dataUrl.indexOf(',')
            if (commaIndex !== -1) {
              const base64Str = dataUrl.slice(commaIndex + 1)
              const buffer = Buffer.from(base64Str, 'base64')
              if (buffer.length > 0) {
                const bufferImage = nativeImage.createFromBuffer(buffer)
                if (bufferImage && !bufferImage.isEmpty()) {
                  image = bufferImage
                }
              }
            }
          } catch (err) {
            Logger.warn('[Clipboard] Buffer fallback decoding failed:', err)
          }
        }

        if (image.isEmpty()) return success(false)

        if (typeof image.getSize === 'function') {
          const imgSize = image.getSize()
          Logger.info(`[Clipboard] Image ready for clipboard: ${imgSize.width}x${imgSize.height}`)
        }

        // PNG dönüşümü pano sahipliğine bağlı değil; FIFO dışında hazırlanır.
        const png = image.toPNG()

        const writeResult = await enqueueClipboardWrite(async () => {
          const reservation = await reserveClipboardSnapshot(scope)
          if (!reservation.entry) return { ok: false, reservation }

          // Windows clipboard locks can be transiently held by other apps
          // (Clipboard history, Office, etc.). Retry with short backoff, but
          // only while the clipboard still belongs to this borrow cycle.
          let lastError: unknown = null
          for (let attempt = 0; attempt < 3; attempt++) {
            if (attempt > 0) {
              const stillOwned = borrowCycleWroteImage
                ? await clipboardStillHoldsAppImage()
                : await clipboardStillMatches(reservation.entry)
              if (!stillOwned) {
                Logger.warn('[Clipboard] Copy retry stopped: clipboard ownership changed')
                return { ok: false, reservation, ownershipLost: true }
              }
            }
            try {
              await writeClipboardImageUnlocked({ mimeType: 'image/png', bytes: png })
              // State, yazımla aynı FIFO diliminde güncellenir; araya giren bir
              // restore eski borrow state'ini göremez.
              borrowCycleWroteImage = true
              lastAppClipboardImage = { mimeType: 'image/png', bytes: png }
              return { ok: true, reservation }
            } catch (err) {
              lastError = err
              if (attempt < 2) {
                await new Promise<void>((resolve) => setTimeout(resolve, 50 * (attempt + 1)))
              }
            }
          }
          return { ok: false, reservation, lastError }
        })

        pushedEntry = writeResult.reservation.pushed ? writeResult.reservation.entry : null
        writeSucceeded = writeResult.ok
        if (!writeResult.ok) {
          if ('lastError' in writeResult && writeResult.lastError) {
            Logger.error('[Clipboard] Copy failed after retries:', writeResult.lastError)
          } else if (!writeResult.reservation.entry) {
            Logger.warn('[Clipboard] Copy rejected: no snapshot available')
          }
          return success(false)
        }

        return success(true)
      } catch (error) {
        Logger.error('[Clipboard] Copy failed:', error)
        return success(false)
      } finally {
        // Kapsamsız (legacy) akışta başarısız yazımdan sonra bu çağrının
        // açtığı snapshot bırakılır; aksi halde hiç geri yüklenmeyecek bir
        // girdi stack'i doldurur. Kapsamlı akışta girdi sahipliği korunur:
        // pipeline'ın `finally`'si restore(scope) ile onu zaten çözer ve
        // panoya hiç dokunulmamış olsa bile sahiplik defteri temiz kapanır.
        if (pushedEntry && !writeSucceeded && !scope) {
          discardClipboardSnapshot(pushedEntry)
        }
      }
    },
    requireTrustedIpcSender,
    success(false)
  )

  registerIpcHandler(
    IPC_CHANNELS.RESTORE_CLIPBOARD,
    async (_event, scope?: string) => {
      if (
        scope !== undefined &&
        (typeof scope !== 'string' || !CLIPBOARD_SCOPE_PATTERN.test(scope))
      ) {
        Logger.warn('[Clipboard] Restore rejected: invalid scope')
        return success(false)
      }
      return success(await restoreClipboard(scope))
    },
    requireTrustedIpcSender,
    success(false)
  )
}
