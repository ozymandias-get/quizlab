import type { AiSelectorConfig, SelectorRepairIntent } from '@shared-core/types'

import { failure, success } from '../../../shared/lib/typedIpc.js'
import { APP_CONFIG } from '../../app/constants.js'
import { ConfigManager } from '../../core/configManager.js'
import { getAiConfigPath } from '../../core/coreHelpers.js'
import { hasTrustedIpcSender } from '../../core/ipcSecurity.js'
import { registerIpcHandler } from '../../core/typedIpcMain.js'
import { CONFIG_VERSION } from './aiConfigConstants.js'
import type { AiConfigMap } from './aiConfigDomain.js'
import {
  finalizeStoredConfig,
  locatorHealthPatch,
  locatorSnapshotSignature,
  mergeConfig,
  readMigratedConfigMap,
  resolveConfigForHostname,
  syncWaitForOnInputPick
} from './aiConfigDomain.js'
import { normalizeHostname, sanitizeConfig } from './aiConfigSanitize.js'

let isHandlersRegistered = false
let configManager: ConfigManager<AiConfigMap> | null = null

/**
 * The one config store the whole process writes through.
 *
 * The IPC handlers and the Chrome transfer both persist here: a second
 * `ConfigManager` on the same file would keep its own cache and could write a
 * stale snapshot over a newer pick.
 */
function getAiConfigManager(): ConfigManager<AiConfigMap> {
  if (!configManager) configManager = new ConfigManager<AiConfigMap>(getAiConfigPath())
  return configManager
}

/** Every stored config, migrated to the current shape. */
export async function readAiConfigMap(): Promise<AiConfigMap> {
  return readMigratedConfigMap(getAiConfigManager())
}

function parseRepairIntent(raw: unknown): SelectorRepairIntent | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const source = raw as Record<string, unknown>
  const isValidAction = (v: unknown): v is 'update' | 'clear' | 'promote' =>
    v === 'update' || v === 'clear' || v === 'promote'
  const intent: SelectorRepairIntent = {}
  if (isValidAction(source.input)) intent.input = source.input
  if (isValidAction(source.button)) intent.button = source.button
  if (typeof source.baseTimestamp === 'number' && Number.isFinite(source.baseTimestamp)) {
    intent.baseTimestamp = source.baseTimestamp
  }
  return intent.input || intent.button || intent.baseTimestamp !== undefined ? intent : undefined
}

