/**
 * The quarantine gate a packet passes before it may touch a session.
 *
 * A site whose rollback failed holds a session the app cannot vouch for. The
 * gate keeps automatic writes out of it until the user clears the quarantine
 * or switches the site on again, and it escalates a failed rollback into a
 * durable guard: the config flag first, then a marker file, then the switch,
 * and finally the session itself.
 *
 * The in-process set is the belt to the durable record's braces: if every
 * write fails, the current run must still refuse packets for the site.
 */
import type { Session } from 'electron'

import { Logger } from '../../core/logger.js'
import type { SiteSessionConfig, SiteSessionConfigFile } from './siteSessionConfig.js'
import { readQuarantineMarker, writeQuarantineMarker } from './siteSessionQuarantine.js'
import { isPartitionShared, type SiteSessionTargetRow } from './siteSessionTargets.js'
import { wipeSiteSession } from './siteSessionWipe.js'

/**
 * Sites quarantined in this process because their rollback failed.
 *
 * The config file is the durable record. This set is the belt to that braces:
 * if the write fails, the current run must still refuse packets for the site.
 */
const quarantinedSites = new Set<string>()

/**
 * Ends the quarantine of a site after the user cleared or re-enabled it.
 *
 * The durable flag is reset by the config; this clears the in-process guard so
 * the next packet is allowed without waiting for a restart.
 */
export function clearSiteSessionQuarantine(siteId: string): void {
  quarantinedSites.delete(siteId)
}

/**
 * Whether the site holds a session the app may not write into.
 *
 * An unreadable marker is treated as quarantine: failing open would let an
 * unverified session be overwritten exactly when the durable guard broke.
 */
export async function isSiteSessionQuarantined(
  target: SiteSessionTargetRow,
  state: Pick<SiteSessionConfigFile, 'targets'>
): Promise<boolean> {
  let isQuarantined =
    quarantinedSites.has(target.siteId) || state.targets[target.siteId]?.quarantined === true
  if (!isQuarantined) {
    isQuarantined = (await readQuarantineMarker(target.siteId)) !== 'absent'
  }
  return isQuarantined
}

/**
 * Stops automatic writes for a site whose rollback failed.
 *
 * The session may mix cookies from both sides and the app could not prove
 * otherwise. Each durable fallback below is independent of the previous one so
 * a single broken file does not remove every guard.
 */
export async function quarantineSiteAfterFailedRollback(
  config: Pick<SiteSessionConfig, 'read' | 'recordResult'> &
    Partial<Pick<SiteSessionConfig, 'quarantine' | 'setEnabled'>>,
  target: SiteSessionTargetRow,
  targets: readonly SiteSessionTargetRow[],
  targetSession: Session,
  error: string
): Promise<void> {
  quarantinedSites.add(target.siteId)
  let isDurable = false

  if (typeof config.quarantine === 'function') {
    try {
      await config.quarantine(target.siteId, error)
      isDurable = true
    } catch (writeError) {
      Logger.warn(
        `[SiteSessionBridge] The quarantine of "${target.siteId}" could not be recorded: ` +
          `${writeError instanceof Error ? writeError.message : String(writeError)}`
      )
    }
  }

  if (!isDurable) {
    // A separate marker file survives a config file that is locked or
    // corrupt, which is the case most likely to break the write above.
    isDurable = await writeQuarantineMarker(target.siteId, error)
  }

  if (!isDurable && typeof config.setEnabled === 'function') {
    // Switching the site off is a second durable way to stop the import.
    try {
      await config.setEnabled(target.siteId, false)
      isDurable = true
    } catch (disableError) {
      Logger.warn(
        `[SiteSessionBridge] The site "${target.siteId}" could not be switched off after ` +
          `a failed quarantine:`,
        disableError
      )
    }
  }

  if (!isDurable) {
    // Nothing could be recorded. The only state left that a restart reads is
    // the session itself, so remove the unverified cookies rather than let
    // them be used.
    try {
      const wipe = await wipeSiteSession(targetSession, target, {
        clearAuthCache: !isPartitionShared(target.partition, targets, target.siteId)
      })
      if (wipe.ok) {
        Logger.warn(
          `[SiteSessionBridge] The session of "${target.siteId}" was wiped after every ` +
            `quarantine write failed.`
        )
      } else {
        Logger.error(
          `[SiteSessionBridge] The session of "${target.siteId}" could only be partly ` +
            `wiped after every quarantine write failed:`,
          wipe
        )
      }
    } catch (wipeError) {
      Logger.error(
        `[SiteSessionBridge] The session of "${target.siteId}" could not be quarantined or ` +
          `wiped; automatic import may resume after a restart:`,
        wipeError
      )
    }
  }
}
