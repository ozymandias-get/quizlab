import type { SiteSessionView } from '@shared-core/types/siteSession'

/**
 * The translation function the site-session components take.
 *
 * The card interpolates one value (the time of the last import), so the
 * signature carries the parameters i18next's `t` accepts.
 */
export type SiteSessionTranslate = (key: string, params?: Record<string, string>) => string

/**
 * What the session query currently knows.
 *
 * `loading` and `error` are not the same as "this platform has no session
 * target": a platform may be perfectly supported while the first fetch is
 * still in flight or the bridge is unreachable.
 */
export type SiteSessionQueryState = 'loading' | 'error' | 'ready'

export interface SiteSessionCardProps {
  /** The row the main process sent for one site. */
  view: SiteSessionView
  /** True while a switch or a clear is being written. */
  disabled: boolean
  /** Called with the site id when the user flips the switch. */
  onToggle: (siteId: string) => void
  /** True while this site's session is being cleared in a bulk run. */
  isClearing?: boolean
  /** Render without the card surface when a Section already groups it. */
  embedded?: boolean
  t: SiteSessionTranslate
}
