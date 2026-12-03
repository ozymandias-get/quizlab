// `shared/` imports itself with relative specifiers only — `@shared-core/*` is
// the renderer's spelling of this same tree (docs/CODING_STANDARD.md:117), and
// a cross-process module depending on a renderer alias would be resolvable
// only because the renderer tsconfigs happen to declare it.
import type { SelectorDiscoveryRequestOptions } from '../selectorDiscovery/types.js'
import type {
  AiRegistryResponse,
  ClearAiModelDataInput,
  CustomAiInput,
  CustomAiResult
} from './ai.js'
import type {
  AiViewAttachRequest,
  AiViewAttachResponse,
  AiViewEvent,
  AiViewHostRequest,
  AiViewHostSyncRequest,
  AiViewInputEventRequest,
  AiViewLoadUrlRequest,
  AiViewNavigateRequest,
  AiViewScriptRequest,
  AiViewTabRequest,
  AiViewTextRequest
} from './aiView.js'
import type { ApiChatMessage, ApiConfig } from './apiChat.js'
import type { AiSelectorConfig, AutomationConfig, TextInputMode } from './automation.js'
import type {
  NativeMessagingExtensionInfo,
  NativeMessagingExtensionInstallResult,
  NativeMessagingProfileRemovalResult,
  NativeMessagingProfileRenameResult,
  NativeMessagingProfileSelectionResult
} from './native-messaging.js'
import type { PdfSelection, PdfSelectOptions, PdfStreamResult, PdfViewerZoomAction } from './pdf.js'
import type { SiteSessionActionResult, SiteSessionListResult } from './siteSession.js'
import type { ScreenshotType, UpdateCheckResult } from './system.js'
import type { ToastOverlayIntent, ToastOverlayState } from './toastOverlay.js'

export type CacheInfoResponse = {
  breakdown: {
    chromiumCache: number
    codeCache: number
    gpuCache: number
    partitionCaches: Record<string, number>
    tempFiles: number
    total: number
  }
  lastCleanup: number | null
  lastCleanupResult: {
    filesDeleted: number
    bytesFreed: number
    errors: number
    duration: number
  } | null
  isIdle: boolean
  smart?: {
    pressureLevel: 'normal' | 'moderate' | 'warning' | 'high' | 'critical'
    pressurePercentage: number
    recommendation: {
      action: string
      reason: string
      targetPartitions: string[]
      estimatedFreeBytes: number
    }
    partitionDetails: Array<{
      key: string
      size: number
      category: 'active' | 'passive' | 'cold'
      lastActive: number | null
      ttlMs: number
    }>
    autoClean: {
      enabled: boolean
      lastAutoCleanAt: number | null
    }
  }
}

export type WaitForSubmitReadyOptions = {
  timeoutMs?: number
  settleMs?: number
  minimumWaitMs?: number
}

