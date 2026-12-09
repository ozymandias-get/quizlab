import type { NativeMessagingExtensionProfile } from '@shared-core/types'

import {
  useNativeMessagingStatusQuery,
  useRemoveExtensionProfileMutation,
  useRenameExtensionProfileMutation
} from '@platform/electron/api/useNativeMessagingApi'
import { useSelectExtensionProfileMutation } from '@platform/electron/api/useSiteSessionApi'

import { ConfirmDialog } from '@app/components/ui/confirm-dialog'
import { useConfirmDialog } from '@shared/hooks/useConfirmDialog'
import { useToastActions } from '@shared/stores/toastStore'
import { SettingsSection } from '@shared/ui/components/primitives'
import { SettingsIcon } from '@ui/components/Icons'

import { memo, useCallback, useRef, useState } from 'react'

import ExtensionProfileRow from './ExtensionProfileRow'

type Translate = (key: string, options?: Record<string, string>) => string

interface ExtensionProfileSelectorProps {
  t: Translate
  /** Render without a Section card when another section already groups it. */
  embedded?: boolean
}

const REMOVAL_ERRORS = new Set(['unknown_profile', 'write_failed', 'wipe_failed', 'Unauthorized'])

/**
 * The Chrome profiles the extension runs in.
 *
 * Chrome gives every profile a separate extension storage, so a user with two
 * profiles has two independent copies of the same extension. Only one of them
 * may feed the app at a time: this picker is that choice, and the bridge
 * refuses packets from every other profile.
 *
 * The list order is the permanent profile number. Removing a profile revokes
 * its id: the running extension cannot register itself again, and only an
 * explicit re-pair brings it back under the next unused number. The
 * confirmation says so.
 */
