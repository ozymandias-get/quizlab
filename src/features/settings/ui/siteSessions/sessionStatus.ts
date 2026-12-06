import type { SiteSessionStatusCode } from '@shared-core/types/siteSession'

import i18next from 'i18next'

/**
 * Colour of the readiness dot next to the status summary.
 *
 * Transfer results are never painted green: writing cookies is not proof that
 * the provider accepted a sign-in. Only a connected extension uses the green
 * signal.
 */
export function getSiteSessionStatusDotTone(status: SiteSessionStatusCode): string {
  switch (status) {
    case 'imported':
    case 'imported_unverified':
    case 'manual_session':
      return 'bg-sky-500'
    case 'extension_connected':
      return 'bg-emerald-500'
    case 'import_failed':
      return 'bg-danger'
    case 'sign_in_required':
    case 'signed_out':
    case 'no_cookies_in_browser':
    case 'permission_missing':
    case 'extension_missing':
    case 'extension_outdated':
      return 'bg-amber-500'
    default:
      return 'bg-default'
  }
}

/** The last successful transfer time, or null when there is nothing to show. */
export function getSiteSessionImportedAt(
  status: SiteSessionStatusCode,
  importedAt: string | null
): string | null {
  if (
    (status === 'imported' || status === 'imported_unverified' || status === 'sign_in_required') &&
    importedAt
  ) {
    return new Date(importedAt).toLocaleString(i18next.language === 'tr' ? 'tr-TR' : 'en-US')
  }
  return null
}