export interface ElectronApi {
  getAiRegistry: (forceRefresh?: boolean) => Promise<AiRegistryResponse | null>
  automation: {
    generateFocusScript: (config: AutomationConfig) => Promise<string | null>
    generateClickSendScript: (config: AutomationConfig) => Promise<string | null>
    generateAutoSendScript: (
      config: AutomationConfig,
      text: string,
      submit: boolean,
      append?: boolean,
      textInputMode?: TextInputMode,
      typingSpeed?: number
    ) => Promise<string | null>
    generateValidateSelectorsScript: (config: AutomationConfig) => Promise<string | null>
    generateWaitForSubmitReadyScript: (
      config: AutomationConfig,
      options?: WaitForSubmitReadyOptions
    ) => Promise<string | null>
  }
  selectPdf: (options?: PdfSelectOptions) => Promise<PdfSelection | null>
  getPdfStreamUrl: (filePath: string) => Promise<PdfStreamResult | null>
  registerPdfPath: (filePath: string) => Promise<PdfSelection | null>
  /**
   * Absolute path of a file dropped from the OS.
   *
   * Electron no longer exposes the non-standard `File.path`; `webUtils`
   * resolves it in the preload, which is the only place the renderer can reach.
   */
  getPathForFile: (file: File) => string
  /** Explorer sağ-tık ile açılan PDF yolu için dinleyici (Windows). */
  onShellOpenPdf: (callback: (filePath: string) => void) => () => void
  /**
   * Tells the main process that the listener above is mounted.
   *
   * The main process cannot know when React finished mounting, and a path sent
   * before that has no receiver. The handshake replaces the fixed delay as the
   * real readiness signal.
   */
  notifyShellPdfReady: () => void
  shellIntegration: {
    getStatus: () => Promise<{
      supported: boolean
      installed: boolean
      label: string | null
      exePath: string | null
    } | null>
    install: (locale?: string) => Promise<{ success: boolean; error?: string }>
    remove: () => Promise<{ success: boolean; error?: string }>
  }
  captureScreen: (rect?: {
    x: number
    y: number
    width: number
    height: number
  }) => Promise<Uint8Array | null>
  copyImageToClipboard: (dataUrl: string, scope?: string) => Promise<boolean>
  /**
   * Releases the clipboard snapshot taken by `copyImageToClipboard`.
   *
   * `scope` names the owning send transaction, so concurrent sends (two AI
   * tabs) unwind their own snapshot instead of consuming each other's. Returns
   * `false` when no snapshot existed for that scope — the caller reports the
   * failure instead of claiming the clipboard was restored. Omitted scope =
   * legacy stack behaviour.
   */
  restoreClipboard: (scope?: string) => Promise<boolean>
  copyTextToClipboard: (text: string) => Promise<boolean>
  openExternal: (url: string) => Promise<boolean>
  showPdfContextMenu: (labels: Partial<Record<string, string>>) => void
  onTriggerScreenshot: (callback: (type: ScreenshotType) => void) => () => void
  onPdfViewerZoom: (callback: (action: PdfViewerZoomAction) => void) => () => void
  platform: string
  quitApp: () => Promise<boolean>
  /** Main asks the renderer to finish pending storage writes before quitting. */
  onAppFlushPending: (callback: (requestId?: number) => void) => () => void
  notifyAppFlushComplete: (saved: boolean, requestId?: number) => Promise<boolean>
  checkForUpdates: () => Promise<UpdateCheckResult>
  getAppVersion: () => Promise<string>
  clearCache: () => Promise<boolean>
  clearAiModelData: (input: ClearAiModelDataInput) => Promise<boolean>
  getCacheInfo: () => Promise<CacheInfoResponse>
  deepCleanCache: () => Promise<boolean>
  setCacheAutoClean: (enabled: boolean) => Promise<boolean>
  smartCacheAction: (action: 'clean_cold' | 'clean_all') => Promise<boolean>
  saveAiConfig: (hostname: string, config: AiSelectorConfig) => Promise<boolean>
  getAiConfig: (
    hostname?: string
  ) => Promise<AiSelectorConfig | Record<string, AiSelectorConfig> | null>
  deleteAiConfig: (hostname: string) => Promise<boolean>
  /** Main → renderer: a stored selector config changed outside the renderer. */
  onAiConfigChanged: (callback: (hostname: string) => void) => () => void
  addCustomAi: (data: CustomAiInput) => Promise<CustomAiResult>
  deleteCustomAi: (id: string) => Promise<boolean>
  /** Read all synced app settings (localStorage mirror) from the main process store. */
  getAppSettings: () => Promise<Record<string, string> | null>
  /** Persist a single synced setting in the main process store. */
  saveAppSetting: (key: string, value: string) => Promise<boolean>
  /**
   * Keep the native window surface in step with the renderer theme: window
   * background (pre-paint/resize gaps) and the Windows caption glyph colour.
   */
  setWindowTheme: (theme: 'dark' | 'light') => Promise<boolean>
  getApiChatConfig: () => Promise<ApiConfig | null>
  saveApiChatConfig: (config: ApiConfig) => Promise<boolean>
  /** Abort one in-flight chat request by id, or every active request when omitted. */
  cancelApiChatRequest: (requestId?: string) => Promise<boolean>
  sendApiChatRequest: (
    messages: ApiChatMessage[],
    selectedModel?: string,
    generalPrompt?: string,
    providerId?: string,
    requestId?: string
  ) => Promise<ApiChatMessage | null>
  fetchApiChatModels: (providerId: string) => Promise<string[] | null>
  /**
   * Per-site Chrome session sharing: the settings list of sites that may pull
   * their login from the user's Chrome profile.
   */
  siteSession: {
    list: () => Promise<SiteSessionListResult>
    setEnabled: (siteId: string, enabled: boolean) => Promise<SiteSessionActionResult>
    clear: (siteId: string) => Promise<SiteSessionActionResult>
    selectExtensionProfile: (profileId: string) => Promise<NativeMessagingProfileSelectionResult>
    onChanged: (callback: (result: SiteSessionListResult) => void) => () => void
  }
  nativeMessaging: {
    getStatus: () => Promise<NativeMessagingExtensionInfo | null>
    /** The code the user pastes into the separately installed extension. */
    getPairingCode: () => Promise<{ code: string }>
    /**
     * Copies the extension bundled inside the app to a stable user folder and
     * returns its absolute path, so the user can load it in Chrome.
     */
    installExtension: () => Promise<NativeMessagingExtensionInstallResult>
    /**
     * Forgets one Chrome profile in the app. Removing the selected source also
     * clears the sessions imported from it.
     */
    removeProfile: (profileId: string) => Promise<NativeMessagingProfileRemovalResult>
    /**
     * Gives one profile a custom name, or clears it with an empty string.
     * The id, the permanent number and the selection do not change.
     */
    renameProfile: (profileId: string, name: string) => Promise<NativeMessagingProfileRenameResult>
    onExtensionConnected: (callback: () => void) => () => void
    onExtensionDisconnected: (callback: () => void) => () => void
  }

