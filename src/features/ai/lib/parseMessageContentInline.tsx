import type { ReactNode } from 'react'

import { INLINE_REGEX, isSafeUrl } from './parseMessageContentRegex'

function renderLink(key: string, href: string, label: string, fallback: string): ReactNode {
  if (!isSafeUrl(href)) return <span key={key}>{fallback}</span>
  return (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent decoration-primary/30 hover:decoration-primary/60 underline underline-offset-2 transition-colors"
    >
      {label}
    </a>
  )
}

export function formatInline(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  const regex = INLINE_REGEX
  regex.lastIndex = 0
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(<span key={`t-${lastIndex}`}>{text.slice(lastIndex, match.index)}</span>)
    }
    if (match[1]) {
      parts.push(
        <code
          key={`c-${match.index}`}
          className="text-ql-12 border-border bg-surface text-foreground rounded-md border px-1.5 py-0.5 font-mono"
        >
          {match[1].slice(1, -1)}
        </code>
      )
    } else if (match[2]) {
      parts.push(
        <strong key={`b-${match.index}`} className="text-foreground font-semibold">
          {match[2].slice(2, -2)}
        </strong>
      )
    } else if (match[3]) {
      parts.push(
        <em key={`i-${match.index}`} className="text-foreground/90 italic">
          {match[3].slice(1, -1)}
        </em>
      )
    } else if (match[4]) {
      parts.push(
        <span key={`s-${match.index}`} className="text-muted line-through">
          {match[4].slice(2, -2)}
        </span>
      )
    } else if (match[5]) {
      const isBareUrl = !match[5].includes('](')
      if (isBareUrl) {
        parts.push(renderLink(`a-${match.index}`, match[5], match[5], match[5]))
      } else {
        const urlEnd = match[5].indexOf('](')
        const linkText = match[5].slice(1, urlEnd)
        const linkUrl = match[5].slice(urlEnd + 2, -1)
        parts.push(renderLink(`a-${match.index}`, linkUrl, linkText, match[5]))
      }
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    parts.push(<span key={`t-${lastIndex}`}>{text.slice(lastIndex)}</span>)
  }

  return parts
}
