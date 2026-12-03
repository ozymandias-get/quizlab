import type { ElectronApi } from '@shared-core/types/ipcContract'

import { contextBridge, ipcRenderer, webUtils } from 'electron'

import { IPC_CHANNELS } from '../../shared/constants/ipcChannels.js'
import { onEvent, typedInvoke, unwrapIpcResult } from './typedIpcPreload.js'

const electronApi: ElectronApi = {
  getAiRegistry: (forceRefresh?) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.GET_AI_REGISTRY, forceRefresh)),
  automation: {
    generateFocusScript: (config) =>
      unwrapIpcResult(
        typedInvoke(IPC_CHANNELS.GET_AUTOMATION_SCRIPTS, 'generateFocusScript', config)
      ),
    generateClickSendScript: (config) =>
      unwrapIpcResult(
        typedInvoke(IPC_CHANNELS.GET_AUTOMATION_SCRIPTS, 'generateClickSendScript', config)
      ),
    generateAutoSendScript: (config, text, submit, append, textInputMode, typingSpeed) =>
      unwrapIpcResult(
        typedInvoke(
          IPC_CHANNELS.GET_AUTOMATION_SCRIPTS,
          'generateAutoSendScript',
          config,
          text,
          submit,
          append === true,
          textInputMode,
          typingSpeed
        )
      ),
    generateValidateSelectorsScript: (config) =>
      unwrapIpcResult(
        typedInvoke(IPC_CHANNELS.GET_AUTOMATION_SCRIPTS, 'generateValidateSelectorsScript', config)
      ),
    generateWaitForSubmitReadyScript: (config, options?) =>
      unwrapIpcResult(
        typedInvoke(
          IPC_CHANNELS.GET_AUTOMATION_SCRIPTS,
          'generateWaitForSubmitReadyScript',
          config,
          options
        )
      )
  },

  selectPdf: (options?) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.SELECT_PDF, options)),
  getPdfStreamUrl: (filePath) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.GET_PDF_STREAM_URL, filePath)),
  registerPdfPath: (filePath) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.PDF_REGISTER_PATH, filePath)),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  onShellOpenPdf: (callback) =>
    onEvent(IPC_CHANNELS.OPEN_PDF_FROM_SHELL, (filePath) => callback(filePath)),
  notifyShellPdfReady: () => ipcRenderer.send(IPC_CHANNELS.SHELL_PDF_READY),
  shellIntegration: {
    getStatus: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.SHELL_INTEGRATION_STATUS)),
    install: (locale?) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.SHELL_INTEGRATION_INSTALL, locale)),
    remove: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.SHELL_INTEGRATION_REMOVE))
  },

  captureScreen: (rect?) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.CAPTURE_SCREEN, rect)),
  copyImageToClipboard: (dataUrl, scope) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.COPY_IMAGE, dataUrl, scope)),
  restoreClipboard: (scope) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.RESTORE_CLIPBOARD, scope)),
  copyTextToClipboard: (text) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.COPY_TEXT, text)),
  openExternal: (url) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.OPEN_EXTERNAL, url)),
  showPdfContextMenu: (labels) => ipcRenderer.send(IPC_CHANNELS.SHOW_PDF_CONTEXT_MENU, labels),

  onTriggerScreenshot: (callback) => onEvent(IPC_CHANNELS.TRIGGER_SCREENSHOT, callback),
  onPdfViewerZoom: (callback) => onEvent(IPC_CHANNELS.TRIGGER_PDF_VIEWER_ZOOM, callback),

  get platform() {
    return process.platform
  },
  quitApp: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.APP_QUIT)),
  onAppFlushPending: (callback) =>
    onEvent(IPC_CHANNELS.APP_FLUSH_PENDING_STATE, (requestId) => callback(requestId)),
  notifyAppFlushComplete: (saved: boolean, requestId?: number) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.APP_FLUSH_COMPLETE, saved, requestId)),

  checkForUpdates: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.CHECK_FOR_UPDATES)),
  getAppVersion: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.GET_APP_VERSION)),
  clearCache: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.CLEAR_CACHE)),
  clearAiModelData: (input) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.CLEAR_AI_MODEL_DATA, input)),
  getCacheInfo: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.CACHE_INFO)),
  deepCleanCache: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.DEEP_CLEAN_CACHE)),
  setCacheAutoClean: (enabled) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.SET_CACHE_AUTO_CLEAN, enabled)),
  smartCacheAction: (action) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.SMART_CACHE_ACTION, action)),

  saveAiConfig: (hostname, config) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.SAVE_AI_CONFIG, hostname, config)),
  getAiConfig: (hostname?) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.GET_AI_CONFIG, hostname)),
  deleteAiConfig: (hostname) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.DELETE_AI_CONFIG, hostname)),
  onAiConfigChanged: (callback) => onEvent(IPC_CHANNELS.AI_CONFIG_CHANGED, callback),
  addCustomAi: (input) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.ADD_CUSTOM_AI, input)),
  deleteCustomAi: (id) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.DELETE_CUSTOM_AI, id)),

  getAppSettings: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.GET_APP_SETTINGS)),
  saveAppSetting: (key, value) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.SAVE_APP_SETTINGS, key, value)),
  setWindowTheme: (theme) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.SET_WINDOW_THEME, theme)),

  getApiChatConfig: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.GET_API_CHAT_CONFIG)),
  saveApiChatConfig: (config) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.SAVE_API_CHAT_CONFIG, config)),
  sendApiChatRequest: (messages, selectedModel?, generalPrompt?, providerId?, requestId?) =>
    unwrapIpcResult(
      typedInvoke(
        IPC_CHANNELS.SEND_API_CHAT_REQUEST,
        messages,
        selectedModel,
        generalPrompt,
        providerId,
        requestId
      )
    ),
  fetchApiChatModels: (providerId) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.FETCH_API_CHAT_MODELS, providerId)),
  cancelApiChatRequest: (requestId?) =>
    unwrapIpcResult(typedInvoke(IPC_CHANNELS.CANCEL_API_CHAT_REQUEST, requestId)),

  siteSession: {
    list: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.SITE_SESSION_LIST)),
    setEnabled: (siteId, enabled) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.SITE_SESSION_SET_ENABLED, siteId, enabled)),
    clear: (siteId) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.SITE_SESSION_CLEAR, siteId)),
    selectExtensionProfile: (profileId) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.SITE_SESSION_SELECT_EXTENSION_PROFILE, profileId)),
    onChanged: (callback) => onEvent(IPC_CHANNELS.SITE_SESSION_CHANGED, callback)
  },

  nativeMessaging: {
    getStatus: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.NATIVE_MESSAGING_STATUS)),
    getPairingCode: () => unwrapIpcResult(typedInvoke(IPC_CHANNELS.NATIVE_MESSAGING_PAIRING_CODE)),
    installExtension: () =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.NATIVE_MESSAGING_EXTENSION_INSTALL)),
    removeProfile: (profileId) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.NATIVE_MESSAGING_REMOVE_PROFILE, profileId)),
    renameProfile: (profileId, name) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.NATIVE_MESSAGING_RENAME_PROFILE, profileId, name)),
    onExtensionConnected: (callback) =>
      onEvent(IPC_CHANNELS.NATIVE_MESSAGING_EXTENSION_CONNECTED, () => callback()),
    onExtensionDisconnected: (callback) =>
      onEvent(IPC_CHANNELS.NATIVE_MESSAGING_EXTENSION_DISCONNECTED, () => callback())
  },

  aiView: {
    attach: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_ATTACH, request)),
    detach: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_DETACH, request)),
    destroy: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_DESTROY, request)),
    reload: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_RELOAD, request)),
    loadUrl: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_LOAD_URL, request)),
    navigate: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_NAVIGATE, request)),
    getUrl: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_GET_URL, request)),
    executeScript: (request) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_EXECUTE_SCRIPT, request)),
    insertText: (request) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_INSERT_TEXT, request)),
    sendInputEvent: (request) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_SEND_INPUT_EVENT, request)),
    paste: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_PASTE, request)),
    focus: (request) => unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_VIEW_FOCUS, request)),
    discoverSelectors: (hostname, options) =>
      unwrapIpcResult(typedInvoke(IPC_CHANNELS.AI_SELECTOR_DISCOVER, hostname, options ?? null)),
    // Geometry and visibility are fire-and-forget: a resize drag emits them at
    // animation-frame rate and must never queue behind an invoke round trip.
    syncHost: (request) => ipcRenderer.send(IPC_CHANNELS.AI_VIEW_SYNC_HOST, request),
    onEvent: (callback) => onEvent(IPC_CHANNELS.AI_VIEW_EVENT, callback)
  },

  toastOverlay: {
    available: true,
    // The store stays in the main renderer; the overlay is a presentation mirror.
    sync: (state) => ipcRenderer.send(IPC_CHANNELS.TOAST_OVERLAY_SYNC, state),
    resize: (height) => ipcRenderer.send(IPC_CHANNELS.TOAST_OVERLAY_RESIZE, height),
    interaction: (paused) => ipcRenderer.send(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, paused),
    intent: (intent) => ipcRenderer.send(IPC_CHANNELS.TOAST_OVERLAY_INTENT, intent),
    requestState: () => ipcRenderer.send(IPC_CHANNELS.TOAST_OVERLAY_REQUEST_STATE),
    notifyReady: () => ipcRenderer.send(IPC_CHANNELS.TOAST_OVERLAY_READY, true),
    onState: (callback) => onEvent(IPC_CHANNELS.TOAST_OVERLAY_STATE, callback),
    onReady: (callback) => onEvent(IPC_CHANNELS.TOAST_OVERLAY_READY, callback),
    onIntent: (callback) => onEvent(IPC_CHANNELS.TOAST_OVERLAY_INTENT, callback),
    onInteraction: (callback) => onEvent(IPC_CHANNELS.TOAST_OVERLAY_INTERACTION, callback),
    onUnavailable: (callback) => onEvent(IPC_CHANNELS.TOAST_OVERLAY_UNAVAILABLE, callback)
  },

  log: (level, message, timestamp) => {
    ipcRenderer.send(IPC_CHANNELS.LOGGER_LOG, { level, message, timestamp })
  }
}

contextBridge.exposeInMainWorld('electronAPI', electronApi)
