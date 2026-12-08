import { cn } from '@shared/lib/uiUtils'

import { memo, type RefObject } from 'react'

import type { SendFeedback } from './types'

interface DraftOutcomeAlertProps {
  /** Ton: `incomplete` uyarı, öteki (hata) tehlike rengi. */
  feedback: SendFeedback
  /** Gösterilecek sonuç metni (zaten çevrilmiş hata iletisi). */
  message: string
  /** Çağıranın kaydırma-odaklama effect'inin tuttuğu açıklama düğümü. */
  alertRef: RefObject<HTMLDivElement | null>
}

/**
 * Hata/kısmi teslimat açıklaması — kaydırılabilir içerik alanının üstünde,
 * tek `role="alert"` yüzeyi.
 *
 * Görünürlük koşulu (sonuç kapatıldı mı, feedback hata/kısmi mi, ileti var mı)
 * çağıranda kalır; bu bileşen yalnızca o koşulda mount edilir ve aynı DOM'u
 * boyar. Ton seçiminden başka mantığı yoktur.
 */
function DraftOutcomeAlert({ feedback, message, alertRef }: DraftOutcomeAlertProps) {
  return (
    <div
      ref={alertRef}
      role="alert"
      className={cn(
        'mx-3 mb-2 rounded-xl border px-3 py-2',
        feedback === 'incomplete'
          ? 'border-warning/25 bg-warning/10'
          : 'border-danger/25 bg-danger/10'
      )}
    >
      <p
        className={cn(
          'text-ql-11 leading-snug font-medium',
          feedback === 'incomplete' ? 'text-warning' : 'text-danger'
        )}
      >
        {message}
      </p>
    </div>
  )
}

export default memo(DraftOutcomeAlert)
