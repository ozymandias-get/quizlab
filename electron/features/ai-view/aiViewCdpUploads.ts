import { readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { app } from 'electron'

import { Logger } from '../../core/logger.js'
import { documentTokenOf } from './aiViewCdpSession.js'
import { getManagedAiView } from './aiViewState.js'

/**
 * CDP görsel aktarımı için geçici dosya kiraları.
 *
 * Yaşam döngüsü sabit TTL'e değil gerçek tüketime bağlıdır: dosya, site
 * hâlâ okuyabilecekken (bekleyen taslak, yavaş yükleme, belirsiz sonuç)
 * silinmez. Silme koşulları:
 * - view yok oldu (`cleanupCdpUploadsForView`),
 * - belge/view kimliği değişti (sweep),
 * - sert üst sınır aşıldı (24 saat, sweep),
 * - süreç çöküp yeniden başladıysa açılış artık-dosya taraması.
 *
 * `releaseCdpUpload` yalnızca "pipeline artık bu dosyayla ilgilenmiyor"
 * sinyalidir; dosyayı tek başına silmez. DEV ve PROD ayrı dizinler kullanır.
 */

const CDP_UPLOAD_HARD_CAP_MS = 24 * 60 * 60_000
/** `consumed` kirada silme öncesi ek süre: sitenin arka planda okuması sürebilir. */
const CDP_UPLOAD_CONSUMED_GRACE_MS = 60_000
const SWEEP_INTERVAL_MS = 60_000

type CdpUploadDisposition = 'held' | 'released' | 'consumed'

interface UploadLease {
  token: string
  viewId: string
  filePath: string
  directory: string
  createdAt: number
  documentToken: string
  disposition: CdpUploadDisposition
  releasedAt: number | null
}

const uploads = new Map<string, UploadLease>()
let sweepTimer: NodeJS.Timeout | null = null
let hasSweptOrphans = false

function uploadBaseDirectory(): string {
  let flavor = 'dev'
  try {
    flavor = (app as { isPackaged?: boolean } | undefined)?.isPackaged ? 'prod' : 'dev'
  } catch {
    flavor = 'dev'
  }
  return join(tmpdir(), `quizlab-cdp-uploads-${flavor}`)
}

export function cdpUploadDirectory(id: string): string {
  return join(uploadBaseDirectory(), id)
}

async function deleteLease(lease: UploadLease): Promise<void> {
  uploads.delete(lease.token)
  await rm(lease.directory, { recursive: true, force: true }).catch((error) => {
    Logger.warn('[AiViewCdp] temp upload cleanup failed:', error)
  })
}

/**
 * Süresi dolan ya da sahibi kalmayan kiraları siler. `nowMs` test dikişidir;
 * üretim çağrısı periyodik taramadır.
 */
export function sweepCdpUploadLeases(nowMs: number = Date.now()): void {
  for (const lease of uploads.values()) {
    const entry = getManagedAiView(lease.viewId)
    const isOwnerGone = !entry
    const isDocumentReplaced = entry !== null && documentTokenOf(entry) !== lease.documentToken
    const isPastHardCap = nowMs - lease.createdAt > CDP_UPLOAD_HARD_CAP_MS
    // Yalnızca tüketimi kanıtlanmış kira erken silinebilir; bekleyen taslak
    // ve belirsiz sonuçların dosyası belge/view/sert sınır kurallarına tabidir.
    const isConsumedAndSettled =
      lease.disposition === 'consumed' &&
      lease.releasedAt !== null &&
      nowMs - lease.releasedAt > CDP_UPLOAD_CONSUMED_GRACE_MS
    if (isOwnerGone || isDocumentReplaced || isPastHardCap || isConsumedAndSettled) {
      void deleteLease(lease)
    }
  }
}

function ensureSweepTimer(): void {
  if (sweepTimer) return
  sweepTimer = setInterval(() => sweepCdpUploadLeases(), SWEEP_INTERVAL_MS)
  sweepTimer.unref?.()
}

/**
 * Çökme sonrası artık dosyaları temizler: kendi sürecinin kira kaydı olmayan
 * ve sert sınırdan yaşlı dizinler silinir. İlk kira kaydında bir kez koşar;
 * DEV/PROD dizinleri ayrı olduğu için karşı süreç etkilenmez.
 */
export async function sweepStaleCdpUploadDirectories(): Promise<void> {
  const base = uploadBaseDirectory()
  let entries: string[]
  try {
    entries = await readdir(base)
  } catch {
    return
  }
  const activeDirectories = new Set([...uploads.values()].map((lease) => lease.directory))
  for (const entry of entries) {
    const directory = join(base, entry)
    if (activeDirectories.has(directory)) continue
    try {
      const info = await stat(directory)
      if (Date.now() - info.mtimeMs > CDP_UPLOAD_HARD_CAP_MS) {
        await rm(directory, { recursive: true, force: true })
      }
    } catch {
      // Yarışan silme/okuma: bir sonraki açılışta yeniden denenir.
    }
  }
}

function sweepOrphanUploadDirectoriesOnce(): void {
  if (hasSweptOrphans) return
  hasSweptOrphans = true
  void sweepStaleCdpUploadDirectories()
}

export interface RegisteredUpload {
  token: string
}

export function registerUploadLease(params: {
  token: string
  viewId: string
  filePath: string
  directory: string
  documentToken: string
}): UploadLease {
  sweepOrphanUploadDirectoriesOnce()
  const lease: UploadLease = {
    token: params.token,
    viewId: params.viewId,
    filePath: params.filePath,
    directory: params.directory,
    createdAt: Date.now(),
    documentToken: params.documentToken,
    disposition: 'held',
    releasedAt: null
  }
  uploads.set(lease.token, lease)
  ensureSweepTimer()
  return lease
}

/**
 * Pipeline'ın işi bitti sinyali. Varsayılan (`released`) dosyayı silmez: site
 * taslakta bekleyebilir ya da yükleme sürebilir; silme view/belge değişimi,
 * sert sınır ve açılış taramasıyla gerçekleşir. `consumed` yalnızca tüketim
 * kanıtıyla verilir ve ek süre sonunda sweep'in silmesine izin verir.
 */
export function releaseCdpUpload(
  uploadToken: string,
  disposition?: 'consumed' | 'released'
): boolean {
  const lease = uploads.get(uploadToken)
  if (!lease) return false
  lease.disposition = disposition === 'consumed' ? 'consumed' : 'released'
  lease.releasedAt = Date.now()
  return true
}

export function cleanupCdpUploadsForView(viewId: string): void {
  // `deleteLease` eşzamanlı kısmı kaydı sildiği için canlı yineleme güvenlidir.
  for (const lease of uploads.values()) {
    if (lease.viewId === viewId) void deleteLease(lease)
  }
}

export async function cleanupAllCdpUploads(): Promise<void> {
  if (sweepTimer) {
    clearInterval(sweepTimer)
    sweepTimer = null
  }
  hasSweptOrphans = false
  const pending = [...uploads.values()]
  await Promise.allSettled(pending.map((lease) => deleteLease(lease)))
}
