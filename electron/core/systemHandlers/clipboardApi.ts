/**
 * The single owner of all contact with Electron's clipboard.
 *
 * Electron 44 dropped the format-specific helpers (`readHTML`, `readImage`,
 * synchronous `writeText`, …) and made `readText`/`writeText` asynchronous.
 * Every main-process read and write goes through the W3C-shaped
 * `clipboard.read()` / `clipboard.write([new ClipboardItem(…)])` surface here,
 * so the migration stays contained in this one module.
 *
 * Two behaviours are load-bearing and must not be "simplified" away:
 *
 * - A read reports whether the snapshot is **complete and restorable**. Total
 *   read failures, unreadable flavours and multiple independent values are
 *   all rejected; callers must not write a temporary image over a clipboard
 *   they cannot restore. Formats outside the parsed set (a copied file's
 *   `text/uri-list`, raw OS formats such as
 *   `electron application/osclipboard;format="FileName"`) are captured
 *   verbatim as bytes and written back on restore — Electron round-trips
 *   them through `ClipboardItem` unchanged, verified byte-for-byte on
 *   Windows — so a file copy sitting on the clipboard no longer makes
 *   every image copy fail.
 * - Writes are serialized through one FIFO queue. Synchronous clipboard writes
 *   got strict ordering from the event loop for free; making them
 *   asynchronous removes it, so the order the app issues writes in is the
 *   order they reach the system clipboard.
 */
import { clipboard, ClipboardItem } from 'electron'

import { Logger } from '../logger.js'
import { SerialTaskQueue } from '../serialTaskQueue.js'

const TEXT_PLAIN = 'text/plain'
const TEXT_HTML = 'text/html'
const IMAGE_PREFIX = 'image/'

/**
 * Pano snapshot'ının güvenle geri yükleyebildiği formatlar. Tüm `image/*`
 * türleri aynı görselin OS eşdeğerleri sayılır (örn. png/tiff); bunları
 * desteklenmeyen veri olarak işaretlemek normal görsel gönderimini bozardı.
 */
function isSupportedClipboardType(type: string): boolean {
  return type === TEXT_PLAIN || type === TEXT_HTML || type.startsWith(IMAGE_PREFIX)
}

/**
 * One flavour outside the parsed restorable set, captured verbatim.
 *
 * `type` is the exact name `clipboard.read()` reported (e.g. `text/uri-list`,
 * or a raw OS format like `electron application/osclipboard;format="FileName"`).
 * It is never parsed; restore writes it back under the same name.
 */
export interface ClipboardExtraFlavour {
  type: string
  bytes: Buffer
}

export interface ClipboardSnapshotData {
  text?: string
  html?: string
  image?: { mimeType: string; bytes: Buffer }
  /**
   * Every flavour outside the parsed set, byte-for-byte. Present only when
   * the clipboard carried such a flavour (a copied file, RTF, …); restoring
   * writes them back alongside the parsed flavours.
   */
  extraFlavours?: ClipboardExtraFlavour[]
}

/**
 * The slice of `Electron.ClipboardItem` this module uses. Only plain Blob
 * flavours are ever requested, so the `electron application/bookmark` overload
 * of `getType` does not apply and every resolved value is a `Blob`.
 */
interface ClipboardItemLike {
  types: readonly string[]
  getType: (type: string) => Promise<Blob>
}

const clipboardWriteQueue = new SerialTaskQueue()

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  return clipboardWriteQueue.run(task)
}

/** Pano yazma sırasına katılır (restore kararı + yazma atomik görünsün). */
export function enqueueClipboardWrite<T>(task: () => Promise<T>): Promise<T> {
  return enqueueWrite(task)
}

/** Best-effort plain text for an HTML fragment, for the `text/plain` flavour. */
function stripHtmlToText(html: string): string {
  return (
    html
      // Block boundaries become newlines *before* the tags go, otherwise the tag
      // strip welds adjacent blocks together (`<p>a</p><p>b</p>` pastes as `ab`).
      .replaceAll(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, '\n')
      .replaceAll(/<[^>]*>/g, '')
      .replaceAll('&nbsp;', ' ')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      // `&amp;` last, so `&amp;lt;` decodes to `&lt;` instead of double-decoding.
      .replaceAll('&amp;', '&')
      // Only the newlines the block boundaries above introduced; whatever the
      // source text had at its edges is kept.
      .replaceAll(/^\n+|\n+$/g, '')
  )
}

function toFlavourBlob(mimeType: string, bytes: Buffer): Blob {
  // `Blob` requires a non-shared buffer; copying through `Uint8Array` narrows
  // `Buffer`'s `ArrayBufferLike` backing to a plain `ArrayBuffer`.
  return new Blob([new Uint8Array(bytes)], { type: mimeType })
}

