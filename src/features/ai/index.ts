/**
 * AI Feature — Public API
 *
 * Everything outside `src/features/ai` must import from here (or from the
 * `./content` lazy chunk). The app shell wires the AI provider graph, so the
 * send pipeline types, the per-tab UI store and the auto-send resolver are
 * part of the public surface.
 */

export {
  MAX_ALIVE_TABS_MAX,
  MAX_ALIVE_TABS_MIN,
  SLEEP_TIMEOUT_OPTIONS,
  useAiLifecycleSettings
} from './hooks/useAiLifecycleSettings'
export { useAiSender } from './hooks/useAiSender'
export { usePrompts } from './hooks/usePrompts'
export {
  type QuickPresetItem,
  type QuickPresetKey,
  useQuickAiPresets
} from './hooks/useQuickAiPresets'
export { TYPING_SPEED_OPTIONS, useTextInputMode } from './hooks/useTextInputMode'
export { prepareImageForUpload } from './lib/imageDownscale'
export {
  createRecentAiWorkEntry,
  RECENT_AI_WORK_LIMIT,
  type RecentAiWorkEntry,
  recordRecentAiWork,
  replaceRecentAiWork
} from './lib/recentWork'
export { normalizeExecutionResult } from './lib/send/scriptExecution'
export {
  canConsumeDraftForSendResult,
  isKnownSendStage,
  isUnsafeSendStage,
  isVerifiedSubmitOutcome,
  readSendResultError,
  type SendResultLike
} from './lib/send/sendResultSemantics'
/**
 * The app-layer messaging provider measures `contentReadyMs` with the same
 * clock and rounding helpers that the send pipelines use for their own
 * diagnostics, so the recorded stages stay comparable.
 */
export { nowMs, roundMs } from './lib/send/sendDiagnostics'
export { resolveAutoSend } from './lib/sendUtils'
export type { AiSendOptions, AiSendResult, SendStage } from './model/types'
export { sendApiChatMessage } from './queries/useSendMessageMutation'
export { useChatUiStore } from './store/chatUiStore'
/**
 * Per-hostname serialization for selector config writes. Exported so the
 * manual Element Picker save path can join the same total order as the
 * self-healing repairs: a repair queued before a manual pick persists first
 * and the pick (a full config) wins; a repair queued after re-reads the
 * picked config and its staleness check drops the outdated evidence.
 */
export { enqueueSelectorRepair } from './lib/selectorRepair/repairQueue'
