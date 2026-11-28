import { cn } from '@shared/lib/uiUtils'

import { Avatar as HeroAvatar } from '@heroui/react'
import * as React from 'react'

type HeroAvatarProps = React.ComponentProps<typeof HeroAvatar>

interface AvatarProps extends Omit<HeroAvatarProps, 'size'> {
  size?: 'default' | 'sm' | 'lg'
}

const sizeClass: Record<NonNullable<AvatarProps['size']>, string> = {
  default: 'size-8',
  sm: 'size-6',
  lg: 'size-10'
}

function Avatar({ className, size = 'default', ...props }: AvatarProps) {
  return (
    <HeroAvatar className={cn('shrink-0 select-none', sizeClass[size], className)} {...props} />
  )
}

function AvatarFallback({ className, ...props }: React.ComponentProps<typeof HeroAvatar.Fallback>) {
  return (
    <HeroAvatar.Fallback
      className={cn(
        'text-ql-14 bg-default text-muted flex size-full items-center justify-center rounded-full',
        className
      )}
      {...props}
    />
  )
}

export { Avatar, AvatarFallback }
