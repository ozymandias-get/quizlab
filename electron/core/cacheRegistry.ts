import { app } from 'electron'
import path from 'path'

import { GOOGLE_AI_WEB_SESSION_PARTITION } from '../../shared/constants/googleAiWebApps.js'
import { APP_CONFIG } from '../app/constants.js'
import { AI_REGISTRY, INACTIVE_PLATFORMS } from '../features/ai/aiManager.js'
import { getPartitionDirectoryName } from './partitionPaths.js'

export interface CacheRule {
  relativePath: string
  ttlMs: number | null
  /** Set for partition rules so a live guest can be skipped by the sweeper. */
  partitionKey?: string
}

/**
 * Aktivite kategorileri ve karşılık gelen TTL çarpanları.
 * Son kullanım zamanına göre partition'ların ne kadar hızlı temizleneceğini belirler.
 */
export type ActivityCategory = 'active' | 'passive' | 'cold'

const ACTIVITY_TTL: Record<ActivityCategory, number> = {
  active: APP_CONFIG.CLEANUP.CACHE_FILE_TTL_MS, // 7 gün
  passive: 2 * 24 * 60 * 60 * 1000, // 2 gün
  cold: 12 * 60 * 60 * 1000 // 12 saat
}

/** Eviction order used by both the cache report and the size-limit sweep. */
export function compareEvictionPriority(
  left: { category: ActivityCategory; size: number },
  right: { category: ActivityCategory; size: number }
): number {
  const order = { cold: 0, passive: 1, active: 2 } as const
  if (order[left.category] !== order[right.category]) {
    return order[left.category] - order[right.category]
  }
  return right.size - left.size
}

const ACTIVITY_THRESHOLDS = {
  active: 60 * 60 * 1000, // 1 saat
  passive: 24 * 60 * 60 * 1000 // 24 saat
}

/**
 * Partition aktivite takipçisi.
 * Her partition'un en son ne zaman kullanıldığını bellekte tutar.
 * Soğuk partition'ların önbelleği daha agresif temizlenir.
 */
const partitionActivity = new Map<string, number>()

/** Partition'un son kullanım zamanını günceller */
export function markPartitionActive(partitionKey: string): void {
  if (!partitionKey) return
  const normalized = partitionKey.replace(/^persist:/, '')
  if (!normalized) return
  partitionActivity.set(normalized, Date.now())
}

/** Partition'un aktivite kategorisini döndürür */
export function getActivityCategory(partitionKey: string): ActivityCategory {
  const normalized = partitionKey.replace(/^persist:/, '')
  const lastAccessed = partitionActivity.get(normalized)
  if (!lastAccessed) return 'cold' // Hiç kullanılmamış → soğuk

  const elapsed = Date.now() - lastAccessed
  if (elapsed < ACTIVITY_THRESHOLDS.active) return 'active'
  if (elapsed < ACTIVITY_THRESHOLDS.passive) return 'passive'
  return 'cold'
}

/** Partition için geçerli TTL'yi döndürür (aktiviteye göre) */
export function getEffectiveTtl(partitionKey: string): number {
  const category = getActivityCategory(partitionKey)
  return ACTIVITY_TTL[category]
}

/** Partition'un son aktivite zamanını döndürür (ms) */
export function getPartitionLastActive(partitionKey: string): number | null {
  const normalized = partitionKey.replace(/^persist:/, '')
  return partitionActivity.get(normalized) ?? null
}

/** Tüm partition aktivitelerini döndürür */
export function getAllPartitionActivities(): Record<
  string,
  { lastActive: number | null; category: ActivityCategory; ttlMs: number }
> {
  const keys = collectAllPartitionKeys()
  const result: Record<
    string,
    { lastActive: number | null; category: ActivityCategory; ttlMs: number }
  > = {}
  for (const key of keys) {
    result[key] = {
      lastActive: getPartitionLastActive(key),
      category: getActivityCategory(key),
      ttlMs: getEffectiveTtl(key)
    }
  }
  return result
}

const { SAFE_CACHE_DIRS, CACHE_FILE_TTL_MS } = APP_CONFIG.CLEANUP

function partitionCacheRules(partitionKey: string): CacheRule[] {
  // Aktivite bazlı TTL: soğuk partition'lar daha hızlı temizlenir
  const ttlMs = getEffectiveTtl(partitionKey)
  // The folder Chromium keeps the data in: the same name the cache rules of
  // the system handlers address, so the sweep and the app agree on it.
  const directory = getPartitionDirectoryName(partitionKey)
  return SAFE_CACHE_DIRS.map((dir) => ({
    relativePath: path.join('Partitions', directory, dir),
    ttlMs,
    partitionKey
  }))
}