  /**
   * Remote site surfaces owned by the main process as `WebContentsView`s.
   *
   * Every entry point is keyed by a renderer-minted view id; the manager
   * resolves the partition, entry URL and `WebContents` from its own registry,
   * so the renderer can never address a `WebContents` it does not own.
   */
  aiView: {
    attach: (request: AiViewAttachRequest) => Promise<AiViewAttachResponse>
    detach: (request: AiViewHostRequest) => Promise<boolean>
    destroy: (request: AiViewTabRequest) => Promise<boolean>
    reload: (request: AiViewTabRequest) => Promise<boolean>
    loadUrl: (request: AiViewLoadUrlRequest) => Promise<boolean>
    navigate: (request: AiViewNavigateRequest) => Promise<boolean>
    getUrl: (request: AiViewTabRequest) => Promise<string | null>
    executeScript: (request: AiViewScriptRequest) => Promise<unknown>
    insertText: (request: AiViewTextRequest) => Promise<boolean>
    sendInputEvent: (request: AiViewInputEventRequest) => Promise<boolean>
    paste: (request: AiViewTabRequest) => Promise<boolean>
    focus: (request: AiViewTabRequest) => Promise<boolean>
    /**
     * Runs automatic Magic Selector discovery inside the managed view of a
     * host. Never writes a locator that existing verification rejects.
     */
    discoverSelectors: (
      hostname: string,
      options?: SelectorDiscoveryRequestOptions
    ) => Promise<{
      status: string
      hostname?: string
      savedFields?: Array<'input' | 'button'>
      reason?: string
    }>
    /**
     * Fire-and-forget geometry + visibility sync. Only the active host for a
     * view sends it; the main process dedupes identical rectangles and rejects
     * messages from a superseded host.
     */
    syncHost: (request: AiViewHostSyncRequest) => void
    onEvent: (callback: (event: AiViewEvent) => void) => () => void
  }

  /**
   * Native toast overlay.
   *
   * The renderer toast store remains the only source of truth. `sync` publishes
   * a presentation snapshot; the overlay only measures itself and reports the
   * user's close/action decision back. All calls are fire-and-forget so a burst
   * of toasts never queues IPC behind an invoke round trip.
   */
  toastOverlay: {
    /** False in the browser dev fallback, which has no native views. */
    available: boolean
    sync: (state: ToastOverlayState) => void
    /** Overlay side: measured content height in CSS pixels. */
    resize: (height: number) => void
    /** Overlay side: pause/resume the store queue while the pointer/focus is in the stack. */
    interaction: (paused: boolean) => void
    /** Overlay side: report a close/action decision for the store to run. */
    intent: (intent: ToastOverlayIntent) => void
    /** Overlay side: pull the latest snapshot after mounting. */
    requestState: () => void
    /**
     * Overlay side: the mirrored React tree has mounted. The main process only
     * shows the native view after this, so `did-finish-load` alone (which fires
     * before React can paint) is not treated as readiness.
     */
    notifyReady: () => void
    onState: (callback: (state: ToastOverlayState) => void) => () => void
    onReady: (callback: (ready: boolean) => void) => () => void
    onIntent: (callback: (intent: ToastOverlayIntent) => void) => () => void
    onInteraction: (callback: (paused: boolean) => void) => () => void
    onUnavailable: (callback: () => void) => () => void
  }

  /** Forward a log entry from the renderer to the main process buffer. */
  log: (level: string, message: string, timestamp: string) => void
}
