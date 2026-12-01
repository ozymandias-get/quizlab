import { Logger } from '@shared/lib/logger'
import { invalidateQueriesForStorageKey } from '@shared/lib/storageQueryInvalidation'

import { QueryClientContext } from '@tanstack/react-query'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import type { SetValue } from './localStorageUtils'
import {
  getStorageItem,
  identityDeserialize,
  identitySerialize,
  INVALID_STORED_VALUE,
  isClient,
  isLocalStorageChangeEvent,
  LOCAL_STORAGE_SYNC_EVENT,
  matchesInitialShape,
  parseJsonValue,
  safeStringify,
  setStorageItem
} from './localStorageUtils'

/**
 * Base logic for all local storage hooks to avoid code duplication.
 */
function useBaseStorage<T>({
  key,
  initialValue,
  serialize,
  deserialize,
  validate
}: {
  key: string
  initialValue: T
  serialize: (val: T) => string | null
  deserialize: (raw: string) => T | typeof INVALID_STORED_VALUE
  validate?: (val: T) => boolean
}): [T, SetValue<T>] {
  const [storedValue, setStoredValue] = useState<T>(() => {
    if (!isClient) return initialValue
    try {
      const item = getStorageItem(key)
      if (item === null) return initialValue

      const parsed = deserialize(item)
      if (parsed === INVALID_STORED_VALUE) return initialValue

      if (validate && !validate(parsed)) {
        Logger.warn(`useLocalStorage: Validation failed for key "${key}". Resetting to initial.`)
        return initialValue
      }
      return parsed
    } catch (error) {
      Logger.warn(`useLocalStorage: Error reading key "${key}":`, error)
      return initialValue
    }
  })

  const storedValueRef = useRef(storedValue)
  const serializedValueRef = useRef<string | null>(serialize(storedValue))

  // `serialize`/`deserialize`/`validate` are frequently inline arrows at the
  // call site, so their identity changes on every render. Depending on them
  // would tear down and re-register the two window listeners below on every
  // render of every consumer (there are ~15 call sites, several of which are
  // re-rendered on ordinary app state changes). Reading the latest values
  // through refs keeps the listeners — and the returned setter — stable.
  const initialValueRef = useRef(initialValue)
  const deserializeRef = useRef(deserialize)
  const validateRef = useRef(validate)
  const serializeRef = useRef(serialize)

  useEffect(() => {
    initialValueRef.current = initialValue
    deserializeRef.current = deserialize
    validateRef.current = validate
    serializeRef.current = serialize
  })

  // QueryClient for single-source-of-truth invalidation, taken from React Query's
  // own context. `QueryProvider` mounts the app's singleton there, so every
  // consumer inside the app has a client; a component rendered without a provider
  // (an isolated test) simply has nothing to invalidate.
  //
  // The client used to be imported from `@app/providers/queryClient` as a
  // fallback. That made a lower-layer hook depend on the composition root, and the
  // fallback could never win inside the app anyway — the provider hands out that
  // very same singleton.
  //
  // Uses QueryClientContext directly to avoid the "rules-of-hooks" violation that
  // `try { useQueryClient() }` would trigger.
  const queryClientFromContext = useContext(
    QueryClientContext as unknown as React.Context<
      { invalidateQueries: (f: unknown) => void } | undefined
    >
  ) as { invalidateQueries: (f: unknown) => void } | undefined
  const effectiveQueryClient = queryClientFromContext ?? null

  useEffect(() => {
    storedValueRef.current = storedValue
    serializedValueRef.current = serializeRef.current(storedValue)
  }, [storedValue])

  const syncState = useCallback(
    (rawValue: string | null) => {
      if (rawValue === null) {
        setStoredValue(initialValueRef.current)
        invalidateQueriesForStorageKey(effectiveQueryClient, key)
        return
      }

      if (rawValue === serializedValueRef.current) return

      const parsed = deserializeRef.current(rawValue)
      const validate = validateRef.current
      if (parsed === INVALID_STORED_VALUE || (validate && !validate(parsed))) {
        return
      }
      setStoredValue(parsed)
      invalidateQueriesForStorageKey(effectiveQueryClient, key)
    },
    [key, effectiveQueryClient]
  )

  useEffect(() => {
    if (!isClient) return

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === key) syncState(e.newValue)
    }

    const handleLocalChange = (e: Event) => {
      if (isLocalStorageChangeEvent(e) && e.detail.key === key) {
        syncState(e.detail.value)
      }
    }

    window.addEventListener('storage', handleStorageChange)
    window.addEventListener(LOCAL_STORAGE_SYNC_EVENT, handleLocalChange)
    return () => {
      window.removeEventListener('storage', handleStorageChange)
      window.removeEventListener(LOCAL_STORAGE_SYNC_EVENT, handleLocalChange)
    }
  }, [key, syncState])

  const setValue: SetValue<T> = useCallback(
    (val) => {
      try {
        const serialize = serializeRef.current
        const validate = validateRef.current
        const valueToStore =
          typeof val === 'function' ? (val as (prev: T) => T)(storedValueRef.current) : val
        const serialized = serialize(valueToStore)

        if (validate && !validate(valueToStore)) {
          Logger.warn(`useLocalStorage: Invalid value for key "${key}":`, valueToStore)
          return
        }

        if (serialized !== null && serialized !== serializedValueRef.current) {
          storedValueRef.current = valueToStore
          serializedValueRef.current = serialized
          setStoredValue(valueToStore)
          setStorageItem(key, serialized)
        }
      } catch (error) {
        Logger.warn(`useLocalStorage: Error saving key "${key}":`, error)
      }
    },
    [key]
  )

  return [storedValue, setValue]
}

