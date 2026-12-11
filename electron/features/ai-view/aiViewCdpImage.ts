import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'

import type {
  AiViewCdpImageRequest,
  AiViewCdpTransferResult
} from '../../../shared/types/aiView.js'
import { Logger } from '../../core/logger.js'
import {
  cleanupProbeExpression,
  type FileInputProbe,
  probeFileInputExpression,
  probeStateExpression
} from './aiViewCdpImageScripts.js'
import {
  acquireCdpDebugger,
  captureDocumentGuard,
  type CdpDebuggerSession,
  cdpSleep,
  enqueueCdpForView,
  isDocumentGuardCurrent,
  isSessionUnverified
} from './aiViewCdpSession.js'
import {
  cdpUploadDirectory,
  type RegisteredUpload,
  registerUploadLease
} from './aiViewCdpUploads.js'

/**
 * CDP görsel aktarımı (`DOM.setFileInputFiles`).
 *
 * Hedef kimliği: dosya girişi yalnızca doğrulanmış composer'ın sınır
 * kapsamında aranır (`composerToken` etiketi; sınır, composer'ın en yakın
 * composer kapsayıcısının ve formunun dıştaki ucudur). Geniş üst
 * kapsayıcılara taşılmaz; aday, aktarılacak dosyanın MIME/uzantısıyla
 * `accept` uyumu sağlayanlar arasından yapısal ilişki puanıyla seçilir.
 * Eşitlikte işlem `not_started` döner — rastgele seçim yapılmaz ve eski
 * pano yolu güvenle denenebilir.
 *
 * Kabul kanıtı: `change` olayı tek başına yeterli değildir. Bu girişin
 * dosyayı (benzersiz aktarım adı) ya da okunabilir eşleşmeyen dosya
 * olmaksızın değişimi görmesi, başlangıç ek parmak izlerinde olmayan yeni
 * bir ek (dosya-adı bağlantılı ya da yeni blob önizleme) ve ek sayısının
 * artışı birlikte istenir. Önceki eklerin korunması katmanlı kimlikle
 * doğrulanır: kararlı kanıt (data: kaynağı/etiket/metin) ve yalnızca
 * etiketsiz eklerde kullanılan zayıf yapısal kanıt (tür + bilinen
 * boyut). Düğüm kimliğinin re-render ile değişmesi, blob URL'sinin
 * yenilenmesi, boyutun yüklemeyle dolması veya sunucunun dosya adını
 * yeniden yazması (PNG -> WebP, kopya soneki) kayıp sayılmaz; kimlik
 * gerçekten kaybolduysa toplam sayı aynı kalsa da sonuç `uncertain`dır.
 * Yükleme yer tutucusundaki kaldırma düğmesi ek kanıtı sayılmaz.
 * Kanıt yoksa submit ve fallback yapılmaz.
 */

const MAX_IMAGE_BYTES = 32 * 1024 * 1024

const IMAGE_DATA_URL_PATTERN =
  /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon));base64,([A-Za-z0-9+/=\s]+)$/

const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico'
}

interface DecodedImage {
  mimeType: string
  bytes: Buffer
}

function matchesImageSignature(mimeType: string, bytes: Buffer): boolean {
  if (bytes.length < 12) return false
  switch (mimeType) {
    case 'image/png':
      return bytes
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/gif':
      return bytes.subarray(0, 6).toString('ascii').startsWith('GIF8')
    case 'image/webp':
      return (
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP'
      )
    case 'image/bmp':
      return bytes.subarray(0, 2).toString('ascii') === 'BM'
    case 'image/avif':
      return bytes.subarray(4, 8).toString('ascii') === 'ftyp'
    case 'image/x-icon':
    case 'image/vnd.microsoft.icon':
      return bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1
    default:
      return false
  }
}

/** Veri URL'sini mime, boyut ve sihirli baytlarla doğrular. Hata = hiçbir şey uygulanmadı. */
export function decodeImageDataUrl(imageDataUrl: string): DecodedImage | null {
  const match = IMAGE_DATA_URL_PATTERN.exec(imageDataUrl)
  if (!match) return null
  const mimeType = match[1].toLowerCase()
  const base64 = match[2].replaceAll(/\s+/g, '')
  if (base64.length % 4 === 1) return null
  let bytes: Buffer
  try {
    bytes = Buffer.from(base64, 'base64')
  } catch {
    return null
  }
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null
  if (!matchesImageSignature(mimeType, bytes)) return null
  return { mimeType, bytes }
}

