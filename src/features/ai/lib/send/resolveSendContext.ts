import type { AiPlatform } from '@shared-core/types'
import type { AiContentController } from '@shared-core/types/aiContent'

import type { QueryClient } from '@tanstack/react-query'
import type { RefObject } from 'react'

import type { AiSendDiagnostics, SendTextResult } from '../../model/types'
import {
  type AiConfig,
  type ConfigCache,
  getCachedAiConfig,
  isContentUsable
} from '../aiSenderSupport'
import { nowMs, roundMs } from './sendDiagnostics'

export interface ResolvedSendContext {
  aiConfig: AiConfig
  currentUrl: string
}

/**
 * Inputs every send pipeline borrows to resolve its target context: the live
 * and scheduled contents, the platform registry entry, and the config cache.
 * Both pipelines extend this with their own send-specific fields, so the
 * context half is defined once.
 */
export interface SendContextParams {
  contentRef: RefObject<AiContentController | null>
  content: AiContentController
  scheduledContent: AiContentController
  aiRegistry: Record<string, AiPlatform> | null
  currentAI: string
  queryClient: QueryClient
  configCache: ConfigCache
}

type ResolveSendContextParams = SendContextParams

export function isSendError(
  sendContextOrError: ResolvedSendContext | SendTextResult
): sendContextOrError is SendTextResult {
  return 'success' in sendContextOrError
}

export async function resolveSendContext({
  contentRef,
  content,
  scheduledContent,
  aiRegistry,
  currentAI,
  queryClient,
  configCache
}: ResolveSendContextParams): Promise<ResolvedSendContext | SendTextResult> {
  if (!aiRegistry) {
    return { success: false, error: 'registry_not_loaded' }
  }

  if (!isContentUsable(contentRef, content, scheduledContent)) {
    return { success: false, error: 'webview_destroyed' }
  }

  const baseAiConfig = aiRegistry[currentAI]
  if (!baseAiConfig) {
    return { success: false, error: 'config_not_found' }
  }

  if (typeof content.getURL !== 'function') {
    return { success: false, error: 'webview_api_missing' }
  }

  const { config: aiConfig, regex } = await getCachedAiConfig({
    baseConfig: baseAiConfig,
    configCache,
    currentAI,
    queryClient,
    content
  })

  const currentUrl = content.getURL()
  if (!currentUrl) {
    return { success: false, error: 'webview_url_missing' }
  }

  if (regex && !regex.test(currentUrl)) {
    return { success: false, error: 'wrong_url', actualUrl: currentUrl }
  }

  return { aiConfig, currentUrl }
}

export type SendContextResolution =
  { ok: true; resolved: ResolvedSendContext } | { ok: false; result: SendTextResult }

/**
 * Resolves the send context and records the resolve stage on the diagnostics.
 *
 * Both pipelines ran the same three steps around `resolveSendContext`: measure
 * the call, copy the URL of a failed resolution into the diagnostics, and hand
 * the error result back untouched. Keeping that here means a new diagnostic
 * field is recorded once instead of in each pipeline.
 */
export async function resolveSendContextForPipeline(
  params: ResolveSendContextParams,
  diagnostics: AiSendDiagnostics
): Promise<SendContextResolution> {
  const startedAt = nowMs()
  const resolved = await resolveSendContext(params)
  diagnostics.timings.configResolveMs = roundMs(nowMs() - startedAt)
  if (isSendError(resolved)) return { ok: false, result: resolved }
  return { ok: true, resolved }
}
