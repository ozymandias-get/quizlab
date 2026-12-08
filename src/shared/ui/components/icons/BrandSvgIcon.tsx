import type { ReactNode } from 'react'

import type { IconProps } from './iconProps'

interface BrandSvgIconProps extends IconProps {
  /** Accessible name of the service, rendered as the svg `<title>`. */
  title: string
  /** The brand's own path elements, preserved verbatim by the caller. */
  children: ReactNode
}

/**
 * Monochrome brand mark contract for the Lobe-derived catalogue icons:
 * `fill="currentColor"` with the evenodd fill rule and a `<title>` naming the
 * service. The catalogue files differ only in that title and their path
 * elements, so the svg shell lives here once — the svg counterpart of
 * `BrandImageIcon` for the raster brands.
 */
export function BrandSvgIcon({ title, children, className = 'w-5 h-5', style }: BrandSvgIconProps) {
  return (
    <svg
      fill="currentColor"
      fillRule="evenodd"
      viewBox="0 0 24 24"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <title>{title}</title>
      {children}
    </svg>
  )
}
