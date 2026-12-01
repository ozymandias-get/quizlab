import { STORAGE_KEYS } from '@shared/constants/storageKeys'
import { QUERY_KEYS } from '@shared/query/queryKeys'

/**
 * Invalidation policy for storage-backed React Query caches.
 *
 * Two layers watch localStorage: `useLocalStorage` (for the hook's own value)
 * and `settingsSync` (for cross-window writes). Both used to carry their own
 * copy of the key-to-query mapping. Keeping one implementation here means a
 * storage key that gains a dedicated query cache only has to be taught once.
 */
interface QueryInvalidator {
  // Method syntax keeps the parameter bivariant, so TanStack's generic
  // `QueryClient` and the small test doubles both satisfy it.
  invalidateQueries(filters: unknown): unknown
}

function queryKeysForStorageKey(key: string): unknown[][] {
  if (key === STORAGE_KEYS.API_CHAT_SESSIONS) {
    return [QUERY_KEYS.AI.SESSIONS as unknown as unknown[]]
  }
  // Most storage-backed queries use [storageKey] as their key.
  return [[key]]
}

export function invalidateQueriesForStorageKey(client: QueryInvalidator | null, key: string): void {
  if (!client) return
  try {
    for (const queryKey of queryKeysForStorageKey(key)) {
      client.invalidateQueries({ queryKey })
    }
    // Fallback for legacy/test query keys where the storage key is not the
    // first segment. The predicate skips the keys already handled above.
    client.invalidateQueries({
      predicate: (query: { queryKey: unknown[] }) =>
        Array.isArray(query.queryKey) &&
        query.queryKey.length > 1 &&
        query.queryKey[0] !== key &&
        (query.queryKey as unknown[]).includes(key)
    })
  } catch {
    // Storage sync must never fail because query invalidation did.
  }
}
