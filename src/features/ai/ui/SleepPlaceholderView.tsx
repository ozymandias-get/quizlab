import { BlurFade } from '@app/components/ui/blur-fade'

import { Moon } from 'lucide-react'
import { memo } from 'react'

interface SleepPlaceholderViewProps {
  onWakeUp: () => void
  t: (key: string) => string
}

function SleepPlaceholderViewImpl({ onWakeUp, t }: SleepPlaceholderViewProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onWakeUp}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onWakeUp()
        }
      }}
      className="group focus-visible:ring-focus/70 bg-surface flex flex-1 cursor-pointer flex-col items-center justify-center select-none focus-visible:ring-2 focus-visible:outline-none"
    >
      <BlurFade duration={0.35} offset={8} blur="5px">
        <div className="border-border bg-surface group-hover:border-border group-hover:bg-surface flex max-w-sm flex-col items-center rounded-2xl border px-8 py-7 text-center shadow-[var(--overlay-shadow)] transition-colors">
          <div className="border-border bg-default relative mb-4 flex size-14 items-center justify-center rounded-full border">
            <span
              aria-hidden
              className="bg-default absolute inset-0 rounded-full motion-safe:animate-ping"
            />
            <Moon className="text-foreground relative size-7" />
          </div>
          <p className="text-ql-17 text-foreground font-semibold">{t('ai_session.sleep_title')}</p>
          <p className="text-ql-12 text-muted mt-1 max-w-xs leading-relaxed">
            {t('ai_session.sleep_description')}
          </p>
          <span className="text-ql-12 motion-normal border-border bg-default text-foreground group-hover:bg-default mt-4 inline-flex items-center rounded-full border px-4 py-1.5 font-semibold transition-colors">
            {t('ai_session.wake_action')}
          </span>
        </div>
      </BlurFade>
    </div>
  )
}

const SleepPlaceholderView = memo(SleepPlaceholderViewImpl)
SleepPlaceholderView.displayName = 'SleepPlaceholderView'

export default SleepPlaceholderView
