import type { SiteSessionView } from '@shared-core/types/siteSession'

import {
  useClearSiteSessionMutation,
  useSetSiteSessionEnabledMutation,
  useSiteSessionListQuery
} from '@platform/electron/api/useSiteSessionApi'

import { useConfirmDialog } from '@shared/hooks'
import { useToastActions } from '@shared/stores/toastStore'

import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useMitigationItems, useRiskItems } from './riskContent'
import type { SiteSessionQueryState, SiteSessionTranslate } from './types'

/** The empty list, so the rows keep the same reference between two fetches. */
const NO_VIEWS: SiteSessionView[] = []

/**
 * The state of the site sessions tab: the rows, the two mutations and the
 * extension pairing dialog that sits next to them.
 */
export function useSiteSessionsState() {
  const { t: translate } = useTranslation()
  const t: SiteSessionTranslate = useCallback(
    (key, params) => (params ? translate(key, params) : translate(key)),
    [translate]
  )
  const { showError, showSuccess, showWarning } = useToastActions()
  const sessionQuery = useSiteSessionListQuery()
  const { data } = sessionQuery
  const setEnabledMutation = useSetSiteSessionEnabledMutation()
  const clearMutation = useClearSiteSessionMutation()
  const [isPairingOpen, setIsPairingOpen] = useState(false)
  /** Sites whose last clear failed; only these are offered for a retry. */
  const [failedClearSiteIds, setFailedClearSiteIds] = useState<string[]>([])
  /** Live position of a bulk clear, so the UI can show `3/8` instead of a freeze. */
  const [clearProgress, setClearProgress] = useState<{ done: number; total: number } | null>(null)
  const [clearingSiteIds, setClearingSiteIds] = useState<string[]>([])
  const [isBulkClearing, setIsBulkClearing] = useState(false)
  // A second click on the same switch before the first request settles would
  // read the same stale `view.enabled` and send the same target state twice.
  const pendingToggleSitesRef = useRef<Set<string>>(new Set())
  const { confirm, props: confirmProps } = useConfirmDialog()

  const views = data?.views ?? NO_VIEWS
  // Cached data wins over a failed background refetch: the row it describes is
  // still the best information available, and blanking it would look like the
  // feature disappeared. Only "no data at all" separates loading from failure.
  const queryState: SiteSessionQueryState = data
    ? 'ready'
    : sessionQuery.isError
      ? 'error'
      : 'loading'
  // Confirmation dialogs resolve asynchronously; re-check against the latest
  // render's views instead of the snapshot captured before the dialog opened.
  const viewsRef = useRef(views)
  viewsRef.current = views
  const failedClearSites = views.filter((view) => failedClearSiteIds.includes(view.siteId))

  /** The service answers a refusal with a stable code the renderer can name. */
  const reportError = useCallback(
    (error?: string) => {
      showError(error ? t(`ws_error_${error}`) : t('error_unknown_error'))
    },
    [showError, t]
  )

  const onToggle = useCallback(
    (siteId: string) => {
      if (pendingToggleSitesRef.current.has(siteId)) return
      const view = viewsRef.current.find((item) => item.siteId === siteId)
      if (!view) return

      pendingToggleSitesRef.current.add(siteId)
      void setEnabledMutation
        .mutateAsync({ siteId, enabled: !view.enabled })
        .then((result) => {
          if (!result.success) reportError(result.error)
        })
        .catch(() => {
          // A thrown mutation already reported itself through the toast.
        })
        .finally(() => {
          pendingToggleSitesRef.current.delete(siteId)
        })
    },
    [reportError, setEnabledMutation]
  )

  /**
   * Clears the given sites and reports one aggregate result instead of one
   * toast per failure, so a five-site run cannot look like "nothing happened".
   */
  const clearSites = useCallback(
    async (siteIds: string[]) => {
      if (siteIds.length === 0) return

      // Sequential, not Promise.all: the user sees which site is being cleared
      // and how many remain, instead of one long opaque freeze.
      setIsBulkClearing(true)
      setClearingSiteIds([])
      setClearProgress({ done: 0, total: siteIds.length })
      const results: Array<{ siteId: string; ok: boolean }> = []
      try {
        for (let index = 0; index < siteIds.length; index += 1) {
          const siteId = siteIds[index]
          // Only the site currently being processed shows a spinner; marking
          // all of them was misleading for a sequential run.
          setClearingSiteIds([siteId])
          try {
            const result = await clearMutation.mutateAsync({ siteId })
            results.push({ siteId, ok: result.success })
          } catch {
            // A thrown mutation already surfaced its own error toast.
            results.push({ siteId, ok: false })
          }
          setClearProgress({ done: index + 1, total: siteIds.length })
        }
      } finally {
        setClearProgress(null)
        setClearingSiteIds([])
        setIsBulkClearing(false)
      }

      const failedIds = results.filter((result) => !result.ok).map((result) => result.siteId)
      const successCount = results.length - failedIds.length
      setFailedClearSiteIds(failedIds)

      if (failedIds.length === 0) {
        showSuccess(t('ws_clear_all_result_success'), undefined, {
          count: String(successCount)
        })
        return
      }

      const failedNames = viewsRef.current
        .filter((view) => failedIds.includes(view.siteId))
        .map((view) => t(view.labelKey))
        .join(', ')

      showWarning(
        successCount > 0 ? t('ws_clear_all_result_partial') : t('ws_clear_all_result_failed'),
        undefined,
        {
          success: String(successCount),
          failed: String(failedIds.length),
          sites: failedNames
        }
      )
    },
    [clearMutation, showSuccess, showWarning, t]
  )

  /**
   * Forgets the sessions the app pulled from Chrome.
   *
   * Only the sites whose import is on are cleared: the session of a site the
   * user signed into inside the app is not ours to throw away.
   */
  const onClearAll = useCallback(async () => {
    const importedViews = viewsRef.current.filter((view) => view.enabled)
    if (importedViews.length === 0) return

    const count = importedViews.length
    const hasConfirmed = await confirm({
      title: t('ws_clear_all_confirm_title'),
      description:
        count === 1
          ? t('ws_clear_all_confirm_one', { count: String(count) })
          : t('ws_clear_all_confirm_other', { count: String(count) }),
      confirmLabel: t('ws_clear_all_btn'),
      variant: 'destructive'
    })
    if (!hasConfirmed) return

    // The user may have toggled imports while the dialog was open. Clear only
    // the confirmed sites that are still enabled right now.
    const latestViews = viewsRef.current
    const stillEnabledIds = importedViews
      .map((view) => view.siteId)
      .filter((siteId) => latestViews.find((view) => view.siteId === siteId)?.enabled)
    await clearSites(stillEnabledIds)
  }, [clearSites, confirm, t])

  /**
   * Re-runs only the sites whose previous clear failed. A site whose import
   * was switched off since then is no longer ours to clear, so it is dropped
   * from the retry instead of being cleared behind the user's back.
   */
  const onRetryFailedClear = useCallback(async () => {
    const retryIds = failedClearSiteIds.filter(
      (siteId) => viewsRef.current.find((view) => view.siteId === siteId)?.enabled
    )
    setFailedClearSiteIds(retryIds)
    await clearSites(retryIds)
  }, [clearSites, failedClearSiteIds])

  const openPairing = useCallback(() => setIsPairingOpen(true), [])
  const closePairing = useCallback(() => setIsPairingOpen(false), [])

  const riskItems = useRiskItems(t)
  const mitigationItems = useMitigationItems(t)

  return {
    t,
    views,
    /** Whether the list is loading, failed, or has usable data. */
    queryState,
    /** True while a switch or a clear is on its way to the main process. */
    isBusy: isBulkClearing || setEnabledMutation.isPending || clearMutation.isPending,
    /** Whether there is a session of ours to forget. */
    canClearAll: views.some((view) => view.enabled),
    onToggle,
    onClearAll,
    onRetryFailedClear,
    failedClearSites,
    clearProgress,
    clearingSiteIds,
    confirmProps,
    riskItems,
    mitigationItems,
    pairingOpen: isPairingOpen,
    openPairing,
    closePairing
  }
}
