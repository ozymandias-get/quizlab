/**
 * Whether a packet still belongs to the round it was sent in.
 *
 * A round of packets is opened for one configuration version and one target
 * catalogue. A packet that arrives after either of them changed would write a
 * session the user no longer asked for, so the round is checked again before
 * every write. The check lives apart from the bridge so the packet path has one
 * definition of "obsolete" to answer to.
 */
import { Logger } from '../../core/logger.js'
import { type SiteSessionTargetRow, siteSessionTargetsFingerprint } from './siteSessionTargets.js'

/** The version and lifetime of a round of packets. */
export interface SiteSessionRoundMetadata {
  configVersion: number
  openedAt: number
  /**
   * The catalogue the round was opened with.
   *
   * The config version does not advance for every catalogue change — a custom
   * site added, renamed or removed keeps it — so the fingerprint is the second
   * half of the staleness check.
   */
  targetsFingerprint: string
  /**
   * When the catalogue was last compared with the current one.
   *
   * The packets of one round arrive in a burst; re-reading the catalogue for
   * every packet is measurable with many custom platforms. A short window is
   * enough to collapse the burst without accepting an old catalogue for long.
   */
  catalogueCheckedAt?: number
  /**
   * Set once a packet proved this round obsolete.
   *
   * The check is cached for a burst, but a negative result must never be
   * cached: without this flag the next packet of the same burst skipped the
   * comparison and was accepted against the stale target list.
   */
  invalidated?: boolean
}

/** How long a catalogue comparison stays valid inside one round. */
const SITE_SESSION_CATALOGUE_CACHE_MS = 1000

/**
 * How long a round may stay open.
 *
 * The extension pushes the packets of a round right after asking for the site
 * list. A round that is much older than that is a leftover — a worker that was
 * killed, a request that was stuck — and must not write against its old list.
 */
const SITE_SESSION_ROUND_MAX_AGE_MS = 2 * 60 * 1000

/**
 * Whether the round the packet belongs to is obsolete.
 *
 * An already invalidated round stays invalid: the comparison is cached for a
 * burst, but a negative result is never cached, because that let the next
 * packet inside the window be accepted against the stale target list.
 */
export async function isRoundObsolete(
  round: SiteSessionRoundMetadata,
  loadTargets: () => Promise<SiteSessionTargetRow[]>,
  configVersion: number
): Promise<boolean> {
  if (round.invalidated) {
    Logger.warn('[SiteSessionBridge] Refused a packet from an already obsolete round.')
    return true
  }

  const now = Date.now()
  const age = now - round.openedAt
  const hasVersionChanged = configVersion !== round.configVersion
  // The catalogue can change without advancing the config version (a custom
  // site added, renamed or removed), so the targets are compared as well. A
  // list that no longer matches the round is stale even when it is younger
  // than the time limit. The comparison is cached for a short window so a
  // burst of packets does not rebuild the whole catalogue for each one.
  let hasCatalogueChanged = false
  const lastCheckedAt = round.catalogueCheckedAt
  if (lastCheckedAt === undefined || now - lastCheckedAt >= SITE_SESSION_CATALOGUE_CACHE_MS) {
    const currentTargets = await loadTargets()
    hasCatalogueChanged = siteSessionTargetsFingerprint(currentTargets) !== round.targetsFingerprint
    // Only a positive result may be cached. Caching "changed" let the next
    // packet inside the window skip the comparison and be accepted against
    // the obsolete list.
    if (!hasCatalogueChanged) round.catalogueCheckedAt = now
  }
  if (age > SITE_SESSION_ROUND_MAX_AGE_MS || hasVersionChanged || hasCatalogueChanged) {
    round.invalidated = true
    Logger.warn(
      `[SiteSessionBridge] Refused a packet from an obsolete round ` +
        `(age ${age}ms, version ${round.configVersion} -> ${configVersion}, ` +
        `catalogue ${hasCatalogueChanged ? 'changed' : 'unchanged'}).`
    )
    return true
  }
  return false
}
