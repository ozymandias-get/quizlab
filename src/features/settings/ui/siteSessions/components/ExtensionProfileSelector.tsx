import { SITE_SESSION_PROTOCOL_VERSION } from '@shared-core/constants/siteSessionProtocol'
import type { NativeMessagingExtensionProfile } from '@shared-core/types'

import {
  useNativeMessagingStatusQuery,
  useRemoveExtensionProfileMutation,
  useRenameExtensionProfileMutation
} from '@platform/electron/api/useNativeMessagingApi'
import { useSelectExtensionProfileMutation } from '@platform/electron/api/useSiteSessionApi'

import { ConfirmDialog } from '@app/components/ui/confirm-dialog'
import { Input } from '@app/components/ui/input'
import { useConfirmDialog } from '@shared/hooks/useConfirmDialog'
import { useToastActions } from '@shared/stores/toastStore'
import { Button, SettingsSection } from '@shared/ui/components/primitives'
import { SettingsIcon } from '@ui/components/Icons'

import { Check, Laptop, Pencil, Trash2, X } from 'lucide-react'
import { memo, useCallback, useRef, useState } from 'react'

type Translate = (key: string, options?: Record<string, string>) => string

interface ExtensionProfileSelectorProps {
  t: Translate
  /** Render without a Section card when another section already groups it. */
  embedded?: boolean
}

function isProfileOutdated(profile: NativeMessagingExtensionProfile): boolean {
  return profile.protocolVersion !== null && profile.protocolVersion < SITE_SESSION_PROTOCOL_VERSION
}

/**
 * The single readiness predicate. Text and lamp both derive from it, so an
 * outdated extension can never be described as "update required" while the dot
 * paints green.
 */
function isProfileReady(profile: NativeMessagingExtensionProfile): boolean {
  return profile.connected && profile.paired && !isProfileOutdated(profile)
}

function profileStateKey(profile: NativeMessagingExtensionProfile): string {
  if (!profile.connected) return 'ws_profile_disconnected'
  if (isProfileOutdated(profile)) return 'ws_profile_outdated'
  if (!profile.paired) return 'ws_profile_pairing'
  return 'ws_profile_connected'
}

/** The name shown for a profile: its own custom name or its permanent number. */
function profileDisplayName(
  profile: NativeMessagingExtensionProfile,
  index: number,
  t: Translate
): string {
  if (profile.customName) return profile.customName
  // A stale main process may still answer without the number while the
  // renderer is updated. Never render "undefined"; the list order is the best
  // available fallback until the app restarts with the new main process.
  const number =
    typeof profile.profileNumber === 'number' && profile.profileNumber > 0
      ? profile.profileNumber
      : index + 1
  return t('ws_profile_auto_name', { number: String(number) })
}

/**
 * One readiness signal instead of a protocol log: green means the profile can
 * be used right now, amber means connected but still pairing (or an outdated
 * extension), grey means no bridge at all.
 */
