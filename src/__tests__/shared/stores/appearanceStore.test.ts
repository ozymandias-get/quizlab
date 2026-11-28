/**
 * Tests for src/shared/stores/appearanceStore.ts
 *
 * Zustand store with persist middleware. Controls UI appearance:
 * bottom bar, selection colour, focus mode, tool/model visibility.
 */
import { resolveThemeMode, useAppearance } from '@shared/stores/appearanceStore'

import { beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  window.localStorage.clear()
  useAppearance.persist.clearStorage()
  useAppearance.setState({
    themeMode: 'dark',
    bottomBarOpacity: 0.7,
    bottomBarScale: 1.0,
    bottomBarMaxIcons: 5,
    selectionColor: '#EAB308',
    isLayoutSwapped: false,
    focusMode: null,
    visibleTools: {
      'tour-target-tool-settings': true,
      'tool-gemini-web': true,
      'tour-target-tool-swap': true,
      'tour-target-tool-pdf-focus': true,
      'tour-target-tool-ai-focus': true
    },
    visibleModels: {}
  })
})

describe('appearanceStore', () => {
  describe('bottom bar settings', () => {
    it('updates bottom bar opacity and scale', () => {
      useAppearance.getState().setBottomBarOpacity(1.0)
      expect(useAppearance.getState().bottomBarOpacity).toBe(1.0)

      useAppearance.getState().setBottomBarScale(1.5)
      expect(useAppearance.getState().bottomBarScale).toBe(1.5)
    })
  })

  describe('removed background settings', () => {
    // The ambient glow was removed with its settings. `merge` used to spread the
    // whole persisted entry over the current state, which re-hydrated `bgMode`
    // and `bgSolidColor` as untyped properties nothing reads — keeping a removed
    // feature alive in memory on every install that had ever saved them.
    beforeEach(async () => {
      // The debounced adapter's `getItem` prefers a *pending* write over what is
      // on disk (see `storeUtils`), so any `setState` left a queued write that
      // would shadow the fixture written below. Rehydrating once flushes that
      // queue and starts each case from a known-settled storage.
      await useAppearance.persist.rehydrate()
      window.localStorage.clear()
      useAppearance.persist.clearStorage()
    })

    const persistEntry = (extra: Record<string, unknown>) =>
      window.localStorage.setItem(
        'appearance-storage',
        JSON.stringify({
          state: {
            bottomBarOpacity: 0.9,
            bottomBarScale: 1.2,
            selectionColor: '#ff0000',
            isLayoutSwapped: true,
            visibleTools: {},
            visibleModels: {},
            ...extra
          },
          version: 0
        })
      )

    it('does not re-hydrate the removed background settings', async () => {
      persistEntry({ bgMode: 'ambient', bgSolidColor: '#123456' })
      await useAppearance.persist.rehydrate()

      const state = useAppearance.getState()
      expect(state).not.toHaveProperty('bgMode')
      expect(state).not.toHaveProperty('bgSolidColor')
    })

    it('does not re-hydrate the removed theme preference', async () => {
      persistEntry({ theme: 'light' })
      await useAppearance.persist.rehydrate()

      expect(useAppearance.getState()).not.toHaveProperty('theme')
    })

    it('still re-hydrates the settings that remain', async () => {
      persistEntry({ bgMode: 'solid', bgSolidColor: '#123456' })
      await useAppearance.persist.rehydrate()

      const state = useAppearance.getState()
      expect(state.bottomBarOpacity).toBe(0.9)
      expect(state.bottomBarScale).toBe(1.2)
      expect(state.selectionColor).toBe('#ff0000')
      expect(state.isLayoutSwapped).toBe(true)
    })
  })

  describe('theme mode', () => {
    /**
     * Starts each case from a settled adapter and a known fixture. Any earlier
     * `setState` leaves a debounced pending write that `getItem` prefers over
     * disk, so rehydrate once, then `clearStorage` (which also drops the pending
     * entry) before writing the payload the case wants to load.
     */
    const rehydrateWith = async (state: Record<string, unknown>) => {
      await useAppearance.persist.rehydrate()
      window.localStorage.clear()
      useAppearance.persist.clearStorage()
      window.localStorage.setItem('appearance-storage', JSON.stringify({ state, version: 0 }))
      await useAppearance.persist.rehydrate()
    }

    it('defaults to dark on a clean install', async () => {
      await rehydrateWith({})
      expect(useAppearance.getState().themeMode).toBe('dark')
    })

    it('re-hydrates each supported theme mode', async () => {
      for (const mode of ['dark', 'light', 'system'] as const) {
        await rehydrateWith({ themeMode: mode })
        expect(useAppearance.getState().themeMode).toBe(mode)
      }
    })

    it('falls back to dark for an invalid persisted value', async () => {
      await rehydrateWith({ themeMode: 'solarized' })
      expect(useAppearance.getState().themeMode).toBe('dark')
    })

    it('falls back to dark when the persisted value is missing or null', async () => {
      await rehydrateWith({ themeMode: null })
      expect(useAppearance.getState().themeMode).toBe('dark')

      await rehydrateWith({ bottomBarOpacity: 0.4 })
      expect(useAppearance.getState().themeMode).toBe('dark')
    })

    it('writes the user choice to storage on a clean unload', async () => {
      useAppearance.getState().setThemeMode('light')
      // The adapter debounces writes and flushes on beforeunload.
      window.dispatchEvent(new Event('beforeunload'))

      const raw = JSON.parse(window.localStorage.getItem('appearance-storage') ?? '{}')
      expect(raw.state.themeMode).toBe('light')
    })

    it('resolves only the three supported modes', () => {
      expect(resolveThemeMode('dark')).toBe('dark')
      expect(resolveThemeMode('light')).toBe('light')
      expect(resolveThemeMode('system')).toBe('dark')
      // Invalid persisted values must not drop both theme classes.
      expect(resolveThemeMode('solarized')).toBe('dark')
      expect(resolveThemeMode(null)).toBe('dark')
      expect(resolveThemeMode(42)).toBe('dark')
    })

    it('resolves system from the OS preference', () => {
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query: string) =>
          ({
            matches: query.includes('light'),
            media: query,
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn()
          }) as unknown as MediaQueryList
      )

      expect(resolveThemeMode('system')).toBe('light')
      vi.restoreAllMocks()
    })
  })

  describe('layout swap', () => {
    it('sets and toggles the layout swap', () => {
      useAppearance.getState().setIsLayoutSwapped(true)
      expect(useAppearance.getState().isLayoutSwapped).toBe(true)

      useAppearance.getState().toggleLayoutSwap()
      expect(useAppearance.getState().isLayoutSwapped).toBe(false)
      useAppearance.getState().toggleLayoutSwap()
      expect(useAppearance.getState().isLayoutSwapped).toBe(true)
    })
  })

  describe('focus mode', () => {
    it('sets and clears focus mode', () => {
      useAppearance.getState().setFocusMode('pdf')
      expect(useAppearance.getState().focusMode).toBe('pdf')

      useAppearance.getState().setFocusMode('ai')
      expect(useAppearance.getState().focusMode).toBe('ai')

      useAppearance.getState().setFocusMode(null)
      expect(useAppearance.getState().focusMode).toBeNull()
    })

    it('toggles focus mode on', () => {
      useAppearance.getState().toggleFocusMode('pdf')
      expect(useAppearance.getState().focusMode).toBe('pdf')
    })

    it('toggles focus mode off when same mode', () => {
      useAppearance.getState().toggleFocusMode('pdf')
      useAppearance.getState().toggleFocusMode('pdf')
      expect(useAppearance.getState().focusMode).toBeNull()
    })
  })

  describe('tool visibility', () => {
    it('hides and re-shows a tool', () => {
      useAppearance.getState().setVisibleTool('tour-target-tool-settings', false)
      expect(useAppearance.getState().visibleTools['tour-target-tool-settings']).toBe(false)

      useAppearance.getState().setVisibleTool('tour-target-tool-settings', true)
      expect(useAppearance.getState().visibleTools['tour-target-tool-settings']).toBe(true)
    })
  })

  describe('model visibility', () => {
    it('sets and clears a model visibility', () => {
      useAppearance.getState().setVisibleModel('gemini', true)
      expect(useAppearance.getState().visibleModels['gemini']).toBe(true)

      useAppearance.getState().setVisibleModel('gemini', false)
      expect(useAppearance.getState().visibleModels['gemini']).toBe(false)
    })
  })

  describe('bottom bar max icons', () => {
    it('updates within allowed range 1 to 50', () => {
      useAppearance.getState().setBottomBarMaxIcons(15)
      expect(useAppearance.getState().bottomBarMaxIcons).toBe(15)

      useAppearance.getState().setBottomBarMaxIcons(0)
      expect(useAppearance.getState().bottomBarMaxIcons).toBe(1)

      useAppearance.getState().setBottomBarMaxIcons(99)
      expect(useAppearance.getState().bottomBarMaxIcons).toBe(50)
    })
  })
})
