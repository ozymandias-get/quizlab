/**
 * Shared Types — the curated public barrel.
 *
 * These types are used by both electron (backend) and src (frontend).
 *
 * This barrel is intentionally partial: it re-exports the cross-cutting
 * contract types consumed through `@shared-core/types`. The remaining
 * domains (`aiView`, `aiContent`, `electronApi`, `ipcContract` maps,
 * `siteSession`, `toastOverlay`, and the `system` screenshot constants) are
 * imported directly from their files, and a few types used only inside this
 * directory's contracts (`PdfStreamResult`, `PdfViewerZoomAction`,
 * `ScreenshotType`) stay internal to it. Completing the list here would only
 * re-export names nobody imports
 * through the barrel (knip reports them as unused), so the split stands.
 */

export type {
  AiPlatform,
  AiRegistry,
  AiRegistryResponse,
  ClearAiModelDataInput,
  CustomAiInput,
  CustomAiResult,
  InactivePlatforms
} from './ai.js'
export type {
  AiSelectorConfig,
  AutomationConfig,
  AutomationElementFingerprint,
  AutomationExecutionDiagnostics,
  AutomationExecutionResult,
  AutomationHostDescriptor,
  AutomationLookupStrategy,
  AutomationSelectorDiagnostics,
  ConfidenceLevel,
  SelectorHealth,
  SelectorLastRepair,
  SelectorRepairCandidate,
  SelectorRepairIntent,
  SelectorRepairKind,
  SelectorRepairReason,
  SelectorRepairState,
  SubmitMode
} from './automation.js'
export type { CacheCleanupResult } from './ipcContract.js'
export type {
  ChromeExtensionCookie,
  NativeMessagingConnectionStatus,
  NativeMessagingExtensionInfo,
  NativeMessagingExtensionInstallResult,
  NativeMessagingExtensionProfile,
  NativeMessagingProfileRemovalResult,
  NativeMessagingProfileRenameResult
} from './native-messaging.js'
export type {
  PdfActionPoint,
  PdfFile,
  PdfSelection,
  PdfSelectOptions,
  SelectionPosition
} from './pdf.js'
export type { ShellIntegrationStatus } from './shellIntegration.js'
export type { UpdateCheckResult } from './system.js'