function buildProtectedFiles(): Set<string> {
  return new Set([
    'window-state.json',
    'pdf-allowlist.json',
    'ai_custom_selectors.json',
    'ai_custom_platforms.json',
    // Legacy API chat config: the feature is gone, but the file still holds a
    // user's encrypted API keys. It is never read or rewritten again; keeping
    // it protected means a cache sweep cannot destroy it without consent.
    'api_chat_config.json',
    // The per-site import switches, and the legacy file they are migrated from.
    'site-sessions.json',
    'gemini-web-session.json'
  ])
}

function buildProtectedDirs(): Set<string> {
  return new Set(['gemini-web-profile'])
}

const protectedFiles = buildProtectedFiles()
const protectedDirs = buildProtectedDirs()

/**
 * Partition storage sub-directories that hold session/credential state and must
 * never be swept. Hoisted to module scope: `isProtectedPath` runs once per file
 * inside the delete batch loop, and allocating this Set per call produced churn
 * proportional to the number of files removed.
 */
const PROTECTED_PARTITION_STORAGE = new Set([
  'cookies',
  'localstorage',
  'indexdb',
  'databases',
  'Session Storage',
  'IndexedDB',
  'Local Storage'
])

const BASE_RULES: CacheRule[] = SAFE_CACHE_DIRS.map((dir) => ({
  relativePath: dir,
  ttlMs: CACHE_FILE_TTL_MS
}))

/** The shared Google session is not a single platform's private cache. */
const SHARED_GOOGLE_PARTITION = GOOGLE_AI_WEB_SESSION_PARTITION.replace(/^persist:/, '')

/**
 * Partition keys whose cache directories the app may sweep.
 *
 * Deliberately smaller than "every folder under Partitions": the shared Google
 * session (Gemini/AI Studio/NotebookLM live in it) and non-AI partitions such
 * as the PDF viewer are left alone even when the total budget is exceeded.
 */
function collectAllPartitionKeys(): Set<string> {
  const keys = new Set<string>()

  // 1. Varsayılan AI partition'ı (persist:ai_session)
  if (APP_CONFIG.PARTITIONS.AI) {
    keys.add(APP_CONFIG.PARTITIONS.AI.replace('persist:', ''))
  }

  // 2. Aktif AI platformları
  for (const p of Object.values(AI_REGISTRY)) {
    if (p.partition) keys.add(p.partition.replace('persist:', ''))
  }

  // 3. Pasif (kayıtlı ama aktif olmayan) platformlar
  for (const p of Object.values(INACTIVE_PLATFORMS)) {
    if (p.partition) keys.add(p.partition.replace('persist:', ''))
  }

  // 4. Dinamik (özel platform) aktif partition'lar. Only `ai_*` keys are app
  // platform partitions; a Google web-session key may also be in activity.
  for (const key of partitionActivity.keys()) {
    if (key.startsWith('ai_')) keys.add(key)
  }

  keys.delete(SHARED_GOOGLE_PARTITION)
  return keys
}

/** True when a partition's cache is owned by one app-managed AI platform. */
export function isManagedCachePartition(partitionKey: string): boolean {
  const normalized = partitionKey.replace(/^persist:/, '')
  if (!normalized || normalized === SHARED_GOOGLE_PARTITION) return false
  return collectAllPartitionKeys().has(normalized)
}

export function getCacheRules(): CacheRule[] {
  const rules = [...BASE_RULES]

  const partitions = collectAllPartitionKeys()
  for (const partitionKey of partitions) {
    rules.push(...partitionCacheRules(partitionKey))
  }

  return rules
}

export function isProtectedPath(targetPath: string, userDataPath: string): boolean {
  const normalizedTarget = path.normalize(targetPath)
  const relative = path.relative(userDataPath, normalizedTarget)

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return true
  }

  const segments = relative.split(path.sep).filter(Boolean)
  if (segments.length === 0) return true

  const fileName = segments[segments.length - 1]
  if (protectedFiles.has(fileName)) return true

  for (const protectedDir of protectedDirs) {
    if (segments.includes(protectedDir)) return true
  }

  if (segments[0] === 'Partitions' && segments.length >= 4) {
    const storageSubdir = segments[segments.length - 2]
    if (PROTECTED_PARTITION_STORAGE.has(storageSubdir)) return true
  }

  return false
}

export function isSymlinkSafe(targetPath: string): boolean {
  try {
    const normalized = path.resolve(targetPath)
    const userDataPath = path.resolve(app.getPath('userData'))
    if (!normalized.startsWith(userDataPath)) return false
    return true
  } catch {
    return false
  }
}
