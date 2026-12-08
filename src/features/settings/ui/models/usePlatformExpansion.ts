import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Rapid A → B → C switches can leave more than one panel in its close
 * animation. Four is enough for the interaction to stay natural without
 * letting stale detailed trees accumulate.
 */
const MAX_EXITING_PLATFORMS = 4

/**
 * Expanded-platform state for the models list: one platform's details are
 * open at a time, while closing panels stay mounted until HeroUI reports
 * their close animation ended (bounded by `MAX_EXITING_PLATFORMS`).
 */
export function usePlatformExpansion(aiSites: Record<string, unknown>) {
  const [expandedPlatformId, setExpandedPlatformId] = useState<string | null>(null)
  const [exitingPlatformIds, setExitingPlatformIds] = useState<string[]>([])
  const expandedPlatformIdRef = useRef<string | null>(null)
  expandedPlatformIdRef.current = expandedPlatformId

  const addExitingPlatforms = useCallback((ids: string[], reopenedKey?: string) => {
    if (ids.length === 0 && !reopenedKey) return
    setExitingPlatformIds((current) => {
      // A reopened row is no longer exiting. Newly closing rows move to the
      // end, so the cap evicts the oldest animation rather than the newest.
      const next = current.filter((id) => id !== reopenedKey && !ids.includes(id))
      return [...next, ...ids].slice(-MAX_EXITING_PLATFORMS)
    })
  }, [])

  const handleToggleExpanded = useCallback(
    (key: string) => {
      const current = expandedPlatformIdRef.current

      if (current === key) {
        // Keep the heavy details mounted while HeroUI animates the panel closed.
        addExitingPlatforms([key])
        setExpandedPlatformId(null)
        return
      }

      // Opening another platform starts its close immediately, so a quick
      // switch never waits for the previous panel. Several in-flight closes are
      // allowed, bounded by MAX_EXITING_PLATFORMS.
      addExitingPlatforms(current ? [current] : [], key)
      setExpandedPlatformId(key)
    },
    [addExitingPlatforms]
  )

  const handleCloseAnimationEnd = useCallback((key: string) => {
    setExitingPlatformIds((current) => current.filter((id) => id !== key))
  }, [])

  // Deleting a custom platform must not leave its closing details or an open
  // panel pointing at a catalogue entry that no longer exists.
  useEffect(() => {
    if (expandedPlatformId && !aiSites[expandedPlatformId]) {
      setExpandedPlatformId(null)
    }
    setExitingPlatformIds((current) => {
      const present = current.filter((id) => aiSites[id])
      return present.length === current.length ? current : present
    })
  }, [aiSites, expandedPlatformId])

  return { expandedPlatformId, exitingPlatformIds, handleToggleExpanded, handleCloseAnimationEnd }
}