function ExtensionProfileSelector({
  t,
  embedded: isEmbedded = false
}: ExtensionProfileSelectorProps) {
  const { data } = useNativeMessagingStatusQuery()
  const selectMutation = useSelectExtensionProfileMutation()
  const removeMutation = useRemoveExtensionProfileMutation()
  const renameMutation = useRenameExtensionProfileMutation()
  const { confirm, props: confirmProps } = useConfirmDialog()
  const { showError, showSuccess, showWarning } = useToastActions()

  const profiles = data?.profiles ?? []
  const selectedProfileId = data?.selectedProfileId ?? null

  // The confirmation and the action are two awaits apart. These refs hold the
  // latest list and source, so a removal never acts on a decision the user made
  // against an older state.
  const latestProfiles = useRef(profiles)
  latestProfiles.current = profiles
  const latestSelection = useRef(selectedProfileId)
  latestSelection.current = selectedProfileId

  // One action at a time: selecting, renaming and removing all change the
  // rows, and a second click before the first request settled would use a
  // stale selection.
  const [isActionPending, setIsActionPending] = useState(false)
  const actionInFlight = useRef(false)
  const [renameTargetId, setRenameTargetId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const isProfileActionPending =
    isActionPending ||
    selectMutation.isPending ||
    removeMutation.isPending ||
    renameMutation.isPending

  const beginAction = useCallback(() => {
    if (actionInFlight.current) return false
    actionInFlight.current = true
    setIsActionPending(true)
    return true
  }, [])

  const endAction = useCallback(() => {
    actionInFlight.current = false
    setIsActionPending(false)
  }, [])

  const onSelect = useCallback(
    (profileId: string) => {
      if (!beginAction()) return
      void selectMutation
        .mutateAsync({ profileId })
        .then((result) => {
          if (!result.success) {
            showError(result.error ? t(`ws_error_${result.error}`) : t('ws_profile_select_error'))
          }
        })
        .catch(() => {
          // The mutation hook already surfaced the transport error.
        })
        .finally(endAction)
    },
    [beginAction, endAction, selectMutation, showError, t]
  )

  const onStartRename = useCallback((profile: NativeMessagingExtensionProfile) => {
    setRenameTargetId(profile.id)
    setRenameValue(profile.customName ?? '')
  }, [])

  const onCancelRename = useCallback(() => {
    setRenameTargetId(null)
    setRenameValue('')
  }, [])

  const onSaveRename = useCallback(
    (profile: NativeMessagingExtensionProfile, value: string = renameValue) => {
      if (!beginAction()) return
      const name = value.trim()
      void renameMutation
        .mutateAsync({ profileId: profile.id, name })
        .then((result) => {
          if (!result.success) {
            showError(t('ws_profile_rename_error'))
            return
          }
          setRenameTargetId(null)
          setRenameValue('')
          showSuccess(t('ws_profile_rename_success'))
        })
        .catch(() => {
          showError(t('ws_profile_rename_error'))
        })
        .finally(endAction)
    },
    [beginAction, endAction, renameMutation, renameValue, showError, showSuccess, t]
  )

  const confirmRemoval = useCallback(
    (isSourceProfile: boolean) =>
      confirm({
        title: t('ws_profile_remove_confirm_title'),
        description: isSourceProfile
          ? t('ws_profile_remove_confirm_selected')
          : t('ws_profile_remove_confirm_other'),
        confirmLabel: t('ws_profile_remove_btn'),
        variant: 'destructive'
      }),
    [confirm, t]
  )

  const onRemove = useCallback(
    async (profile: NativeMessagingExtensionProfile) => {
      if (!beginAction()) return
      try {
        let isSource = profile.id === latestSelection.current
        let hasConfirmedRemoval = await confirmRemoval(isSource)
        if (!hasConfirmedRemoval) return

        // The source can change while the dialog is open (another window, the
        // extension itself). The wipe a removal performs depends on it, so the
        // user confirms the current wording before anything is cleared.
        const latest = latestProfiles.current.find((candidate) => candidate.id === profile.id)
        if (!latest) {
          showError(t('ws_profile_remove_error'))
          return
        }
        const isNowSource = latest.id === latestSelection.current
        if (isNowSource !== isSource) {
          isSource = isNowSource
          hasConfirmedRemoval = await confirmRemoval(isSource)
          if (!hasConfirmedRemoval) return
        }

        const result = await removeMutation.mutateAsync({ profileId: profile.id })
        if (!result.success) {
          const isPartialRemoval =
            result.partial === true ||
            (result.clearedSiteIds?.length ?? 0) > 0 ||
            (result.failedSiteIds?.length ?? 0) > 0
          if (isPartialRemoval) {
            // The profile is still there and part of the sessions are gone:
            // the user has to see exactly that, not a plain failure.
            showWarning(
              result.reimportRequested
                ? t('ws_profile_remove_partial_reimport')
                : t('ws_profile_remove_partial')
            )
            return
          }
          if (result.error === 'wipe_failed') {
            showError(t('ws_profile_remove_failed'))
            return
          }
          const errorKey =
            result.error && REMOVAL_ERRORS.has(result.error)
              ? `ws_error_${result.error}`
              : 'ws_profile_remove_error'
          showError(t(errorKey))
          return
        }
        setRenameTargetId(null)
        showSuccess(t('ws_profile_remove_success'))
      } catch {
        showError(t('ws_profile_remove_error'))
      } finally {
        endAction()
      }
    },
    [beginAction, confirmRemoval, endAction, removeMutation, showError, showSuccess, showWarning, t]
  )

  if (profiles.length === 0) return null

  const content = (
    <>
      <div className="flex flex-col gap-3">
        <p className="text-ql-12 text-muted leading-relaxed">{t('ws_profile_desc')}</p>

        {selectedProfileId === null && (
          <p className="text-ql-11 text-warning bg-warning/10 border-warning/20 rounded-lg border px-3 py-2 leading-relaxed">
            {t('ws_profile_none_selected')}
          </p>
        )}

        <div className="flex flex-col gap-2" role="list">
          {profiles.map((profile, index) => (
            <ExtensionProfileRow
              key={profile.id}
              profile={profile}
              index={index}
              t={t}
              selected={profile.id === selectedProfileId}
              renaming={renameTargetId === profile.id}
              renameValue={renameValue}
              actionPending={isProfileActionPending}
              onRenameValueChange={setRenameValue}
              onStartRename={onStartRename}
              onCancelRename={onCancelRename}
              onSaveRename={onSaveRename}
              onRemove={onRemove}
              onSelect={onSelect}
            />
          ))}
        </div>

        <p className="text-ql-11 text-muted leading-relaxed">{t('ws_profile_hint')}</p>
      </div>

      <ConfirmDialog {...confirmProps} />
    </>
  )

  if (isEmbedded) return content

  return (
    <SettingsSection icon={<SettingsIcon className="h-4 w-4" />} title={t('ws_profile_title')}>
      {content}
    </SettingsSection>
  )
}

export default memo(ExtensionProfileSelector)