function filterStaleRepairPatch(
  existing: (AiSelectorConfig & { timestamp?: number }) | undefined,
  incoming: AiSelectorConfig,
  intent?: SelectorRepairIntent
): AiSelectorConfig | null {
  const existingTs = typeof existing?.timestamp === 'number' ? existing.timestamp : 0
  const isRepairPatch = incoming.repair !== undefined || incoming.lastRepair !== undefined
  if (!isRepairPatch) return incoming

  const staleFields = new Set<'input' | 'button'>()
  const cleaned: AiSelectorConfig = { ...incoming }

  if (incoming.lastRepair) {
    if (existingTs && incoming.lastRepair.repairedAt < existingTs) {
      return null
    }
    if (
      incoming.lastRepair.inputSelector &&
      incoming.lastRepair.baseInputSelector !== undefined &&
      incoming.lastRepair.baseInputSelector !== (existing?.input ?? null)
    ) {
      staleFields.add('input')
    }
    if (
      incoming.lastRepair.buttonSelector &&
      incoming.lastRepair.baseButtonSelector !== undefined &&
      incoming.lastRepair.baseButtonSelector !== (existing?.button ?? null)
    ) {
      staleFields.add('button')
    }
  }

  if (incoming.repair !== undefined) {
    const incomingRepairObj =
      incoming.repair && typeof incoming.repair === 'object' ? incoming.repair : null
    const nextRepair: NonNullable<AiSelectorConfig['repair']> = {}
    let hasRepairBeenModified = false
    const baseTs = intent?.baseTimestamp ?? 0

    for (const field of ['input', 'button'] as const) {
      const candidate = incomingRepairObj?.[field] ?? null
      const fieldIntent = intent?.[field]
      const existingCandidate = existing?.repair?.[field] ?? null

      if (!candidate) {
        if (!existingCandidate) continue
        const isThisFieldPromoted =
          fieldIntent === 'promote' ||
          Boolean(incoming.lastRepair?.[`${field}Selector` as 'inputSelector' | 'buttonSelector'])
        if (isThisFieldPromoted && !staleFields.has(field)) {
          // Promotion intentionally clears the staged candidate.
          continue
        }
        if (fieldIntent === 'clear') {
          // Intentional clear succeeds unless this field's own candidate was
          // updated after this repair read its base snapshot. Do not use the
          // site-wide `existingTs` here, or an unrelated field update would
          // block a valid clear.
          const isNewerOnDisk = baseTs > 0 && existingCandidate.lastSeenAt > baseTs
          if (isNewerOnDisk) {
            nextRepair[field] = existingCandidate
            hasRepairBeenModified = true
          }
          continue
        }
        // Untouched field (or null snapshot from a concurrent operation on the
        // other locator): preserve existing unless this was an explicit full
        // `{ repair: null }` reset with no intent and no other fields.
        const isExplicitFullReset =
          incomingRepairObj === null &&
          !intent &&
          !incoming.lastRepair &&
          incoming.input === undefined &&
          incoming.button === undefined
        if (!isExplicitFullReset) {
          nextRepair[field] = existingCandidate
          hasRepairBeenModified = true
        }
        continue
      }

      if (intent && fieldIntent === undefined) {
        // When repairIntent is present, an unmentioned field was not touched by
        // this repair and must keep whatever is currently on disk.
        if (existingCandidate) {
          nextRepair[field] = existingCandidate
        }
        hasRepairBeenModified = true
        continue
      }

      const hasBaseMoved =
        candidate.baseSelector !== undefined &&
        candidate.baseSelector !== (existing?.[field] ?? null)
      const hasStartedBeforeLatestWrite =
        existingTs > 0 &&
        (candidate.lastSeenAt < existingTs ||
          (candidate.baseSelector === undefined && candidate.firstSeenAt < existingTs) ||
          (baseTs > 0 && existingTs > baseTs)) &&
        !existingCandidate
      const hasCounterRegressed =
        Boolean(existingCandidate) && candidate.lastSeenAt < (existingCandidate?.lastSeenAt ?? 0)
      if (
        hasBaseMoved ||
        hasStartedBeforeLatestWrite ||
        hasCounterRegressed ||
        staleFields.has(field)
      ) {
        hasRepairBeenModified = true
        if (hasBaseMoved || hasStartedBeforeLatestWrite) staleFields.add(field)
        if (
          hasCounterRegressed &&
          existingCandidate &&
          !hasBaseMoved &&
          !hasStartedBeforeLatestWrite
        ) {
          nextRepair[field] = existingCandidate
        }
        continue
      }
      nextRepair[field] = candidate
    }
    if (hasRepairBeenModified || incomingRepairObj === null) {
      cleaned.repair = nextRepair.input || nextRepair.button ? nextRepair : null
    }
  }

  if (staleFields.has('input')) {
    delete cleaned.input
    delete cleaned.inputCandidates
    // The fingerprint belongs to the element the repair verified, not to the
    // selector the user re-picked meanwhile: keeping it would pair a locator
    // with a foreign identity and the runtime would then reject it.
    delete cleaned.inputFingerprint
    if (cleaned.lastRepair) {
      const {
        inputSelector: _i,
        baseInputSelector: _bi,
        inputStrategy: _is,
        ...rest
      } = cleaned.lastRepair
      cleaned.lastRepair = rest.buttonSelector ? rest : undefined
    }
  }
  if (staleFields.has('button')) {
    delete cleaned.button
    delete cleaned.buttonCandidates
    // Same rule as the input locator: the fingerprint described the element
    // this stale repair verified, not the selector now on disk.
    delete cleaned.buttonFingerprint
    if (cleaned.lastRepair) {
      const {
        buttonSelector: _b,
        baseButtonSelector: _bb,
        buttonStrategy: _bs,
        ...rest
      } = cleaned.lastRepair
      cleaned.lastRepair = rest.inputSelector ? rest : undefined
    }
  }

  if (staleFields.size > 0) {
    if (!cleaned.repair && !cleaned.lastRepair && cleaned.health === 'needs_repick') {
      delete cleaned.health
    }
    if (!cleaned.lastRepair && cleaned.health === 'repaired') {
      delete cleaned.health
    }
    if (
      cleaned.input === undefined &&
      cleaned.button === undefined &&
      cleaned.repair === undefined &&
      cleaned.lastRepair === undefined
    ) {
      return null
    }
  }

  return cleaned
}

