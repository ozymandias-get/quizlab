import { BrowserWindow, nativeImage } from 'electron'

import { failure, success } from '../../../shared/lib/typedIpc.js'
import { APP_CONFIG } from '../../app/constants.js'
import { requireTrustedIpcSender } from '../../core/ipcSecurity.js'
import { Logger } from '../../core/logger.js'
import {
  enqueueClipboardWrite,
  writeClipboardImageUnlocked
} from '../../core/systemHandlers/clipboardApi.js'
import { registerIpcHandler } from '../../core/typedIpcMain.js'
import {
  CLIPBOARD_SCOPE_PATTERN,
  type ClipboardSnapshot,
  clipboardStillHoldsAppImage,
  clipboardStillMatches,
  discardClipboardSnapshot,
  hasBorrowCycleWrittenImage,
  markBorrowCycleWroteImage,
  reserveClipboardSnapshot,
  restoreClipboard
} from './screenshotClipboardLedger.js'

const MAX_CAPTURE_DIMENSION = 16384
const MAX_CAPTURE_AREA = 50 * 1024 * 1024 // ~50MP — prevents OOM via 16384x16384 (268MP) rect
const MAX_DATA_URL_LENGTH = 50 * 1024 * 1024 // 50 MB — prevents memory exhaustion via oversized base64 payloads

/** Minimum interval between successive screen captures (ms). */
const CAPTURE_THROTTLE_MS = 500
/** Maximum concurrent capture operations. */
const MAX_CONCURRENT_CAPTURES = 1

let lastCaptureTime = 0
let activeCaptures = 0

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
        return failure('internal_error', error instanceof Error ? error.message : String(error))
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
      let hasWriteSucceeded = false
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
              const isStillOwned = hasBorrowCycleWrittenImage()
                ? await clipboardStillHoldsAppImage()
                : await clipboardStillMatches(reservation.entry)
              if (!isStillOwned) {
                Logger.warn('[Clipboard] Copy retry stopped: clipboard ownership changed')
                return { ok: false, reservation, ownershipLost: true }
              }
            }
            try {
              await writeClipboardImageUnlocked({ mimeType: 'image/png', bytes: png })
              // State, yazımla aynı FIFO diliminde güncellenir; araya giren bir
              // restore eski borrow state'ini göremez.
              markBorrowCycleWroteImage(png)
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
        hasWriteSucceeded = writeResult.ok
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
        if (pushedEntry && !hasWriteSucceeded && !scope) {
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