function profileLampTone(profile: NativeMessagingExtensionProfile): string {
  if (isProfileReady(profile)) {
    return 'bg-success ring-2 ring-success/25'
  }
  if (profile.connected) {
    return 'bg-warning ring-2 ring-warning/25'
  }
  return 'bg-default-hover'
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
function ExtensionProfileSelector({ t, embedded = false }: ExtensionProfileSelectorProps) {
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
  const [actionPending, setActionPending] = useState(false)
  const actionInFlight = useRef(false)
  const [renameTargetId, setRenameTargetId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const isProfileActionPending =
    actionPending ||
    selectMutation.isPending ||
    removeMutation.isPending ||
    renameMutation.isPending

  const beginAction = useCallback(() => {
    if (actionInFlight.current) return false
    actionInFlight.current = true
    setActionPending(true)
    return true
  }, [])

  const endAction = useCallback(() => {
    actionInFlight.current = false
    setActionPending(false)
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

  const onRemove = useCallback(
    async (profile: NativeMessagingExtensionProfile) => {
      if (!beginAction()) return
      try {
        let isSource = profile.id === latestSelection.current
        let confirmed = await confirm({
          title: t('ws_profile_remove_confirm_title'),
          description: isSource
            ? t('ws_profile_remove_confirm_selected')
            : t('ws_profile_remove_confirm_other'),
          confirmLabel: t('ws_profile_remove_btn'),
          variant: 'destructive'
        })
        if (!confirmed) return

        // The source can change while the dialog is open (another window, the
        // extension itself). The wipe a removal performs depends on it, so the
        // user confirms the current wording before anything is cleared.
        const latest = latestProfiles.current.find((candidate) => candidate.id === profile.id)
        if (!latest) {
          showError(t('ws_profile_remove_error'))
          return
        }
        const sourceNow = latest.id === latestSelection.current
        if (sourceNow !== isSource) {
          isSource = sourceNow
          confirmed = await confirm({
            title: t('ws_profile_remove_confirm_title'),
            description: isSource
              ? t('ws_profile_remove_confirm_selected')
              : t('ws_profile_remove_confirm_other'),
            confirmLabel: t('ws_profile_remove_btn'),
            variant: 'destructive'
          })
          if (!confirmed) return
        }

        const result = await removeMutation.mutateAsync({ profileId: profile.id })
        if (!result.success) {
          const partial =
            result.partial === true ||
            (result.clearedSiteIds?.length ?? 0) > 0 ||
            (result.failedSiteIds?.length ?? 0) > 0
          if (partial) {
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
    [beginAction, confirm, endAction, removeMutation, showError, showSuccess, showWarning, t]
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
          {profiles.map((profile, index) => {
            const selected = profile.id === selectedProfileId
            const displayName = profileDisplayName(profile, index, t)
            const renaming = renameTargetId === profile.id
            return (
              <div
                key={profile.id}
                role="listitem"
                className={`border-border flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
                  selected ? 'bg-surface-secondary border-accent/30' : 'bg-transparent'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full transition-shadow ${profileLampTone(profile)}`}
                  />
                  <Laptop className="text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {renaming ? (
                        <Input
                          size="sm"
                          value={renameValue}
                          maxLength={60}
                          aria-label={t('ws_profile_rename_label')}
                          placeholder={displayName}
                          onChange={(event) => setRenameValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') onSaveRename(profile)
                            if (event.key === 'Escape') onCancelRename()
                          }}
                          className="max-w-56"
                        />
                      ) : (
                        <span className="text-ql-13 text-foreground truncate font-semibold">
                          {displayName}
                        </span>
                      )}
                      {selected && (
                        <span className="bg-default text-accent border-accent/20 text-ql-10 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold">
                          <Check className="h-3 w-3" />
                          {t('ws_profile_selected')}
                        </span>
                      )}
                    </div>
                    <span className="text-ql-11 text-muted">{t(profileStateKey(profile))}</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {renaming ? (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => onSaveRename(profile)}
                        disabled={isProfileActionPending}
                        aria-label={t('ws_profile_rename_save')}
                        title={t('ws_profile_rename_save')}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </Button>
                      {profile.customName ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            onSaveRename(profile, '')
                          }}
                          disabled={isProfileActionPending}
                        >
                          <span className="text-ql-11">{t('ws_profile_rename_clear')}</span>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={onCancelRename}
                        disabled={isProfileActionPending}
                        aria-label={t('ws_profile_rename_cancel')}
                        title={t('ws_profile_rename_cancel')}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => onStartRename(profile)}
                        disabled={isProfileActionPending}
                        aria-label={`${t('ws_profile_rename_btn')} ${displayName}`}
                        title={t('ws_profile_rename_btn')}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => void onRemove(profile)}
                        disabled={isProfileActionPending}
                        aria-label={`${t('ws_profile_remove_btn')} ${displayName}`}
                        title={t('ws_profile_remove_btn')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant={selected ? 'outline' : 'secondary'}
                        size="xs"
                        onClick={() => onSelect(profile.id)}
                        disabled={selected || isProfileActionPending}
                        className="shrink-0"
                      >
                        <span className="text-ql-11 font-semibold">
                          {selected ? t('ws_profile_selected') : t('ws_profile_select_btn')}
                        </span>
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <p className="text-ql-11 text-muted leading-relaxed">{t('ws_profile_hint')}</p>
      </div>

      <ConfirmDialog {...confirmProps} />
    </>
  )

  if (embedded) return content

  return (
    <SettingsSection icon={<SettingsIcon className="h-4 w-4" />} title={t('ws_profile_title')}>
      {content}
    </SettingsSection>
  )
}

export default memo(ExtensionProfileSelector)
