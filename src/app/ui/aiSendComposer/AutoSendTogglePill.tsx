import { Switch } from '@app/components/ui/switch'
import { cn } from '@shared/lib/uiUtils'

import { memo } from 'react'
import { useTranslation } from 'react-i18next'

interface AutoSendTogglePillProps {
  autoSend: boolean
  onToggleAutoSend?: () => void
  disabled?: boolean
}

/**
 * Standalone auto-send toggle pill rendered outside the AI Draft panel/bar so
 * users can switch between direct AI send and prompt-paste staging without
 * opening the draft composer.
 */
function AutoSendTogglePill({
  autoSend: isAutoSend,
  onToggleAutoSend,
  disabled: isDisabled = false
}: AutoSendTogglePillProps) {
  const { t } = useTranslation()

  return (
    <div
      data-testid="ai-auto-send-pill"
      className="motion-normal border-border bg-surface shadow-overlay flex h-10 shrink-0 items-center rounded-full border px-3 transition-colors"
    >
      <label
        className={cn(
          'flex shrink-0 items-center gap-2 select-none',
          isDisabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
        )}
      >
        <Switch
          size="sm"
          checked={!!isAutoSend}
          onCheckedChange={() => onToggleAutoSend?.()}
          disabled={isDisabled}
          aria-label={isAutoSend ? t('auto_send_on') : t('auto_send_off')}
        />
        <span className="text-ql-11 text-muted font-medium">{t('ai_send_mode_auto')}</span>
        <span
          style={
            isAutoSend
              ? {
                  color: 'var(--selection-color-source, var(--accent))',
                  backgroundColor:
                    'color-mix(in oklch, var(--selection-color-source, var(--accent)) 14%, transparent)'
                }
              : undefined
          }
          className={cn(
            'text-ql-10 shrink-0 rounded-full px-1.5 py-0.5 font-semibold transition-colors @max-[24rem]:hidden',
            isAutoSend ? 'bg-default text-accent' : 'text-muted bg-default/60'
          )}
        >
          {isAutoSend ? t('ai_send_auto_on') : t('ai_send_auto_off')}
        </span>
      </label>
    </div>
  )
}

export default memo(AutoSendTogglePill)
