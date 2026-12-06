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
  setIsLayoutSwapped: (value: boolean) => void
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
      setIsLayoutSwapped: (value) => set({ isLayoutSwapped: value }),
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
       * Re-hydrates only the fields this store still owns.
       *
       * A spread of the whole persisted entry would re-hydrate removed
       * features as untyped properties nothing reads. The ambient glow
       * (`bgMode`, `bgSolidColor`) and the old dock preferences
       * (`bottomBarOpacity`, `bottomBarScale`, `bottomBarMaxIcons`) stay on
       * disk for older profiles, so the merge destructures them out instead
       * of spreading them into state. `visibleTools` and `visibleModels`
       * belonged to the floating dock and are ignored the same way.
       *
       * `theme` is the pre-HeroUI key (a single dark/light string): it is
       * discarded so it cannot shadow `themeMode`, which is the field the
       * renderer reads now.
       *
       * `themeMode` is validated because the payload comes from disk: an
       * unknown value falls back to dark instead of leaving <html> with no
       * valid theme class.
       *
       * The removed keys stay on disk until the next normal persist write.
       * Rewriting the entry during hydration would need `version`
       * + `migrate`, and `migrate` marking the state dirty makes the persist
       * middleware write back — including after `settingsSync` restores state
       * from the main process, which is a restore that must not re-persist.
       * Ignoring them achieves the same result without a write.
       */
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Record<string, unknown> | undefined
        const {
          bgMode: _bgMode,
          bgSolidColor: _bgSolidColor,
          theme: _theme,
          focusMode: _focusMode,
          bottomBarOpacity: _bottomBarOpacity,
          bottomBarScale: _bottomBarScale,
          bottomBarMaxIcons: _bottomBarMaxIcons,
          visibleTools: _visibleTools,
          visibleModels: _visibleModels,
          ...stillOwned
        } = (persisted ?? {}) as Record<string, unknown> & {
          bgMode?: unknown
          bgSolidColor?: unknown
          theme?: unknown
          focusMode?: unknown
          bottomBarOpacity?: unknown
          bottomBarScale?: unknown
          bottomBarMaxIcons?: unknown
          visibleTools?: unknown
          visibleModels?: unknown
        }
        return {
          ...currentState,
          ...stillOwned,
          themeMode: isThemeMode(stillOwned.themeMode) ? stillOwned.themeMode : 'dark'
        }
      }
    }
  )
)
