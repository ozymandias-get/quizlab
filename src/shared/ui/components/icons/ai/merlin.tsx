import { BrandImageIcon } from '../BrandImageIcon'
import type { IconProps } from '../iconProps'
import iconUrl from './assets/merlin.png'

export default function AiBrandIcon(props: IconProps) {
  return <BrandImageIcon src={iconUrl} {...props} />
}
