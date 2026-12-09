import { cn } from '@shared/lib/uiUtils'

import * as React from 'react'

interface MenuSurfaceProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'role'> {
  className?: string
  /**
   * ARIA role for the surface. Defaults to `"menu"`; override it when the
   * surface is used as a non-menu popover (e.g. `"dialog"` for a tab list
   * with multiple interactive controls per row) or pass `null` to keep it
   * a plain styled container.
   */
  role?: React.AriaRole | null
}

const MenuSurface = React.forwardRef<HTMLDivElement, MenuSurfaceProps>(function MenuSurface(
  { className, role = 'menu', ...props },
  ref
) {
  return (
    <div
      role={role ?? undefined}
      ref={ref}
      data-slot="menu-surface"
      data-escape-owned=""
      className={cn(
        'z-dropdown animate-surface-in border-border bg-overlay text-overlay-foreground shadow-overlay rounded-xl border p-1',
        className
      )}
      {...props}
    />
  )
})

interface MenuItemProps extends React.ComponentProps<'button'> {
  danger?: boolean
  icon?: React.ReactNode
  shortcut?: string
}

function MenuItem({
  className,
  danger: isDanger,
  icon,
  shortcut,
  children,
  ...props
}: MenuItemProps) {
  return (
    <button
      role="menuitem"
      type="button"
      data-slot="menu-item"
      className={cn(
        'text-ql-12 flex min-h-8 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium transition-colors',
        'hover:bg-default focus-visible:ring-focus focus-visible:ring-2 focus-visible:outline-none',
        'disabled:cursor-not-allowed disabled:opacity-50',
        isDanger ? 'text-danger hover:bg-danger-soft' : 'text-foreground',
        className
      )}
      {...props}
    >
      {icon && (
        <span className="text-muted shrink-0 [&>svg]:size-3.5 [&>svg]:shrink-0">{icon}</span>
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && (
        <kbd className="text-ql-10 border-border bg-default text-muted shrink-0 rounded border px-1.5 py-0.5 font-mono">
          {shortcut}
        </kbd>
      )}
    </button>
  )
}

function MenuSeparator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div role="separator" className={cn('bg-border mx-1.5 my-1 h-px', className)} {...props} />
}

export { MenuItem, MenuSeparator, MenuSurface }
