import { type CSSProperties, useMemo } from 'react'

const BASE_SIZE = 48

/**
 * Fixed rail geometry. The dock no longer takes a user opacity or scale: its
 * visual weight comes from the theme tokens and the icon rail's own spacing.
 */
export const useBottomBarStyles = () => {
  const shellStyle = useMemo<CSSProperties>(
    () =>
      ({
        width: BASE_SIZE,
        minWidth: BASE_SIZE,
        maxWidth: BASE_SIZE,
        flexBasis: BASE_SIZE,
        background: 'transparent'
      }) as CSSProperties,
    []
  )

  const stackStyle = useMemo<CSSProperties>(
    () => ({
      zIndex: 50,
      width: BASE_SIZE,
      minWidth: BASE_SIZE,
      maxWidth: BASE_SIZE
    }),
    []
  )

  return { shellStyle, stackStyle }
}
