/**
 * WebPreferences for surfaces that may only render, never run privileged
 * code: no Node integration (in subframes either), sandbox and web security
 * on, no insecure content, no experimental features, no drag-drop
 * navigation, no plugins. The toast overlay view is the consumer; it
 * spreads this object and adds only its own `preload`. The hidden
 * session-storage window keeps the same values as an inline literal so the
 * static Electronegativity gate can verify context isolation on the one
 * window that loads an untrusted origin — keep the two in sync.
 *
 * The main window deliberately does NOT use it: the app renderer is trusted
 * and needs `backgroundThrottling: false` (see `window/windows.ts`).
 *
 * This module is a leaf on purpose: it imports nothing at runtime, so test
 * doubles for either consumer do not need a full Electron mock to load it.
 */
export const RESTRICTED_WEB_PREFERENCES: Electron.WebPreferences = {
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  spellcheck: false,
  navigateOnDragDrop: false,
  plugins: false
}
