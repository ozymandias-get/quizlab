import { cn } from '@shared/lib/uiUtils'

import { Card } from '@heroui/react'
import { memo, type ReactNode } from 'react'

interface SettingsSectionProps {
  children: ReactNode
  detail?: string
  icon?: ReactNode
  title: string
  action?: ReactNode
  className?: string
}

/**
 * Canonical titled section card for a settings tab.
 *
 * Built on HeroUI's `Card` so the surface, border and radius follow the central
 * theme instead of a hand-rolled opaque recipe. The
 * header row is the only layout this wrapper owns.
 */
function SettingsSection({
  children,
  detail,
  icon,
  title,
  action,
  className = ''
}: SettingsSectionProps) {
  return (
    <Card
      variant="default"
      className={cn(
        'border-border flex flex-col gap-3.5 rounded-2xl border p-4 shadow-none',
        className
      )}
    >
      <div className="flex items-center gap-2.5">
        {icon && (
          <span
            aria-hidden
            className="text-muted border-border bg-default flex size-8 shrink-0 items-center justify-center rounded-lg border"
          >
            {icon}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <h3 className="text-ql-13 text-foreground truncate font-semibold" title={title}>
            {title}
          </h3>
          {detail && (
            <p className="text-ql-12 text-muted mt-0.5 line-clamp-2" title={detail}>
              {detail}
            </p>
          )}
        </div>

        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>

      <div className="flex flex-col gap-3.5">{children}</div>
    </Card>
  )
}

export default memo(SettingsSection)