function serializeBoolean(val: boolean): string {
  return val.toString()
}

function deserializeBoolean(raw: string): boolean | typeof INVALID_STORED_VALUE {
  return raw === 'true' ? true : raw === 'false' ? false : INVALID_STORED_VALUE
}

function validateBoolean(val: boolean): boolean {
  return typeof val === 'boolean'
}

export function useLocalStorage<T>(key: string, initialValue: T): [T, SetValue<T>] {
  return useBaseStorage<T>({
    key,
    initialValue,
    serialize: safeStringify,
    deserialize: parseJsonValue,
    validate: (val) => matchesInitialShape(initialValue, val)
  })
}

export function useLocalStorageString(
  key: string,
  initialValue: string,
  validValues: string[] | null = null
): [string, SetValue<string>] {
  const validate = useCallback(
    (val: string) => {
      if (!validValues || validValues.length === 0) return true
      return validValues.includes(val)
    },
    [validValues]
  )

  const [storedValue, setValue] = useBaseStorage<string>({
    key,
    initialValue,
    serialize: identitySerialize,
    deserialize: identityDeserialize,
    validate
  })

  // Ensure current value is valid if validValues changes
  useEffect(() => {
    if (validValues && validValues.length > 0 && !validValues.includes(storedValue)) {
      const item = getStorageItem(key)
      if (item && validValues.includes(item)) {
        setValue(item)
      } else {
        setValue(initialValue)
      }
    }
  }, [validValues, key, initialValue, storedValue, setValue])

  return [storedValue, setValue]
}

export function useLocalStorageBoolean(
  key: string,
  initialValue: boolean = false
): [boolean, SetValue<boolean>, () => void] {
  const [storedValue, setValue] = useBaseStorage<boolean>({
    key,
    initialValue,
    // Module-level so the identity is stable: inline arrows here would make the
    // storage listeners re-register on every render.
    serialize: serializeBoolean,
    deserialize: deserializeBoolean,
    validate: validateBoolean
  })

  const toggle = useCallback(() => {
    setValue((prev) => !prev)
  }, [setValue])

  return [storedValue, setValue, toggle]
}
