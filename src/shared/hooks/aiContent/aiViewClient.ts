import type { AiViewEvent } from '@shared-core/types/aiView'

import { getElectronApi } from '@shared/lib/electronApi'
import { reportSuppressedError } from '@shared/lib/logger'

/**
 * Single fan-in point for managed-view events.
 *
 * Every `WebContentsView` reports through one IPC channel, so the renderer
 * keeps exactly one `ipcRenderer` subscription no matter how many tabs are
 * alive. Controllers register here and filter by their own view id and
 * generation.
 */

type Handler = (event: AiViewEvent) => void

const eventHandlers = new Set<Handler>()
let unsubscribe: (() => void) | null = null

function handleAiViewEvent(event: AiViewEvent): void {
  for (const eventHandler of eventHandlers) {
    try {
      eventHandler(event)
    } catch (error) {
      reportSuppressedError('aiView.eventHandler', { cause: error })
    }
  }
}

/**
 * Returns the managed-view IPC surface, or `null` when the bridge is
 * unavailable in browser development mode.
 */
export function getAiViewClient() {
  return getElectronApi()?.aiView ?? null
}

export function subscribeAiViewEvents(handler: Handler): () => void {
  eventHandlers.add(handler)

  if (!unsubscribe) {
    const client = getAiViewClient()
    if (!client) {
      eventHandlers.delete(handler)
      return () => eventHandlers.delete(handler)
    }
    unsubscribe = client.onEvent(handleAiViewEvent)
  }

  return () => {
    eventHandlers.delete(handler)
    if (eventHandlers.size === 0 && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }
}
