import { BrandSvgIcon } from '../BrandSvgIcon'
import type { IconProps } from '../iconProps'

/** Source: Lobe Icons 1.100.0 (MIT); see assets/README.md */
export default function AiBrandIcon(props: IconProps) {
  return (
    <BrandSvgIcon title="Pi" {...props}>
      <path clipRule="evenodd" d="M1 1h16.5v11H12v5.5H6.5V23H1V1zm5.5 5.5V12H12V6.5H6.5z" />
      <path d="M17.5 12H23v11h-5.5V12z" />
    </BrandSvgIcon>
  )
}
