import { cn } from '@shared/lib/uiUtils'

import type { ElementType, ReactNode } from 'react'

interface EmptyStateProps {
  icon?: ElementType
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
  size?: 'sm' | 'md' | 'lg'
  bare?: boolean
}

export const EmptyState = ({
  icon: Icon,
  title,
  description,
  action,
  className,
  size = 'md',
  bare = false
}: EmptyStateProps) => {
  const sizeConfig = {
    sm: { iconSize: 'size-8', iconInner: 'size-4', spacing: 'p-5', gap: 'gap-2' },
    md: { iconSize: 'size-10', iconInner: 'size-5', spacing: 'p-8', gap: 'gap-3' },
    lg: { iconSize: 'size-12', iconInner: 'size-6', spacing: 'p-10', gap: 'gap-4' }
  }[size]

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-2xl text-center',
        bare ? '' : 'border-border bg-surface border border-dashed',
        sizeConfig.spacing,
        className
      )}
    >
      {Icon && (
        <div
          className={cn(
            'border-border bg-default text-muted mb-3 flex items-center justify-center rounded-xl border',
            sizeConfig.iconSize
          )}
        >
          <Icon weight="duotone" className={sizeConfig.iconInner} />
        </div>
      )}
      <h3 className="text-ql-14 text-foreground mb-1 font-semibold tracking-tight">{title}</h3>
      {description && (
        <div className="text-ql-12 text-muted mb-4 max-w-sm leading-relaxed">{description}</div>
      )}
      {action && <div>{action}</div>}
    </div>
  )
}
