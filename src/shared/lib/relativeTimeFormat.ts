/** Reuse immutable relative-time formatters per locale. */
const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>()

export function getRelativeTimeFormat(locale: string): Intl.RelativeTimeFormat {
  const cached = relativeTimeFormatters.get(locale)
  if (cached) return cached
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  relativeTimeFormatters.set(locale, formatter)
  return formatter
}
