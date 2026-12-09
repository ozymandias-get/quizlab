import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { createDebouncedStorageAdapter } from './storeUtils'

type FocusMode = 'pdf' | 'ai' | null

/** Product theme. `system` follows the OS through `prefers-color-scheme`. */
export type ThemeMode = 'dark' | 'light' | 'system'

export const THEME_MODES: readonly ThemeMode[] = ['dark', 'light', 'system']

/** Runtime guard for values that reached the store from disk or localStorage. */
function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'dark' || value === 'light' || value === 'system'
}

export function resolveThemeMode(mode: ThemeMode | unknown): 'dark' | 'light' {
  // TypeScript unions do not survive a persisted JSON payload: a hand-edited or
  // corrupt value must not remove both theme classes and leave the app in the
  // light palette without a theme attribute.
  if (mode !== 'system') return mode === 'light' ? 'light' : 'dark'
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark'
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

interface AppearanceState {
  /** Colour theme. Persisted; defaults to the product's dark theme. */
  themeMode: ThemeMode
  setThemeMode: (mode: ThemeMode) => void

  selectionColor: string
  setSelectionColor: (color: string) => void
  isLayoutSwapped: boolean
  setIsLayoutSwapped: (isLayoutSwapped: boolean) => void
  toggleLayoutSwap: () => void
  // Transient focus mode (NOT persisted). When set, the matching panel
  // (PDF or AI) takes over the full screen until the user exits.
  focusMode: FocusMode
  setFocusMode: (mode: FocusMode) => void
  toggleFocusMode: (mode: Exclude<FocusMode, null>) => void
}

export const useAppearance = create<AppearanceState>()(
  persist<AppearanceState, [], [], Partial<AppearanceState>>(
    (set) => ({
      themeMode: 'dark',
      setThemeMode: (mode) => set({ themeMode: mode }),

      selectionColor: '#EAB308',
      setSelectionColor: (color) => set({ selectionColor: color }),
      isLayoutSwapped: false,
      setIsLayoutSwapped: (isLayoutSwapped) => set({ isLayoutSwapped }),
      toggleLayoutSwap: () => set((state) => ({ isLayoutSwapped: !state.isLayoutSwapped })),

      focusMode: null,
      setFocusMode: (mode) => set({ focusMode: mode }),
      toggleFocusMode: (mode) =>
        set((state) => ({ focusMode: state.focusMode === mode ? null : mode }))
    }),
    {
      name: 'appearance-storage',
      storage: createDebouncedStorageAdapter<Partial<AppearanceState>>(300),
      partialize: (state) => ({
        themeMode: state.themeMode,
        selectionColor: state.selectionColor,
        isLayoutSwapped: state.isLayoutSwapped
      }),
      /**
       * Re-hydrates only the fields this store still owns (the same three
       * `partialize` writes), never a spread of the whole persisted entry.
       *
       * Older profiles carry removed keys on disk — the ambient glow
       * (`bgMode`, `bgSolidColor`), the old dock preferences
       * (`bottomBarOpacity`, `bottomBarScale`, `bottomBarMaxIcons`,
       * `visibleTools`, `visibleModels`), the pre-HeroUI `theme` key, and the
       * transient `focusMode`. An allowlist drops all of them by construction,
       * where a denylist would re-hydrate any future removed key as an untyped
       * property nothing reads. The removed keys stay on disk until the next
       * normal persist write: rewriting the entry during hydration would need
       * `version` + `migrate`, and `migrate` marking the state dirty makes the
       * persist middleware write back — including after `settingsSync` restores
       * state from the main process, which is a restore that must not re-persist.
       *
       * Values come from disk, so they are validated: an unknown `themeMode`
       * falls back to dark instead of leaving <html> with no valid theme
       * class, and a wrong-typed `selectionColor` / `isLayoutSwapped` keeps
       * the current value.
       */
      merge: (persistedState, currentState) => {
        const persisted = persistedState as
          | { selectionColor?: unknown; isLayoutSwapped?: unknown; themeMode?: unknown }
          | undefined
          | null
        return {
          ...currentState,
          selectionColor:
            typeof persisted?.selectionColor === 'string'
              ? persisted.selectionColor
              : currentState.selectionColor,
          isLayoutSwapped:
            typeof persisted?.isLayoutSwapped === 'boolean'
              ? persisted.isLayoutSwapped
              : currentState.isLayoutSwapped,
          themeMode: isThemeMode(persisted?.themeMode) ? persisted.themeMode : 'dark'
        }
      }
    }
  )
)
