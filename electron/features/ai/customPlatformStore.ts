import type { AiPlatform } from '@shared-core/types'

import { ConfigManager } from '../../core/configManager.js'
import { getCustomPlatformsPath } from '../../core/coreHelpers.js'

export type CustomPlatformsMap = Record<string, AiPlatform>

/**
 * An entry written by a build that still let the user add plain websites.
 *
 * The field is gone from `AiPlatform`, but the stored records are not rewritten:
 * a legacy entry is hidden from every catalogue instead, so the user's file
 * stays untouched.
 */
type LegacySiteFlag = { isSite?: unknown }

let store: ConfigManager<CustomPlatformsMap> | null = null

export function isLegacySitePlatform(platform: AiPlatform): boolean {
  return (platform as LegacySiteFlag).isSite === true
}

export function filterLegacySitePlatforms(platforms: CustomPlatformsMap): CustomPlatformsMap {
  const filtered: CustomPlatformsMap = {}
  for (const [id, platform] of Object.entries(platforms)) {
    if (isLegacySitePlatform(platform)) continue
    filtered[id] = platform
  }
  return filtered
}

/**
 * Single accessor for the user-added platform store.
 *
 * `getCustomPlatformsPath()` resolves `userData`, so the store is built on first
 * use (after `app` is ready) rather than at import time. Sharing one instance
 * keeps the write-through cache coherent between the registry IPC handler and
 * the remote-site view manager.
 */
export function getCustomPlatformStore(): ConfigManager<CustomPlatformsMap> {
  store ??= new ConfigManager<CustomPlatformsMap>(getCustomPlatformsPath())
  return store
}

export async function readCustomPlatforms(shouldForce = false): Promise<CustomPlatformsMap> {
  return filterLegacySitePlatforms(await getCustomPlatformStore().read(shouldForce))
}
