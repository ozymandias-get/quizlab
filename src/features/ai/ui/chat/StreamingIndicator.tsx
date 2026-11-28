import { memo } from 'react'

const StreamingIndicator = memo(function StreamingIndicator() {
  return (
    <div className="flex justify-start">
      <div className="border-border bg-surface relative rounded-xl border px-4 py-3 shadow-[var(--surface-shadow)]">
        <div className="flex items-center gap-1.5">
          <span
            className="bg-muted/70 h-1.5 w-1.5 animate-bounce rounded-full"
            style={{ animationDelay: '0ms' }}
          />
          <span
            className="bg-muted/70 h-1.5 w-1.5 animate-bounce rounded-full"
            style={{ animationDelay: '150ms' }}
          />
          <span
            className="bg-muted/70 h-1.5 w-1.5 animate-bounce rounded-full"
            style={{ animationDelay: '300ms' }}
          />
          <span
            className="bg-default ml-2 h-2 w-24 rounded-full motion-safe:animate-pulse"
            aria-hidden
          />
          <span
            className="bg-default h-2 w-12 rounded-full motion-safe:animate-pulse"
            aria-hidden
          />
        </div>
      </div>
    </div>
  )
})

export default StreamingIndicator
