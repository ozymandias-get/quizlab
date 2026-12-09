import { memo, type ReactNode } from 'react'

interface SettingsTabIntroProps {
  icon: ReactNode
  description?: string
  action?: ReactNode
  hideDescription?: boolean
}

function SettingsTabIntro({
  icon,
  description,
  action,
  hideDescription: shouldHideDescription = false
}: SettingsTabIntroProps) {
  const hasBody = !!description && !shouldHideDescription

  return (
    // Compact horizontal strip: one line of heading plus at most two lines of
    // description, and the description drops entirely in short windows so the
    // form controls stay above the fold.
    <div className="flex items-center justify-between gap-3 pb-0.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon}
        {hasBody && (
          <div className="max-w-2xl min-w-0">
            {description && !shouldHideDescription && (
              <p className="text-ql-12 text-muted leading-relaxed [@media(max-height:700px)]:hidden">
                {description}
              </p>
            )}
          </div>
        )}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  )
}

export default memo(SettingsTabIntro)
