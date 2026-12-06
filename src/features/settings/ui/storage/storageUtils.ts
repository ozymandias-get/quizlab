import i18next from 'i18next'

/**
 * `Intl.RelativeTimeFormat` construction is the expensive half of formatting a
 * cache timestamp, and several settings cards ask for the same locale. Build one
 * formatter per locale and reuse it.
 */
const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>()

function getRelativeTimeFormat(locale: string): Intl.RelativeTimeFormat {
  const cached = relativeTimeFormatters.get(locale)
  if (cached) return cached
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  relativeTimeFormatters.set(locale, formatter)
  return formatter
}

export function formatTimeAgo(timestamp: number, language = 'en'): string {
  const diff = Date.now() - timestamp
  const minutes = Math.floor(diff / 60000)
  // Use i18n-like buckets but delegate pluralization to Intl when possible;
  // we keep simple {count} interpolation for consistency with common.json keys.
  // For Turkish 'az önce' etc, caller passes language to pick correct string via Intl or manual.
  const locale = language === 'tr' ? 'tr-TR' : 'en-US'
  const justNow = i18next.t('time_just_now', {
    lng: language,
    defaultValue: language === 'tr' ? 'az önce' : 'just now'
  })
  try {
    const rtf = getRelativeTimeFormat(locale)
    if (minutes < 1) {
      // Keep short 'just now' / 'az önce' for <1m to avoid 'in 0 minutes'
      return justNow
    }
    if (minutes < 60) return rtf.format(-minutes, 'minute')
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return rtf.format(-hours, 'hour')
    const days = Math.floor(hours / 24)
    return rtf.format(-days, 'day')
  } catch {
    if (minutes < 1) return justNow
    if (minutes < 60)
      return i18next.t('time_minutes_ago', {
        lng: language,
        count: minutes,
        defaultValue: `${minutes}m ago`
      })
    const hours = Math.floor(minutes / 60)
    if (hours < 24)
      return i18next.t('time_hours_ago', {
        lng: language,
        count: hours,
        defaultValue: `${hours}h ago`
      })
    const days = Math.floor(hours / 24)
    return i18next.t('time_days_ago', {
      lng: language,
      count: days,
      defaultValue: `${days}d ago`
    })
  }
}
