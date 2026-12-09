import { Textarea } from '@app/components/ui/textarea'

import { memo } from 'react'
import { useTranslation } from 'react-i18next'

interface DraftNoteFieldProps {
  value: string
  onChange: (value: string) => void
  /** Enter veya Ctrl/Cmd+Enter ile gönderim / AI kutusuna hazırlama. */
  onSubmit: () => void
  disabled?: boolean
}

/**
 * Ek talimat — composer yüzeyinin üst yarısı.
 *
 * Alan kendi sınırını taşımaz: sınır, etrafını saran tek composer
 * container'ına aittir (iç içe kutu olmaz). Boşken tek satır yüksekliğinde
 * kalır, yazdıkça kontrollü büyür ve ~4 satırda içinde kaydırılma başlar.
 *
 * Metin korunur: dock kapanınca, PDF sekmesi değişince veya içerik eklenince
 * silinmez.
 */
function DraftNoteField({ value, onChange, onSubmit, disabled: isDisabled }: DraftNoteFieldProps) {
  const { t } = useTranslation()

  return (
    <>
      {/* Görsel etiket yok; alan adı erişilebilirliği bu gizli etiketle korunur. */}
      <label htmlFor="ai-draft-note" className="sr-only">
        {t('ai_draft_note_label')}
      </label>
      {/* Four-ish lines stay visible before the field scrolls. A manual resize
          grip is deliberately absent: it fought the automatic growth and could
          clip the content inside the panel's own scroll surface. */}
      <Textarea
        id="ai-draft-note"
        rows={1}
        value={value}
        disabled={isDisabled}
        size="sm"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // IME bileşimi sürerken Enter gönderimi tetiklememeli. `isComposing`
          // Safari'de bileşimi tamamlayan Enter'da düşebildiği için eski
          // `keyCode === 229` sinyali de kontrol edilir.
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          // Enter gönderir; Shift+Enter yeni satır bırakır. Ctrl/Cmd+Enter da
          // çalışmaya devam eder (eski kısayol alışkanlığı bozulmasın).
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            onSubmit()
          }
        }}
        placeholder={t('ai_draft_note_placeholder')}
        className="custom-scrollbar field-sizing-content max-h-[8rem] min-h-[1.75rem] w-full resize-none rounded-none border-0 bg-transparent px-3 py-2 shadow-none focus-visible:border-transparent focus-visible:ring-0"
      />
    </>
  )
}

export default memo(DraftNoteField)
