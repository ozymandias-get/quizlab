import type { SiteSessionStatusCode } from '@shared-core/types/siteSession'

import { getSiteSessionStatusDotTone } from './sessionStatus'
import type { SiteSessionTranslate } from './types'

/** Readiness dot rendered next to a session status summary. */
export function SiteSessionStatusDot({ status }: { status: SiteSessionStatusCode }) {
  return (
    <span
      aria-hidden
      className={`size-1.5 shrink-0 rounded-full ${getSiteSessionStatusDotTone(status)}`}
    />
  )
}

/** Last transfer error line, or nothing when the last attempt succeeded. */
export function SiteSessionLastError({
  code,
  t
}: {
  code: string | null
  t: SiteSessionTranslate
}) {
  if (!code) return null
  return <p className="text-ql-11 text-danger">{t(`ws_error_${code}`)}</p>
}

/** App-name chips for a shared (Google) session; the wrapper stays with the caller. */
export function SiteSessionMemberChips({ names }: { names: string[] }) {
  return (
    <>
      {names.map((name) => (
        <span
          key={name}
          className="text-muted text-ql-11 border-border bg-surface-tertiary rounded-full border px-2.5 py-1 font-medium"
        >
          {name}
        </span>
      ))}
    </>
  )
}
