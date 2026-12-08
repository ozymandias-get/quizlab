import {
  computeSelectionMenuAnchor,
  DEFAULT_SELECTION_MENU_SIZE,
  findLastTextLineRect,
  hasUsableRect,
  toMenuBounds,
  viewportFallbackAnchor
} from '@features/pdf'

import type {
  PendingAreaCapture,
  PendingFullPageCapture,
  PendingFullPageTextCapture
} from '@app/providers/app-tool/useScreenshotPipeline'

interface CaptureMenuAnchorInput {
  pendingAreaCapture: PendingAreaCapture | null
  pendingFullPageCapture: PendingFullPageCapture | null
  pendingFullPageTextCapture: PendingFullPageTextCapture | null
}

/**
 * Karar menüsünün konumunu üç bekleyen yakalama türünden **tek** kararla çözer.
 *
 * Öncelik sırası (davranış `CaptureChoiceMenu`'den birebir taşındı):
 *  1. Alan yakalaması: kırpma rect'i (gerçek ekran koordinatı).
 *  2. Tam sayfa yakalaması / tam sayfa metni: **eylemin noktası** (sağ tık).
 *     Nokta varsa DOM'a hiç bakılmaz — menü tıklandığı yerde açılır.
 *  3. Noktasız yollar (Electron kısayolu): sayfanın en alt metin satırı, yoksa
 *     sayfa öğesinin rect'i.
 *  4. Gerçek bir hedef yoksa ölçülen viewport'tan türetilen yedek konum.
 *
 * Bekleyen yakalama yoksa `null` döner. Bileşen state'ine dokunmaz; DOM okumaları
 * (son metin satırı, sayfa öğesi) açıklama dışı davranış değişikliği olmadan
 * burada da aynı sırayla yapılır.
 */
export function computeCaptureMenuAnchor({
  pendingAreaCapture,
  pendingFullPageCapture,
  pendingFullPageTextCapture
}: CaptureMenuAnchorInput) {
  if (!pendingAreaCapture && !pendingFullPageCapture && !pendingFullPageTextCapture) {
    return null
  }
  // Alan yakalaması: kırpma rect'i (gerçek ekran koordinatı).
  const cropRect = pendingAreaCapture?.rect
  if (hasUsableRect(cropRect) && cropRect) {
    return computeSelectionMenuAnchor(
      toMenuBounds({
        top: cropRect.top,
        bottom: cropRect.top + cropRect.height,
        left: cropRect.left,
        right: cropRect.left + cropRect.width
      }),
      null,
      DEFAULT_SELECTION_MENU_SIZE
    )
  }
  // Tam sayfa yakalaması VE tam sayfa metni: konum, kullanıcının **eylemini
  // doğurduğu nokta** (sağ tık). Nokta varsa DOM'a hiç bakılmaz — menü
  // tıklandığı yerde açılır, tıkladığın yere.
  //
  // Noktasız yollar (Electron kısayolu) sayfanın en alt metnini kullanır:
  // ikisi de sayfa çevresinde belirdiği için aynı yer doğrudur.
  const fullPageMeta = pendingFullPageCapture?.meta ?? null
  const textMeta = pendingFullPageTextCapture?.meta ?? null
  if (pendingFullPageCapture || pendingFullPageTextCapture) {
    const point = pendingFullPageCapture?.point ?? pendingFullPageTextCapture?.point ?? null
    if (point) {
      return computeSelectionMenuAnchor(
        toMenuBounds({ top: point.y, bottom: point.y, left: point.x, right: point.x }),
        null,
        DEFAULT_SELECTION_MENU_SIZE
      )
    }
    // `QueuedImageMeta` sayfayı düz taşır, `QueuedTextMeta` yalnız `source`
    // içinde tutar. İkisi de aynı sayfaya işaret eder.
    const page = fullPageMeta?.source?.page ?? fullPageMeta?.page ?? textMeta?.source?.page
    const lineRect = page ? findLastTextLineRect(page) : null
    if (hasUsableRect(lineRect) && lineRect) {
      return computeSelectionMenuAnchor(toMenuBounds(lineRect), null, DEFAULT_SELECTION_MENU_SIZE)
    }
    const pageEl = page != null ? document.querySelector(`[data-native-pdf-page="${page}"]`) : null
    const pageRect = pageEl?.getBoundingClientRect() ?? null
    if (hasUsableRect(pageRect) && pageRect) {
      return computeSelectionMenuAnchor(toMenuBounds(pageRect), null, DEFAULT_SELECTION_MENU_SIZE)
    }
  }
  // Gerçek bir hedef yok: menüyü ekranın sol üst köşesine yapıştıran sabit
  // bir nokta yerine, ölçülen viewport'tan türetilen makul bir konuma düş.
  return viewportFallbackAnchor(DEFAULT_SELECTION_MENU_SIZE)
}
