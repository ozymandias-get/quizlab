import { BrandImageIcon } from '../BrandImageIcon'
import type { IconProps } from '../iconProps'
import iconUrl from './assets/textcortex.ico'

export default function AiBrandIcon(props: IconProps) {
  return <BrandImageIcon src={iconUrl} {...props} />
}
