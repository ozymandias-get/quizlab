import { GOOGLE_AI_WEB_SITE_ID } from '@shared-core/constants/googleAiWebApps'
import type { SiteSessionView } from '@shared-core/types/siteSession'

/**
 * Maps a platform id to the one session row that owns it.
 *
 * The session service identifies a site by its own id and lists the platform
 * ids that share it in `memberAppIds`. The Google group is the only site with
 * more than one member, so a platform never appears in two rows. Deriving the
 * map from those ids keeps the UI from inventing a second identity system.
 */
export function buildPlatformSessionMap(
  views: readonly SiteSessionView[]
): ReadonlyMap<string, SiteSessionView> {
  const map = new Map<string, SiteSessionView>()
  for (const view of views) {
    for (const memberAppId of view.memberAppIds) {
      // The first row wins. The service never sends the same member twice, but
      // a defensive choice is better than silently showing the wrong session.
      if (!map.has(memberAppId)) map.set(memberAppId, view)
    }
  }
  return map
}

/** The session row for a platform, or null when the platform has none. */
export function findPlatformSessionView(
  platformId: string,
  views: readonly SiteSessionView[]
): SiteSessionView | null {
  for (const view of views) {
    if (view.memberAppIds.includes(platformId)) return view
  }
  return null
}

/** The single shared Google row, or null when the service did not send it. */
export function findGoogleSessionView(views: readonly SiteSessionView[]): SiteSessionView | null {
  return (
    views.find((view) => view.kind === 'google' || view.siteId === GOOGLE_AI_WEB_SITE_ID) ?? null
  )
}

/** True when the platform's session is the shared Google session. */
export function isGoogleSharedSessionView(view: SiteSessionView | null): boolean {
  return view?.kind === 'google' || view?.siteId === GOOGLE_AI_WEB_SITE_ID
}
