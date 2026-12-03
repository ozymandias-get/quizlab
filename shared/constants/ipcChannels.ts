export const IPC_CHANNELS = {
  SELECT_PDF: 'select-pdf',
  GET_PDF_STREAM_URL: 'get-pdf-stream-url',
  PDF_REGISTER_PATH: 'pdf:register-path',
  /** Main → renderer: Explorer sağ-tık ile açılan PDF yolu. */
  OPEN_PDF_FROM_SHELL: 'open-pdf-from-shell',
  /** Renderer -> main: the shell-PDF listener is mounted and can receive paths. */
  SHELL_PDF_READY: 'shell-pdf-ready',
  SHELL_INTEGRATION_STATUS: 'shell-integration-status',
  SHELL_INTEGRATION_INSTALL: 'shell-integration-install',
  SHELL_INTEGRATION_REMOVE: 'shell-integration-remove',

  CAPTURE_SCREEN: 'capture-screen',
  COPY_IMAGE: 'copy-image-to-clipboard',
  /** Restore the clipboard snapshot taken before COPY_IMAGE (after managed-view paste). */
  RESTORE_CLIPBOARD: 'restore-clipboard',
  COPY_TEXT: 'copy-text-to-clipboard',
  OPEN_EXTERNAL: 'open-external',
  SHOW_PDF_CONTEXT_MENU: 'show-pdf-context-menu',
  /** PDF viewer internal zoom (not BrowserWindow webContents zoom). */
  TRIGGER_PDF_VIEWER_ZOOM: 'trigger-pdf-viewer-zoom',
  TRIGGER_SCREENSHOT: 'trigger-screenshot',
  CHECK_FOR_UPDATES: 'check-for-updates',
  GET_APP_VERSION: 'get-app-version',
  /** Renderer -> main: sync the native window chrome with the resolved theme. */
  SET_WINDOW_THEME: 'set-window-theme',
  SAVE_AI_CONFIG: 'save-ai-config',
  GET_AI_CONFIG: 'get-ai-config',
  DELETE_AI_CONFIG: 'delete-ai-config',
  /** Main → renderer: the stored selectors of a hostname changed elsewhere. */
  AI_CONFIG_CHANGED: 'ai-config-changed',
  GET_AI_REGISTRY: 'get-ai-registry',
  GET_AUTOMATION_SCRIPTS: 'get-automation-scripts',

  // Remote site surface: main-process owned WebContentsView (AI tabs, Google Drive panel)
  AI_VIEW_ATTACH: 'ai-view-attach',
  AI_VIEW_DETACH: 'ai-view-detach',
  AI_VIEW_DESTROY: 'ai-view-destroy',
  AI_VIEW_RELOAD: 'ai-view-reload',
  AI_VIEW_LOAD_URL: 'ai-view-load-url',
  AI_VIEW_NAVIGATE: 'ai-view-navigate',
  AI_VIEW_GET_URL: 'ai-view-get-url',
  AI_VIEW_EXECUTE_SCRIPT: 'ai-view-execute-script',
  AI_VIEW_INSERT_TEXT: 'ai-view-insert-text',
  AI_VIEW_SEND_INPUT_EVENT: 'ai-view-send-input-event',
  AI_VIEW_PASTE: 'ai-view-paste',
  AI_VIEW_FOCUS: 'ai-view-focus',
  AI_SELECTOR_DISCOVER: 'ai-selector-discover',
  /** Fire-and-forget: host geometry + visibility, emitted by the single active host. */
  AI_VIEW_SYNC_HOST: 'ai-view-sync-host',
  /** Main -> renderer: lifecycle + console bridge for a managed view. */
  AI_VIEW_EVENT: 'ai-view-event',

  // Native toast overlay: a mirror of the renderer toast store, composited above
  // managed WebContentsViews. The store/queue stay authoritative.
  /** Renderer -> main: the current toast snapshot (presentation + language + theme). */
  TOAST_OVERLAY_SYNC: 'toast-overlay-sync',
  /** Overlay -> main: measured content height, so the view covers only the stack. */
  TOAST_OVERLAY_RESIZE: 'toast-overlay-resize',
  /** Overlay -> main: pointer/focus entered or left the stack, to pause timers. */
  TOAST_OVERLAY_INTERACTION: 'toast-overlay-interaction',
  /** Overlay -> main: a toast close/action decision; forwarded to the main renderer. */
  TOAST_OVERLAY_INTENT: 'toast-overlay-intent',
  /** Overlay -> main: asks for the latest snapshot after it finishes mounting. */
  TOAST_OVERLAY_REQUEST_STATE: 'toast-overlay-request-state',
  /**
   * Overlay -> main -> renderer: the mirrored React tree has mounted and can
   * paint. `false` is sent when the overlay reloads, crashes or is destroyed;
   * the renderer then keeps the DOM stack as the visible owner.
   */
  TOAST_OVERLAY_READY: 'toast-overlay-ready',
  /** Main -> overlay: the latest toast snapshot. */
  TOAST_OVERLAY_STATE: 'toast-overlay-state',
  /** Main -> renderer: the overlay could not be created; fall back to the DOM stack. */
  TOAST_OVERLAY_UNAVAILABLE: 'toast-overlay-unavailable',
  ADD_CUSTOM_AI: 'add-custom-ai',
  DELETE_CUSTOM_AI: 'delete-custom-ai',
  CLEAR_CACHE: 'clear-cache',
  CLEAR_AI_MODEL_DATA: 'clear-ai-model-data',
  CACHE_INFO: 'cache-info',
  DEEP_CLEAN_CACHE: 'deep-clean-cache',
  SET_CACHE_AUTO_CLEAN: 'set-cache-auto-clean',
  SMART_CACHE_ACTION: 'smart-cache-action',
  // Site oturumları (Chrome eklentisi ile paylaşılan oturumlar)
  SITE_SESSION_LIST: 'site-session-list',
  SITE_SESSION_SET_ENABLED: 'site-session-set-enabled',
  SITE_SESSION_CLEAR: 'site-session-clear',
  SITE_SESSION_SELECT_EXTENSION_PROFILE: 'site-session-select-extension-profile',
  /** Main → renderer: hedef listesi ve durumları değişti. */
  SITE_SESSION_CHANGED: 'site-session-changed',
  APP_QUIT: 'app-quit',
  /** Main → renderer: finish pending storage writes before the window closes. */
  APP_FLUSH_PENDING_STATE: 'app-flush-pending-state',
  /** Renderer → main: the pending writes finished (or timed out). */
  APP_FLUSH_COMPLETE: 'app-flush-complete',
  GET_API_CHAT_CONFIG: 'get-api-chat-config',
  SAVE_API_CHAT_CONFIG: 'save-api-chat-config',
  SEND_API_CHAT_REQUEST: 'send-api-chat-request',
  CANCEL_API_CHAT_REQUEST: 'cancel-api-chat-request',
  FETCH_API_CHAT_MODELS: 'fetch-api-chat-models',

  // App settings sync (renderer localStorage <-> main ConfigManager)
  GET_APP_SETTINGS: 'get-app-settings',
  SAVE_APP_SETTINGS: 'save-app-settings',

  // Native Messaging (Chrome Extension pairing)
  NATIVE_MESSAGING_STATUS: 'native-messaging-status',
  NATIVE_MESSAGING_PAIRING_CODE: 'native-messaging-pairing-code',
  NATIVE_MESSAGING_EXTENSION_INSTALL: 'native-messaging-extension-install',
  NATIVE_MESSAGING_REMOVE_PROFILE: 'native-messaging-remove-profile',
  NATIVE_MESSAGING_RENAME_PROFILE: 'native-messaging-rename-profile',
  NATIVE_MESSAGING_EXTENSION_CONNECTED: 'native-messaging-extension-connected',
  NATIVE_MESSAGING_EXTENSION_DISCONNECTED: 'native-messaging-extension-disconnected',

  // Logger (renderer → main process forwarding)
  LOGGER_LOG: 'logger:log'
} as const
