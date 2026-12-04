import type { SendStage } from '../../model/types'

/**
 * AI Send sonucunun **taslak sahipliği** kararı.
 *
 * Orkestrasyon (taslağı kuyruktan düşürsün mü?) ile Composer (bu sonucu
 * "başarılı teslimat" saysın mı?) aynı sözleşmeyi okumak zorundadır. İki ayrı
 * yorum, Composer'ın "belirsiz" dediği bir sonuçta taslağın silinmesine yol
 * açar; bu da kullanıcının tek kopyasını kaybetmesi demektir.
 *
 * Kural: taslak ancak hedefin içeriği **açıkça** devraldığı kanıtlandığında
 * tüketilir. `success: true` tek başına kanıt değildir; aşama/submit sonucu
 * bilgisi eksik veya çelişkiliyse güvenli taraf seçilir.
 */
export interface SendResultLike {
  success?: unknown
  error?: unknown
  stage?: unknown
  submitOutcome?: unknown
}

/** Hata alanı dolu mu? Boş string "hata yok" sayılır (mevcut sözleşme). */
export function readSendResultError(result: SendResultLike): string | null {
  const raw = result.error
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  return text || null
}

/**
 * Aşama, hedefte geri alınamaz bir mutasyon olabileceğini mi bildiriyor?
 * `not_started` burada **değildir**: hiç dokunulmadığı kanıtıdır.
 */
export function isUnsafeSendStage(stage: unknown): stage is 'partial' | 'uncertain' {
  return stage === 'partial' || stage === 'uncertain'
}

/** Aşama alanı tanınıyor mu? Bilinmeyen bir değer kanıt sayılmaz. */
export function isKnownSendStage(stage: unknown): stage is SendStage {
  return (
    stage === 'not_started' || stage === 'partial' || stage === 'applied' || stage === 'uncertain'
  )
}

/** Submit sonucu teslimatı doğrulayan değerlerden biri mi? */
export function isVerifiedSubmitOutcome(outcome: unknown): outcome is 'observed' | 'input_only' {
  return outcome === 'observed' || outcome === 'input_only'
}

/**
 * Taslak bu sonuçla güvenle kuyruktan düşürülebilir mi?
 *
 * `true` yalnızca şu durumlarda döner:
 * - `success === true`, hata alanı boş,
 * - aşama `partial`/`uncertain`/`not_started` değil,
 * - submit sonucu `observed` ya da `input_only` **veya** submit sonucu yokken
 *   aşama açıkça `applied`.
 *
 * API gönderimlerinin gerçek başarı sözleşmesi `{ success: true,
 * stage: 'applied' }` şeklindedir; bu yüzden eksik `submitOutcome` tek başına
 * red nedeni değildir. Eksik **aşama** ise kanıt yokluğudur: bilinmeyen eski
 * üreticiler taslağı tüketemez.
 */
export function canConsumeDraftForSendResult(result: SendResultLike): boolean {
  if (result.success !== true) return false
  if (readSendResultError(result)) return false

  const stage = result.stage === '' ? undefined : result.stage
  if (stage === 'not_started' || stage === 'partial' || stage === 'uncertain') return false
  if (stage !== undefined && stage !== null && stage !== 'applied') return false

  const outcome = result.submitOutcome
  if (outcome === undefined || outcome === null || outcome === '') {
    // Submit sonucu yok: yalnızca açık `applied` aşaması kanıttır.
    return stage === 'applied'
  }
  return isVerifiedSubmitOutcome(outcome)
}
