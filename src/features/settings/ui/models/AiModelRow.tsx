import type { AiPlatform } from '@shared-core/types'

import { IconButton, SettingsRowIcon, WithTooltip } from '@shared/ui/components/primitives'
import { GridIcon } from '@ui/components/Icons'

import { Accordion } from '@heroui/react'
import { ChevronDown, Star } from 'lucide-react'
import { memo, type ReactNode, useEffect, useRef, useState } from 'react'

import { getAiPlatformIcon, getAiPlatformLabel } from '../shared/aiPlatformPresentation'
import SettingsToggleSwitch from '../shared/SettingsToggleSwitch'

/** Wraps every case-insensitive occurrence of `query` in a highlight mark. */
function highlightMatch(text: string, query: string): ReactNode {
  const needle = query.trim()
  if (!needle) return text
  const haystack = text.toLowerCase()
  const target = needle.toLowerCase()
  let cursor = 0
  let index = haystack.indexOf(target)
  if (index === -1) return text

  const parts: ReactNode[] = []
  let key = 0
  while (index !== -1) {
    if (index > cursor) parts.push(text.slice(cursor, index))
    parts.push(
      <mark key={key} className="text-foreground rounded-sm bg-amber-400/30">
        {text.slice(index, index + target.length)}
      </mark>
    )
    key += 1
    cursor = index + target.length
    index = haystack.indexOf(target, cursor)
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

function hostnameOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

interface AiModelRowProps {
  modelKey: string
  site: AiPlatform
  isEnabled: boolean
  isLastModel: boolean
  isFavorite: boolean
  canFavorite: boolean
  searchQuery: string
  t: (key: string) => string
  onToggle: (key: string) => void
  onToggleFavorite: (key: string) => void
  /** Accordion state for the unified platform screen. */
  isExpanded?: boolean
  onToggleExpanded?: (key: string) => void
  /** Rendered while the row is open or still playing its close animation. */
  details?: ReactNode
  /**
   * Called after the HeroUI panel has finished collapsing. The parent uses it
   * to drop the heavy details tree without cutting the closing animation.
   */
  onCloseAnimationEnd?: (key: string) => void
}

/**
 * One catalogue row.
 *
 * The row owns only what belongs to every platform at a glance: identity,
 * favourite, enablement and the disclosure. Default selection, reset and
 * custom-platform deletion live in the expanded General section, so the same
 * destructive action cannot appear twice.
 *
 * Kept memoised and fed only primitives plus stable callbacks: toggling a
 * switch changes `enabledModels`, and without this boundary every one of the
 * ~50 switches in the list re-rendered for a single row's change.
 */
const AiModelRow = memo(function AiModelRow({
  modelKey,
  site,
  isEnabled,
  isLastModel,
  isFavorite,
  canFavorite,
  searchQuery,
  t,
  onToggle,
  onToggleFavorite,
  isExpanded = false,
  onToggleExpanded,
  details,
  onCloseAnimationEnd
}: AiModelRowProps) {
  const isCustom = site.isCustom
  const hostname = hostnameOf(site.url)
  const platformLabel = getAiPlatformLabel(site, modelKey, t)
  const disclosureEnabled = Boolean(onToggleExpanded)
  const panelRef = useRef<HTMLDivElement>(null)

  // RAC/HeroUI measures the panel in a layout effect and animates it through
  // the Web Animations API. While the row is closing its details must stay in
  // the tree until those animations finish; otherwise the measured height is
  // just the empty wrapper and the panel snaps shut.
  const hasDetails = Boolean(details)
  const isExpandedRef = useRef(isExpanded)
  isExpandedRef.current = isExpanded
  const [motionRevision, setMotionRevision] = useState(0)

  // If the OS switches reduced-motion while a close transition is running,
  // the CSS transition can disappear without resolving the old animation
  // promise. Re-running the close effect from the new preference gets the
  // panel measured again and lets the no-animation path release the details.
  useEffect(() => {
    if (
      isExpanded ||
      !hasDetails ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }

    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setMotionRevision((value) => value + 1)
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    }

    query.addListener(onChange)
    return () => query.removeListener(onChange)
  }, [hasDetails, isExpanded])

  useEffect(() => {
    if (isExpanded || !hasDetails || !onCloseAnimationEnd) return

    const panel = panelRef.current
    let cancelled = false
    let wake: (() => void) | null = null
    const finishIfStillClosed = () => {
      if (cancelled || isExpandedRef.current) return
      // A transition canceled by a media/preference change never reaches RAC's
      // own `hidden` follow-up. The panel is already closed, so restore the
      // same invariant before releasing the details.
      panel?.setAttribute('hidden', 'until-found')
      onCloseAnimationEnd(modelKey)
    }

    if (!panel || typeof panel.getAnimations !== 'function') {
      finishIfStillClosed()
      return
    }

    const waitForClose = async () => {
      while (!cancelled) {
        // A canceled transition can be replaced by a fresh one (or by the
        // reopen animation). Re-read the panel each round instead of assuming
        // the first `finished` rejection explains why it ended.
        const running = panel
          .getAnimations()
          .filter(
            (animation) => animation.playState === 'running' || animation.playState === 'paused'
          )
        if (running.length === 0) break
        const settled = Promise.allSettled(running.map((animation) => animation.finished))
        // A preference change or unmount must be able to end the wait even if
        // the browser never settles the canceled transition's promise.
        const released = new Promise<void>((resolve) => {
          wake = resolve
        })
        await Promise.race([settled, released])
        wake = null
      }
      finishIfStillClosed()
    }

    void waitForClose()

    return () => {
      cancelled = true
      wake?.()
      wake = null
    }
  }, [hasDetails, isExpanded, modelKey, motionRevision, onCloseAnimationEnd])

  return (
    <Accordion.Item
      id={modelKey}
      className={`group relative overflow-hidden rounded-xl border transition-colors ${
        isEnabled ? 'border-border-secondary bg-surface-secondary' : 'border-border bg-transparent'
      } ${isLastModel ? 'opacity-80' : ''}`}
    >
      <div
        role="group"
        aria-label={platformLabel}
        className="group/row relative flex items-center justify-between gap-3 p-3"
      >
        {/* The trigger is a real button stretched over the row instead of
            wrapping the row: the favourite button and the enable switch stay
            independent controls, outside the trigger and above it. */}
        {disclosureEnabled && (
          <Accordion.Heading className="absolute inset-0 z-0 m-0">
            <Accordion.Trigger
              aria-label={`${t(isExpanded ? 'ai_platform_collapse' : 'ai_platform_expand')} — ${platformLabel}`}
              className="focus-visible:inset-ring-focus h-full w-full cursor-pointer rounded-xl focus-visible:inset-ring-2 focus-visible:outline-none"
            />
          </Accordion.Heading>
        )}

        <div className="pointer-events-none relative z-10 flex min-w-0 items-center gap-3">
          <div className="relative shrink-0">
            <SettingsRowIcon>
              {getAiPlatformIcon(site, modelKey, <GridIcon className="h-5 w-5" />)}
            </SettingsRowIcon>
          </div>

          <div className="min-w-0 space-y-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`text-ql-13 truncate font-semibold transition-colors ${
                  isEnabled ? 'text-foreground' : 'text-muted'
                }`}
              >
                {highlightMatch(platformLabel, searchQuery)}
              </span>
              {isCustom && (
                <span className="text-accent border-accent/20 bg-default text-ql-10 shrink-0 rounded-md border px-1.5 py-0.5 font-semibold uppercase">
                  {t('custom_badge')}
                </span>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span
                className={`text-ql-10 inline-flex w-fit items-center gap-1 rounded-full border px-1.5 py-0.5 font-medium transition-colors ${
                  isEnabled
                    ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
                    : 'text-muted border-border bg-default'
                }`}
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${
                    isEnabled ? 'bg-emerald-400' : 'bg-default-hover'
                  }`}
                />
                {isEnabled ? t('model_active') : t('model_inactive')}
              </span>
              {hostname && (
                <span className="text-ql-10 text-muted truncate" title={hostname}>
                  {hostname}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="pointer-events-none relative z-10 flex shrink-0 items-center gap-1.5">
          {canFavorite && (
            <WithTooltip label={t(isFavorite ? 'remove_favorite_model' : 'add_favorite_model')}>
              <IconButton
                type="button"
                size="compact"
                variant="ghost"
                aria-pressed={isFavorite}
                aria-label={`${t(isFavorite ? 'remove_favorite_model' : 'add_favorite_model')} — ${platformLabel}`}
                className={`pointer-events-auto ${isFavorite ? 'text-amber-400' : 'text-muted'}`}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  onToggleFavorite(modelKey)
                }}
              >
                <Star fill={isFavorite ? 'currentColor' : 'none'} />
              </IconButton>
            </WithTooltip>
          )}

          <SettingsToggleSwitch
            aria-label={platformLabel}
            checked={isEnabled}
            onChange={() => !isLastModel && onToggle(modelKey)}
            disabled={isLastModel}
            className="pointer-events-auto"
          />

          {disclosureEnabled && (
            <span className="pointer-events-none flex size-7 shrink-0 items-center justify-center">
              <Accordion.Indicator className="text-muted group-hover/row:text-foreground ms-0 size-4 shrink-0 transition-colors">
                <ChevronDown className="size-4" />
              </Accordion.Indicator>
            </span>
          )}
        </div>
      </div>

      {disclosureEnabled && (
        <Accordion.Panel ref={panelRef}>
          <div className="border-border mx-3 mb-3 border-t pt-3">{details}</div>
        </Accordion.Panel>
      )}
    </Accordion.Item>
  )
})

export default AiModelRow
