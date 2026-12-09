/**
 * Shared setup for the managed-view (aiContent) hook/controller tests.
 *
 * Only the shapes every file in this directory rebuilt by hand live here:
 * constructing a controller, collecting the URLs it navigates to, flushing
 * queued microtasks inside `act`, and the stub host element every managed
 * view mount syncs geometry from. Per-file `vi.mock` registrations stay in
 * their test files — hoisting them is what makes the mocks register before
 * the module under test loads, and each file's mock client surface is
 * deliberately different.
 */
import type { AiContentController } from '@shared-core/types/aiContent'

import { act } from '@testing-library/react'

import { createAiContentController } from '@shared/hooks/aiContent/createAiContentController'

export const makeController = (viewId = 'tab-1') =>
  createAiContentController({ viewId, source: { kind: 'ai-platform', modelId: 'chatgpt' } })

/** Collects every main-frame navigation URL the controller reports, in order. */
export function trackNavigationUrls(controller: AiContentController): string[] {
  const seen: string[] = []
  controller.subscribeEvent?.('did-navigate', (event) => seen.push(event.url))
  return seen
}

/**
 * Lets queued promise turns settle inside `act`. `turns` is the number of
 * microtask rounds to drain — suites that drive a multi-hop attach/destroy
 * round trip pass more than the default single turn.
 */
export async function flushMicrotasks(turns = 1): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve()
  })
}

export const HOST_RECT = { left: 12, top: 20, width: 300, height: 400 }

/** A stub host element reporting HOST_RECT, so geometry syncs are observable. */
export function createHostElement(): HTMLDivElement {
  return {
    getBoundingClientRect: () => ({
      ...HOST_RECT,
      right: HOST_RECT.left + HOST_RECT.width,
      bottom: HOST_RECT.top + HOST_RECT.height,
      x: HOST_RECT.left,
      y: HOST_RECT.top,
      toJSON: () => ({})
    })
  } as unknown as HTMLDivElement
}
