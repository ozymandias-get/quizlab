import type { QuickPresetKey } from '@features/ai'

import { memo } from 'react'

import DraftNoteField from './DraftNoteField'
import DraftPromptSection from './DraftPromptSection'
import { DraftSendButton } from './DraftSendControls'
import type { SendFeedback } from './types'

interface DraftComposerAreaProps {
  noteText: string
  onNoteChange: (value: string) => void
  /** Enter/Ctrl+Enter ve gönder düğmesi aynı kapıdan geçer. */
  onSubmit: () => void
  isSending: boolean
  quickActionKey: QuickPresetKey | null
  onQuickActionChange: (key: QuickPresetKey | null) => void
  autoSend: boolean
  feedback: SendFeedback
  totalItems: number
  isSubmitting: boolean
}

/**
 * Talimat alanı — ek not + araç satırı (hızlı işlem, kayıtlı prompt ve
 * gönder düğmesi) tek yüzeyde.
 *
 * Hızlı işlem, kayıtlı prompt ve kullanıcı notu ayrı veri türleridir;
 * gönderimde `composeDraftInstruction` ile deterministik bir sırada
 * birleşir, hiçbiri diğerinin yerine geçmez (birleştirme çağırandadır).
 *
 * Dış div `@container`'dır: dar PDF panelinde gönder düğmesinin etiketi
 * ikona iner (bkz. `DraftSendButton`). Araç satırı textarea'dan sert bir
 * çizgiyle ayrılmaz; aynı yüzeyin alt şeridi olarak okunur.
 *
 * Yalnızca sunum bileşkesidir: state tutulmaz, gönderim kararı ve kısmi
 * teslimat kilidi çağıranda kalır.
 */
function DraftComposerArea({
  noteText,
  onNoteChange,
  onSubmit,
  isSending,
  quickActionKey,
  onQuickActionChange,
  autoSend: isAutoSend,
  feedback,
  totalItems,
  isSubmitting
}: DraftComposerAreaProps) {
  return (
    <div
      data-testid="ai-draft-composer"
      className="bg-surface-secondary border-border focus-within:border-border-secondary @container relative mx-3 my-2 overflow-hidden rounded-xl border transition-[background-color,border-color]"
    >
      <DraftNoteField
        value={noteText}
        onChange={onNoteChange}
        onSubmit={onSubmit}
        disabled={isSending}
      />

      <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-1 pb-2">
        <DraftPromptSection
          quickActionKey={quickActionKey}
          onQuickActionChange={onQuickActionChange}
          disabled={isSending}
        />
        <span className="flex-1" />
        <div className="ml-auto shrink-0">
          <DraftSendButton
            autoSend={isAutoSend}
            onSend={onSubmit}
            feedback={feedback}
            totalItems={totalItems}
            isSubmitting={isSubmitting}
          />
        </div>
      </div>
    </div>
  )
}

export default memo(DraftComposerArea)
