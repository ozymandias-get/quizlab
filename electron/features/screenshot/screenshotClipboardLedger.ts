import { nativeImage } from 'electron'

import { Logger } from '../../core/logger.js'
import {
  type ClipboardExtraFlavour,
  type ClipboardSnapshotData,
  enqueueClipboardWrite,
  readClipboardSnapshotWithStatus,
  writeClipboardSnapshotUnlocked
} from '../../core/systemHandlers/clipboardApi.js'

/**
 * The clipboard ownership ledger for image copies.
 *
 * COPY_IMAGE overwrites the user's clipboard with a temporary image, so the
 * state it had beforehand is snapshotted first and handed back by
 * RESTORE_CLIPBOARD. This module owns that snapshot stack, the borrow-cycle
 * write evidence and every ownership check behind them; the IPC handlers in
 * `screenshotHandlers.ts` decode the image and drive the write retry loop.
 *
 * Reservations, writes and restores run inside the clipboard write queue's
 * FIFO slices (see `clipboardApi.ts`), so the ownership state a check reads
 * is the state the matching write committed.
 */
export interface ClipboardSnapshot {
  text?: string
  html?: string
  image?: { mimeType: string; bytes: Buffer }
  /** Ham biçimler (dosya kopyası vb.); geri yazmada ve sahiplik karşılaştırmasında aynen katılır. */
  extraFlavours?: ClipboardExtraFlavour[]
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
export const CLIPBOARD_SCOPE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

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
let hasWrittenAnImageThisBorrowCycle = false
let lastAppClipboardImage: { mimeType: string; bytes: Buffer } | null = null

function resetBorrowCycle(): void {
  hasWrittenAnImageThisBorrowCycle = false
  lastAppClipboardImage = null
}

/** Whether this borrow cycle has written an image to the clipboard yet. */
export function hasBorrowCycleWrittenImage(): boolean {
  return hasWrittenAnImageThisBorrowCycle
}

/**
 * Records that the clipboard now holds the image this cycle just wrote.
 *
 * Called together with the write, in the same FIFO slice, so a restore that
 * runs after it sees this cycle's ownership state instead of the previous
 * one's.
 */
export function markBorrowCycleWroteImage(bytes: Buffer): void {
  hasWrittenAnImageThisBorrowCycle = true
  lastAppClipboardImage = { mimeType: 'image/png', bytes }
}

export interface SnapshotReservation {
  /** True when this call pushed a new entry (and may discard it on failure). */
  pushed: boolean
  /** The scope's ownership entry, or null when no snapshot could be taken. */
  entry: ClipboardSnapshot | null
}

/**
 * Pano hâlâ uygulamanın en son yazdığı görseli mi taşıyor?
 *
 * Ek metin/HTML ya da ham biçim varlığı "bizim görselimiz + kullanıcının
 * yeni içeriği" demektir; bu durumda pano bizim değildir. Okuma
 * başarısızsa sahiplik kanıtlanamaz.
 */
export async function clipboardStillHoldsAppImage(): Promise<boolean> {
  if (!lastAppClipboardImage) return false
  const current = await readClipboardSnapshotWithStatus()
  if (!current.ok) return false
  if (
    current.data.text !== undefined ||
    current.data.html !== undefined ||
    (current.data.extraFlavours?.length ?? 0) > 0
  )
    return false
  return Boolean(
    current.data.image && hasSameClipboardImage(lastAppClipboardImage, current.data.image)
  )
}

/** Borrow cycle hiç görsel yazamadıysa pano hâlâ ilk snapshot'la aynı mı? */
export async function clipboardStillMatches(snapshot: ClipboardSnapshot): Promise<boolean> {
  const current = await readClipboardSnapshotWithStatus()
  if (!current.ok) return false
  return hasSameClipboardContent(snapshot, current.data)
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
export async function reserveClipboardSnapshot(scope?: string): Promise<SnapshotReservation> {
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
        if (hasWrittenAnImageThisBorrowCycle && !(await clipboardStillHoldsAppImage())) {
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
      const isUnchanged = hasWrittenAnImageThisBorrowCycle
        ? await clipboardStillHoldsAppImage()
        : await clipboardStillMatches(source)
      if (!isUnchanged) {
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
      snapshot = {
        text: source.text,
        html: source.html,
        image: source.image,
        extraFlavours: source.extraFlavours
      }
    } else {
      const read = await readClipboardSnapshotWithStatus()
      // The read is asynchronous, so a concurrent handler may have pushed an
      // entry — and overwritten the clipboard — while it was in flight. The
      // entry holds the one true pre-overwrite state; this read may have
      // landed after that write and captured the temporary image instead.
      const raced = clipboardSnapshots[0]
      if (raced) {
        snapshot = {
          text: raced.text,
          html: raced.html,
          image: raced.image,
          extraFlavours: raced.extraFlavours
        }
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
      extraFlavours: snapshot.extraFlavours,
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
export function discardClipboardSnapshot(entry: ClipboardSnapshot): void {
  const index = clipboardSnapshots.indexOf(entry)
  if (index !== -1) clipboardSnapshots.splice(index, 1)
}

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
function hasSameClipboardContent(a: ClipboardSnapshotData, b: ClipboardSnapshotData): boolean {
  const hasImageA = a.image !== undefined
  const hasImageB = b.image !== undefined
  if (hasImageA !== hasImageB) return false
  if (a.image && b.image) {
    if (!hasSameClipboardImage(a.image, b.image)) return false
  }
  return (
    (a.text ?? '') === (b.text ?? '') &&
    (a.html ?? '') === (b.html ?? '') &&
    hasSameExtraFlavours(a.extraFlavours, b.extraFlavours)
  )
}

/** İki ham biçim listesi aynı türleri aynı baytlarla taşıyor mu? */
function hasSameExtraFlavours(
  a: ClipboardExtraFlavour[] | undefined,
  b: ClipboardExtraFlavour[] | undefined
): boolean {
  const listA = a ?? []
  const listB = b ?? []
  if (listA.length !== listB.length) return false
  return listA.every((flavourA) => {
    const flavourB = listB.find((flavour) => flavour.type === flavourA.type)
    return flavourB !== undefined && flavourA.bytes.equals(flavourB.bytes)
  })
}

function hasClipboardContent(data: ClipboardSnapshotData): boolean {
  return (
    data.text !== undefined ||
    data.html !== undefined ||
    data.image !== undefined ||
    (data.extraFlavours?.length ?? 0) > 0
  )
}

/** İki görsel aynı mı? Önce baytlar, gerekirse çözülmüş pikseller. */
function hasSameClipboardImage(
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
  if (!hasWrittenAnImageThisBorrowCycle || !lastAppClipboardImage) return false

  const current = await readClipboardSnapshotWithStatus()
  // Okunamayan pano "boş pano" değildir; sahiplik doğrulanamıyorsa yazma.
  if (!current.ok) return false
  if (!hasClipboardContent(current.data)) {
    // Pano boş: snapshot da boşsa yazmak no-op; doluysa kullanıcı temizledi.
    return !hasClipboardContent(entry)
  }
  if (hasSameClipboardContent(entry, current.data)) return true
  if (current.data.image) {
    // Pano bizim yazdığımız görseli taşıyorsa geri yazılabilir; ancak yanına
    // yeni metin/HTML ya da ham biçim eklendiyse bu kullanıcının yeni
    // içeriğidir, ezilmez.
    return (
      hasSameClipboardImage(lastAppClipboardImage, current.data.image) &&
      current.data.text === undefined &&
      current.data.html === undefined &&
      (current.data.extraFlavours?.length ?? 0) === 0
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
    const isRestored = await writeClipboardSnapshotUnlocked(snapshot)
    resetBorrowCycle()
    return isRestored
  })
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
export async function restoreClipboard(scope?: string): Promise<boolean> {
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