/** Reads a text flavour; an empty value counts as absent, as before. */
async function readTextFlavour(
  item: ClipboardItemLike,
  type: string
): Promise<{ ok: boolean; value: string | undefined }> {
  try {
    const value = await (await item.getType(type)).text()
    return { ok: true, value: value || undefined }
  } catch {
    return { ok: false, value: undefined }
  }
}

/** Reads any flavour as raw bytes; zero-length bytes count as absent. */
async function readBytesFlavour(
  item: ClipboardItemLike,
  type: string
): Promise<{ ok: boolean; bytes: Buffer | undefined }> {
  try {
    const bytes = Buffer.from(await (await item.getType(type)).arrayBuffer())
    return { ok: true, bytes: bytes.length > 0 ? bytes : undefined }
  } catch {
    return { ok: false, bytes: undefined }
  }
}

/** Reads an image flavour; zero-length bytes count as absent, as before. */
async function readImageFlavour(
  item: ClipboardItemLike,
  type: string
): Promise<{ ok: boolean; value: { mimeType: string; bytes: Buffer } | undefined }> {
  const result = await readBytesFlavour(item, type)
  if (!result.ok) return { ok: false, value: undefined }
  return {
    ok: true,
    value: result.bytes ? { mimeType: type, bytes: result.bytes } : undefined
  }
}

/**
 * Reads the clipboard as plain text, HTML and one image.
 *
 * The platform may spread the formats over several items, so every item is
 * scanned and the first flavour found for each format wins. Each flavour is
 * read in its own `try`/`catch` so one unreadable format cannot abort the
 * others. A total `clipboard.read()` failure is reported separately from a
 * genuinely empty clipboard: callers that verify ownership must not treat
 * "could not read" as "the clipboard is empty".
 */
export interface ClipboardReadResult {
  /**
   * True only when the system clipboard itself could be read and every
   * flavour on it was decoded: the parsed set (text/html/image) by value,
   * everything else verbatim into `data.extraFlavours`. A partial snapshot
   * is not trustworthy: writing it back could lose the missing flavour.
   */
  ok: boolean
  data: ClipboardSnapshotData
  /** Ayrıştırılmayan ama ham baytlarıyla `extraFlavours`'a alınan türler (dosya listesi, özel formatlar…). */
  unsupportedTypes?: string[]
  /** Aynı desteklenen format birden fazla item'da; tek snapshot'a indirgenemez. */
  ambiguousMultipleValues?: boolean
}

export async function readClipboardSnapshotWithStatus(): Promise<ClipboardReadResult> {
  try {
    const items = (await clipboard.read()) as ClipboardItemLike[]
    let text: string | undefined
    let html: string | undefined
    let image: { mimeType: string; bytes: Buffer } | undefined
    let hasTextFailed = false
    let hasHtmlFailed = false
    let hasImageFailed = false
    let hasExtraFailed = false
    const unsupportedTypes = new Set<string>()
    const extraFlavours: ClipboardExtraFlavour[] = []
    const extraTypeSources = new Map<string, number>()
    let textSources = 0
    let htmlSources = 0
    let imageSources = 0

    for (const item of items) {
      for (const type of item.types) {
        if (!isSupportedClipboardType(type)) unsupportedTypes.add(type)
      }
      if (item.types.includes(TEXT_PLAIN)) textSources += 1
      if (item.types.includes(TEXT_HTML)) htmlSources += 1
      if (item.types.some((type) => type.startsWith(IMAGE_PREFIX))) imageSources += 1
      if (text === undefined && item.types.includes(TEXT_PLAIN)) {
        const result = await readTextFlavour(item, TEXT_PLAIN)
        if (result.ok) {
          text = result.value
          hasTextFailed = false
        } else {
          hasTextFailed = true
        }
      }
      if (html === undefined && item.types.includes(TEXT_HTML)) {
        const result = await readTextFlavour(item, TEXT_HTML)
        if (result.ok) {
          html = result.value
          hasHtmlFailed = false
        } else {
          hasHtmlFailed = true
        }
      }
      const imageType = item.types.find((type) => type.startsWith(IMAGE_PREFIX))
      if (image === undefined && imageType !== undefined) {
        const result = await readImageFlavour(item, imageType)
        if (result.ok) {
          image = result.value
          hasImageFailed = false
        } else {
          hasImageFailed = true
        }
      }
      // Formats outside the parsed set are captured verbatim instead of
      // rejecting the snapshot: a file copy's `text/uri-list` (or the raw OS
      // formats Windows adds next to it) round-trips through `ClipboardItem`
      // byte-for-byte, so refusing here would block every image copy while
      // such a clipboard sits idle — the common case for a PDF reader user
      // who copied the PDF file itself moments earlier.
      for (const type of item.types) {
        if (isSupportedClipboardType(type)) continue
        extraTypeSources.set(type, (extraTypeSources.get(type) ?? 0) + 1)
        if (extraFlavours.some((flavour) => flavour.type === type)) continue
        const result = await readBytesFlavour(item, type)
        if (result.ok) {
          if (result.bytes) extraFlavours.push({ type, bytes: result.bytes })
        } else {
          hasExtraFailed = true
        }
      }
    }

    const hasMultipleValues =
      textSources > 1 ||
      htmlSources > 1 ||
      imageSources > 1 ||
      [...extraTypeSources.values()].some((count) => count > 1)
    return {
      ok:
        !hasTextFailed &&
        !hasHtmlFailed &&
        !hasImageFailed &&
        !hasExtraFailed &&
        !hasMultipleValues,
      data: {
        text,
        html,
        image,
        ...(extraFlavours.length > 0 ? { extraFlavours } : {})
      },
      ...(unsupportedTypes.size > 0 ? { unsupportedTypes: [...unsupportedTypes] } : {}),
      ...(hasMultipleValues ? { ambiguousMultipleValues: true } : {})
    }
  } catch {
    return { ok: false, data: {} }
  }
}