function hasLocatorGroup(
  config: AiSelectorConfig | Record<string, unknown> | undefined,
  field: 'input' | 'button'
): boolean {
  if (!config) return false
  const keys =
    field === 'input'
      ? ['input', 'inputCandidates', 'inputFingerprint']
      : ['button', 'buttonCandidates', 'buttonFingerprint']
  return keys.some((key) => Object.prototype.hasOwnProperty.call(config, key))
}

/**
 * Merges one patch into the stored config of a hostname.
 *
 * The same sanitize → merge → finalize path the renderer's save uses, so a
 * field-only patch (one picked locator) keeps the other field exactly as it
 * was and `health` reflects the two locators that remain.
 *
 * When no exact config exists for `normalizedHostname`, falls back to the
 * effective canonical config (`resolveConfigForHostname`) as the merge base so
 * picking one field on a subdomain does not shadow the inherited other field,
 * `waitFor`, or `submitMode`.
 *
 * The selector state that a compare-and-swap write is allowed to replace is
 * the `expectedTimestamp` / `expectedSignature` pair in `options`.
 */
export async function saveAiConfigPatch(
  hostname: string,
  config: AiSelectorConfig,
  options?: {
    pickedField?: 'input' | 'button' | 'pair'
    /**
     * Compare-and-swap guard. When set, the write is refused if the stored
     * config's timestamp no longer matches the snapshot the caller read.
     */
    expectedTimestamp?: number
    /**
     * Additional CAS guard for writes that can share a millisecond: the locator
     * state itself must still match the snapshot that produced the evidence.
     */
    expectedSignature?: string
    /**
     * Automatic discovery may leave a field it did not touch unset instead of
     * writing an explicit null, so the renderer's base/default locator is not
     * shadowed. Explicit user clears do not set this.
     */
    preserveAbsentLocators?: boolean
  }
): Promise<boolean> {
  const normalizedHostname = normalizeHostname(hostname)
  const repairIntent = parseRepairIntent(config?.repairIntent)
  const sanitizedConfig = sanitizeConfig(config)
  if (!normalizedHostname || !sanitizedConfig) return false

  const manager = getAiConfigManager()
  let isRejectedStale = false
  const hasBeenWritten = await manager.update((currentMap) => {
    const migrated = currentMap as AiConfigMap
    const exact = migrated[normalizedHostname]
    const existing = exact ?? resolveConfigForHostname(migrated, normalizedHostname) ?? undefined

    // Compare-and-swap inside the atomic update: a manual pick or another repair
    // that landed after the caller read its snapshot makes this write stale.
    if (options?.expectedTimestamp !== undefined) {
      const currentTimestamp =
        typeof (existing as (AiSelectorConfig & { timestamp?: number }) | undefined)?.timestamp ===
        'number'
          ? ((existing as AiSelectorConfig & { timestamp: number }).timestamp as number)
          : 0
      if (currentTimestamp !== options.expectedTimestamp) {
        isRejectedStale = true
        return migrated
      }
    }
    if (
      options?.expectedSignature !== undefined &&
      locatorSnapshotSignature(existing) !== options.expectedSignature
    ) {
      isRejectedStale = true
      return migrated
    }

    let effectivePatch = sanitizedConfig
    if (options?.pickedField) {
      const syncedWaitFor =
        options.pickedField === 'input' || options.pickedField === 'pair'
          ? syncWaitForOnInputPick(existing, sanitizedConfig.input)
          : undefined
      const healthPatch = locatorHealthPatch(existing, options.pickedField)
      // A picked pair normally clears old staged repair state. An automatic pair
      // is itself written as staged candidates, so its explicit `repair` block is
      // the state to persist, not something to erase.
      const shouldKeepExplicitRepair =
        options.pickedField === 'pair' && sanitizedConfig.repair !== undefined
      effectivePatch = {
        ...sanitizedConfig,
        ...(syncedWaitFor ? { waitFor: syncedWaitFor } : {}),
        ...(shouldKeepExplicitRepair ? { health: healthPatch.health } : healthPatch)
      }
    } else {
      const filtered = filterStaleRepairPatch(existing, sanitizedConfig, repairIntent)
      if (!filtered) {
        isRejectedStale = true
        return migrated
      }
      effectivePatch = filtered
    }

    const merged = mergeConfig(existing, effectivePatch)
    // A current-version config may intentionally omit a locator group to
    // inherit the platform default. A later settings save or a one-field manual
    // pick must not materialize that group as null just because its patch does
    // not mention it. An explicit null in the patch still clears the group.
    const hasInheritedAbsentInput =
      existing?.version === CONFIG_VERSION &&
      !hasLocatorGroup(existing, 'input') &&
      !hasLocatorGroup(sanitizedConfig, 'input')
    const hasInheritedAbsentButton =
      existing?.version === CONFIG_VERSION &&
      !hasLocatorGroup(existing, 'button') &&
      !hasLocatorGroup(sanitizedConfig, 'button')
    const nextConfig = finalizeStoredConfig(normalizedHostname, merged, {
      defaultHealth: existing?.version === CONFIG_VERSION ? existing?.health || 'ready' : 'ready',
      timestamp: Date.now(),
      // Automatic discovery passes this explicitly. Repair/self-healing patches
      // also must not materialize an inherited field as null; a manual pick or a
      // settings save keeps the historical explicit-null behavior only for a
      // field the user actually cleared.
      preserveAbsentLocators:
        options?.preserveAbsentLocators === true ||
        (options?.pickedField === undefined &&
          (sanitizedConfig.repair !== undefined || sanitizedConfig.lastRepair !== undefined)) ||
        hasInheritedAbsentInput ||
        hasInheritedAbsentButton
    })

    if (options?.preserveAbsentLocators) {
      const writable = nextConfig as Record<string, unknown>
      // `finalizeStoredConfig` already keeps absent groups absent; this is a
      // defensive second guard for callers that pass an explicit patch shape.
      // An explicit null is a user clear and must stay a null.
      const isInputAbsent =
        !Object.prototype.hasOwnProperty.call(merged, 'input') &&
        !Object.prototype.hasOwnProperty.call(merged, 'inputCandidates') &&
        !Object.prototype.hasOwnProperty.call(merged, 'inputFingerprint')
      if (isInputAbsent) {
        delete writable.input
        delete writable.inputCandidates
        delete writable.inputFingerprint
        // `waitFor` can be an independent, explicitly saved readiness marker.
        // Only remove it when the merged config never carried one.
        if (!Object.prototype.hasOwnProperty.call(merged, 'waitFor')) {
          delete writable.waitFor
        }
      }
      const isButtonAbsent =
        !Object.prototype.hasOwnProperty.call(merged, 'button') &&
        !Object.prototype.hasOwnProperty.call(merged, 'buttonCandidates') &&
        !Object.prototype.hasOwnProperty.call(merged, 'buttonFingerprint')
      if (isButtonAbsent) {
        delete writable.button
        delete writable.buttonCandidates
        delete writable.buttonFingerprint
      }
    }

    return {
      ...migrated,
      [normalizedHostname]: nextConfig
    } satisfies AiConfigMap
  })
  return hasBeenWritten && !isRejectedStale
}

export function registerAiConfigHandlers() {
  if (isHandlersRegistered) return
  isHandlersRegistered = true

  const { IPC_CHANNELS } = APP_CONFIG

  registerIpcHandler(
    IPC_CHANNELS.SAVE_AI_CONFIG,
    async (_event, hostname: string, config: AiSelectorConfig) =>
      success(await saveAiConfigPatch(hostname, config)),
    hasTrustedIpcSender,
    success(false)
  )

  registerIpcHandler(
    IPC_CHANNELS.GET_AI_CONFIG,
    async (_event, hostname?: string) => {
      const configMap = await readAiConfigMap()
      if (!hostname) return success(configMap)
      const resolved = resolveConfigForHostname(configMap, hostname)
      if (!resolved) return success(null)
      return success(resolved)
    },
    hasTrustedIpcSender,
    failure('unauthorized', 'Not authorized')
  )

  registerIpcHandler(
    IPC_CHANNELS.DELETE_AI_CONFIG,
    async (_event, hostname: string) => {
      const normalizedHostname = normalizeHostname(hostname)
      if (!normalizedHostname) return success(false)
      return success(await getAiConfigManager().deleteItem(normalizedHostname))
    },
    hasTrustedIpcSender,
    success(false)
  )
}
