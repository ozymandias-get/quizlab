import { cn } from '@shared/lib/uiUtils'
import { IconButton } from '@shared/ui/components/primitives'

import { ChevronDown, Loader2, Sparkles } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import DraftOverflowMenu from './DraftOverflowMenu'
import type { SendFeedback } from './types'

interface DraftPanelHeaderProps {
  /** İkon rozetinin tonu: hata/kısmi teslimatta uyarı rengi, değilse seçim rengi. */
  feedback: SendFeedback
  isSending: boolean
  totalItems: number
  itemIds: string[]
  onClearAll: () => void
  /** Paneli kapatır; odak geri yükleme kararı çağırandadır (fareyle dışarı tıklama odağı çalmaz). */
  onClose: () => void
}

/**
 * Panelin A katmanı — başlık: ikon rozeti + ad + sayı rozeti tek hizada okunur.
 *
 * `relative z-[2]` açılan taşma menüsünü, alttaki kaydırılabilir gövdenin
 * üstünde tutar. Yalnızca sunumdur: gönderim durumu ve kapanış kararı
 * çağırandan prop olarak gelir, burada hiçbir state tutulmaz.
 */
function DraftPanelHeader({
  feedback,
  isSending,
  totalItems,
  itemIds,
  onClearAll,
  onClose
}: DraftPanelHeaderProps) {
  const { t } = useTranslation()

  return (
    <header className="border-border relative z-[2] flex h-10 shrink-0 items-center gap-2 rounded-t-2xl border-b px-3.5">
      <span
        style={
          feedback !== 'error' && feedback !== 'incomplete'
            ? {
                color: 'var(--selection-color-source, var(--accent))',
                backgroundColor:
                  'color-mix(in oklch, var(--selection-color-source, var(--accent)) 15%, transparent)'
              }
            : undefined
        }
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full transition-colors',
          feedback === 'error'
            ? 'border-danger/30 bg-danger/12 text-danger border'
            : feedback === 'incomplete'
              ? 'border-warning/30 bg-warning/12 text-warning border'
              : 'bg-default text-accent'
        )}
        aria-hidden
      >
        {isSending ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Sparkles className="size-3.5" />
        )}
      </span>
      <p className="text-ql-12 text-foreground tracking-ql-tight shrink-0 font-semibold">
        {t('ai_draft_badge')}
      </p>
      <span
        style={
          totalItems > 0
            ? {
                color: 'var(--selection-color-source, var(--accent))',
                backgroundColor:
                  'color-mix(in oklch, var(--selection-color-source, var(--accent)) 14%, transparent)'
              }
            : undefined
        }
        className={cn(
          'text-ql-10 shrink-0 rounded-full px-2 py-0.5 font-semibold tabular-nums transition-colors',
          totalItems > 0 ? 'bg-default text-accent' : 'text-muted bg-surface'
        )}
      >
        {t('ai_draft_content_count', { count: totalItems })}
      </span>
      <span className="flex-1" />
      <DraftOverflowMenu
        onClearAll={onClearAll}
        totalItems={totalItems}
        itemIds={itemIds}
        disabled={isSending}
      />
      <IconButton
        type="button"
        variant="ghost"
        size="compact"
        onClick={onClose}
        aria-label={t('ai_draft_close')}
        aria-expanded
        aria-controls="ai-draft-dock-body"
        className="text-muted hover:text-foreground"
      >
        <ChevronDown className="size-3.5" aria-hidden />
      </IconButton>
    </header>
  )
}

export default memo(DraftPanelHeader)