const IMAGE_VERIFY_POLLS = 90
const IMAGE_VERIFY_INTERVAL_MS = 100

async function applyImageViaCdpUnlocked(
  request: AiViewCdpImageRequest
): Promise<AiViewCdpTransferResult> {
  const decoded = decodeImageDataUrl(request.imageDataUrl)
  if (!decoded) return { status: 'unsupported', reason: 'invalid_image' }

  const captured = captureDocumentGuard(request.viewId, request.expectedUrl)
  if (!captured.ok) return { status: 'not_started', reason: captured.reason }
  const { guard } = captured
  const composerToken = request.composerToken

  let session: CdpDebuggerSession
  try {
    session = acquireCdpDebugger(guard.entry.webContents, request.viewId)
  } catch (error) {
    Logger.warn('[AiViewCdp] debugger attach failed:', error)
    return { status: 'unsupported', reason: 'debugger_attach_failed' }
  }

  const probeToken = randomUUID().replaceAll('-', '')
  const uploadToken = randomUUID()
  let directory: string | null = null
  let lease: RegisteredUpload | null = null

  try {
    // Önceki bir işlemden kalan çözümlenmemiş timeout: hiçbir mutasyon yok.
    if (isSessionUnverified(request.viewId)) {
      return { status: 'uncertain', reason: 'session_unverified' }
    }
    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    try {
      await session.sendCommand('DOM.enable', {})
    } catch (error) {
      // İlk komut timeout'u da karantina sayılır (instanceof'a güvenilmez).
      if (isSessionUnverified(request.viewId, error)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'dom_enable_failed' }
    }

    // Benzersiz aktarım kimliği dosya adına da işlenir: aynı adlı eski bir
    // ek, yeni aktarımın dosya adı kanıtı olamaz.
    const fileName = `quizlab-${uploadToken.replaceAll('-', '').slice(0, 12)}.${MIME_TO_EXTENSION[decoded.mimeType] ?? 'bin'}`
    const fileExtension = (fileName.split('.').at(-1) || '').toLowerCase()
    directory = cdpUploadDirectory(randomUUID())
    const filePath = `${directory}/${fileName}`
    try {
      await mkdir(directory, { mode: 0o700, recursive: true })
      await writeFile(filePath, decoded.bytes, { mode: 0o600 })
    } catch (error) {
      Logger.warn('[AiViewCdp] temp upload write failed:', error)
      return { status: 'not_started', reason: 'temp_file_failed' }
    }

    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    let probe: FileInputProbe = {}
    try {
      // Probe etiket + dinleyici yazar: mutasyon sayılır.
      probe = (await session.evaluateMutating(
        probeFileInputExpression(
          probeToken,
          composerToken,
          fileName,
          decoded.mimeType,
          fileExtension
        )
      )) as FileInputProbe
    } catch (error) {
      if (isSessionUnverified(request.viewId, error)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'file_input_probe_failed' }
    }
    if (!probe?.found) {
      return {
        status: 'not_started',
        reason: probe?.composerTokenMissing
          ? 'composer_token_not_found'
          : probe?.ambiguous
            ? 'file_input_ambiguous'
            : 'file_input_not_found'
      }
    }

    let nodeId: number
    try {
      const documentResult = (await session.sendCommand('DOM.getDocument', {
        depth: 1
      })) as { root?: { nodeId?: number } } | undefined
      const rootNodeId = documentResult?.root?.nodeId
      if (typeof rootNodeId !== 'number') throw new Error('cdp_document_missing')
      const selectorResult = (await session.sendCommand('DOM.querySelector', {
        nodeId: rootNodeId,
        selector: `input[type="file"][data-quizlab-cdp-file="${probeToken}"]`
      })) as { nodeId?: number } | undefined
      if (typeof selectorResult?.nodeId !== 'number' || selectorResult.nodeId === 0) {
        return { status: 'not_started', reason: 'file_input_node_missing' }
      }
      nodeId = selectorResult.nodeId
    } catch (error) {
      Logger.warn('[AiViewCdp] DOM node lookup failed:', error)
      // Dosya girişi hazırlığı timeout'a uğradıysa fallback açılmaz.
      if (isSessionUnverified(request.viewId, error)) {
        return { status: 'uncertain', reason: 'session_unverified' }
      }
      return { status: 'not_started', reason: 'file_input_setup_failed' }
    }

    if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
      return { status: 'not_started', reason: 'document_changed' }
    }

    try {
      await session.sendCommand('DOM.setFileInputFiles', { files: [filePath], nodeId })
    } catch (error) {
      Logger.warn('[AiViewCdp] DOM.setFileInputFiles failed:', error)
      lease = registerUploadLease({
        token: uploadToken,
        viewId: request.viewId,
        filePath,
        directory,
        documentToken: guard.documentToken
      })
      directory = null
      return {
        status: 'uncertain',
        uploadToken: lease.token,
        fileName,
        reason: 'set_files_command_failed'
      }
    }

    // Dosya site tarafından okunuyor olabilir; kira, sonuç ne olursa olsun
    // yaşam döngüsü kurallarına göre tutulur (sabit TTL ile silinmez).
    lease = registerUploadLease({
      token: uploadToken,
      viewId: request.viewId,
      filePath,
      directory,
      documentToken: guard.documentToken
    })
    directory = null

    const baselineAttachments = probe.baselineAttachments ?? 0
    const baselineFilenamePresent = probe.fileNamePresent === true
    let hasAttachmentEvidence = false
    let isBlobPreviewOnly = false
    let hasDocumentChanged = false
    let hasAttachmentLoss = false
    let lastChangeCount = 0
    for (let poll = 0; poll < IMAGE_VERIFY_POLLS; poll++) {
      if (poll > 0) await cdpSleep(IMAGE_VERIFY_INTERVAL_MS)
      if (!isDocumentGuardCurrent(guard) || session.wasDetached) {
        hasDocumentChanged = true
        break
      }
      try {
        // Durum okuması yeniden oluşan girişi yeniden etiketleyebilir.
        const state = (await session.evaluateMutating(
          probeStateExpression(probeToken, composerToken, fileName, decoded.mimeType, fileExtension)
        )) as
          | {
              ready?: boolean
              change?: number
              matchedChange?: number
              foreignChange?: number
              files?: number
              attachments?: number
              newAttachments?: number
              fileLinkedNewAttachments?: number
              newBlobAttachments?: number
              lostAttachments?: number
              filenamePresent?: boolean
            }
          | undefined
        lastChangeCount = state?.change ?? lastChangeCount
        if (state?.ready && typeof state.attachments === 'number') {
          // Kayıp, kalıcı durum üzerinden değerlendirilir: çerçeve yeniden
          // oluştururken ek anlık kaybolup aynı parmak iziyle geri
          // yerleşebilir; düğüm kimliğinin değişmesi tek başına veto
          // değildir. Parmak izi kaybı ya da ek sayısındaki azalma kalıcı
          // kaybın göstergesidir: yeni görsel eskiyi yerine geçse bile
          // toplam sayı aynı kaldığından sayı tek başına yetmez
          // (bu gönderimin dosyalarının kalıcılığı ayrıca pipeline'da
          // dosya adıyla submit öncesi denetlenir).
          hasAttachmentLoss =
            (state.lostAttachments ?? 0) > 0 || state.attachments < baselineAttachments
          // Dosya kanıtı: bu girişin değişimi aktarılan dosyayla eşleşmeli
          // ya da okunabilir yabancı dosya içermemelidir. Çerçeve dosyayı
          // olayda hemen temizlediyse yabancı kayıt da olmaz; genel
          // `change` o durumda kapıyı açar (dosya adı göstermeyen
          // platformların aktarımı bozulmaz). Okunabilir yabancı dosya
          // görüldüyse eşleşme olsa bile kanıt sayılmaz: giriş sonrasında
          // başka dosyayla değiştirilmiş olabilir.
          const matchedChange =
            typeof state.matchedChange === 'number' ? state.matchedChange : (state.change ?? 0)
          const foreignChange = typeof state.foreignChange === 'number' ? state.foreignChange : 0
          const hasFileChangeEvidence =
            foreignChange === 0 && (matchedChange > 0 || (state.change ?? 0) > 0)
          // Ek kökü tabanlı kanıt: yeni ekin kendi gövdesi bu dosyayla
          // ilişkili olmalı (dosya kökü referansı), benzersiz dosya kökü
          // sonradan görünmeli ya da yüklenmiş bir önizleme taşımalı. İç
          // kaldırma düğümleri tek başına kanıt değildir; yükleme yer
          // tutucusu bu yüzden "tamamlandı" sayılmaz ve sonraki aktarımın
          // başlangıç parmak izi geçici durumda yakalanmaz.
          const hasFileLinkedNew = (state.fileLinkedNewAttachments ?? 0) > 0
          const hasNewFilename = state.filenamePresent === true && !baselineFilenamePresent
          // Yüklenmiş yeni önizleme: başlangıç parmak izlerinde olmayan yeni
          // ek kökü + toplam ek sayısının başlangıca göre artması +
          // yukarıdaki dosya değişim kanıtı birlikte istenir; genel sayı
          // artışı tek başına değildir. Yalnızca yeniden oluşturma
          // değişimi (sayı artmadan parmak izi yenilenmesi) kanıt sayılmaz.
          // Kayıp varsa kanıt bu yoklamada kabul edilmez; sonraki
          // yoklamalarda kayıp sürerse sonuç `attachment_lost` olur.
          const hasIdentifiedNewBlob =
            (state.newBlobAttachments ?? 0) > 0 && state.attachments > baselineAttachments
          const hasEvidenceKind = hasFileLinkedNew || hasNewFilename || hasIdentifiedNewBlob
          if (hasFileChangeEvidence && hasEvidenceKind && !hasAttachmentLoss) {
            hasAttachmentEvidence = true
            isBlobPreviewOnly = hasIdentifiedNewBlob && !hasFileLinkedNew && !hasNewFilename
            break
          }
        }
      } catch {
        // Okuma yarışı: bir sonraki turda yeniden denenir. Oturum
        // doğrulanamaz durumdaysa boşuna beklemeyiz.
        if (isSessionUnverified(request.viewId)) break
      }
    }

    if (hasDocumentChanged) {
      return {
        status: 'uncertain',
        uploadToken: lease.token,
        fileName,
        reason: 'document_changed_during_transfer'
      }
    }
    if (hasAttachmentLoss) {
      return {
        status: 'uncertain',
        verifyResult: 'attachment_lost',
        uploadToken: lease.token,
        fileName,
        reason: 'attachment_count_decreased'
      }
    }
    // Oturum doğrulanamaz durumdaysa (timeout) "applied" raporlanmaz; submit
    // kararı bu görünümde güvenli değildir.
    if (isSessionUnverified(request.viewId)) {
      return {
        status: 'uncertain',
        verifyResult: hasAttachmentEvidence ? 'attachment_verified' : 'unverified',
        uploadToken: lease.token,
        fileName,
        reason: 'session_unverified'
      }
    }
    if (hasAttachmentEvidence) {
      return {
        status: 'applied',
        verifyResult: 'attachment_verified',
        ...(isBlobPreviewOnly ? { isBlobPreviewOnly: true } : {}),
        uploadToken: lease.token,
        fileName
      }
    }
    return {
      status: 'uncertain',
      verifyResult: lastChangeCount > 0 ? 'change_without_attachment' : 'unverified',
      uploadToken: lease.token,
      fileName,
      reason: 'upload_not_observed'
    }
  } finally {
    if (!session.wasDetached && !isSessionUnverified(request.viewId)) {
      try {
        await session.evaluate(cleanupProbeExpression(probeToken))
      } catch {
        // Belge değiştiyse prob zaten yok olmuştur; temizlik en iyi çabadır.
      }
    }
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
    await session.dispose()
  }
}

export function applyImageViaCdp(request: AiViewCdpImageRequest): Promise<AiViewCdpTransferResult> {
  return enqueueCdpForView(request.viewId, () => applyImageViaCdpUnlocked(request))
}