/** Backwards-compatible snapshot read; total failure looks like an empty clipboard. */
export async function readClipboardSnapshot(): Promise<ClipboardSnapshotData> {
  return (await readClipboardSnapshotWithStatus()).data
}

/** Writes plain text. Rejects if the write fails. */
export async function writeClipboardText(text: string): Promise<void> {
  await enqueueWrite(() => clipboard.write([new ClipboardItem({ [TEXT_PLAIN]: text })]))
}

/** Writes an image. Rejects if the write fails. */
export async function writeClipboardImage(image: {
  mimeType: string
  bytes: Buffer
}): Promise<void> {
  await enqueueWrite(() => writeClipboardImageUnlocked(image))
}

/**
 * `enqueueClipboardWrite` içinden çağrılır. Kendisi kuyruğa girmez; böylece
 * rezervasyon/sahiplik kontrolü ile görsel yazımı aynı FIFO diliminde kalır.
 */
export async function writeClipboardImageUnlocked(image: {
  mimeType: string
  bytes: Buffer
}): Promise<void> {
  await clipboard.write([
    new ClipboardItem({ [image.mimeType]: toFlavourBlob(image.mimeType, image.bytes) })
  ])
}

/**
 * Restores a snapshot, writing every supported flavour together in one
 * ClipboardItem so an image does not drop the text/HTML side of the clipboard.
 *
 * Resolves `false` when the write fails, so a caller can tell "restored" from
 * "clipboard refused it" without a thrown error. The refusal itself is logged
 * here: the caller only receives `false` across the IPC bridge, so this is the
 * one place that still knows whether the clipboard was locked by another app.
 */
export async function writeClipboardSnapshot(data: ClipboardSnapshotData): Promise<boolean> {
  return enqueueWrite(() => writeClipboardSnapshotUnlocked(data))
}

/**
 * `enqueueClipboardWrite` içinden çağrılır. Kendisi kuyruğa girmez; böylece
 * sahiplik kontrolü ile gerçek yazma aynı FIFO diliminde, araya başka bir
 * uygulama yazması girmeden yapılır (harici OS yazmaları hariç).
 *
 * Desteklenen tüm formatlar **tek** ClipboardItem içinde birlikte yazılır:
 * görsel varken metin/HTML'i atlamak, panonun diğer yarısını kaybederdi.
 */
export async function writeClipboardSnapshotUnlocked(
  data: ClipboardSnapshotData
): Promise<boolean> {
  try {
    const flavours: Record<string, string | Blob> = {}
    // Ham biçimler önce yazılır; okuma yolu ayrık küme garantilediği için
    // çakışma beklenmez, çakışırsa aşağıda ayrıştırılmış değer kazanır.
    for (const flavour of data.extraFlavours ?? []) {
      flavours[flavour.type] = toFlavourBlob(flavour.type, flavour.bytes)
    }
    if (data.image)
      flavours[data.image.mimeType] = toFlavourBlob(data.image.mimeType, data.image.bytes)

    if (data.html) {
      flavours[TEXT_HTML] = data.html
      // HTML ile birlikte düz metin de geri yüklenir; yoksa HTML'den türetilir.
      flavours[TEXT_PLAIN] = data.text ?? stripHtmlToText(data.html)
    } else if (data.text !== undefined) {
      flavours[TEXT_PLAIN] = data.text
    }

    if (Object.keys(flavours).length === 0) {
      clipboard.clear()
      return true
    }
    await clipboard.write([new ClipboardItem(flavours)])
    return true
  } catch (error) {
    Logger.error('[Clipboard] Failed to restore clipboard:', error)
    return false
  }
}
