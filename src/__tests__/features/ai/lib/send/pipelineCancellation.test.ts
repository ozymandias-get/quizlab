import type { AiContentController } from '@shared-core/types/aiContent'

import {
  cancelContentSends,
  getOrCreateCancelFlag,
  isContentCancelled,
  queueForContent
} from '@features/ai/lib/aiSenderSupport'
import { executePipelineStep } from '@features/ai/lib/send/pipelineUtils'
import type { SendTextResult } from '@features/ai/model/types'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createSendContentMock, makePipelineParams } from './sharedTestHelpers'

describe('per-content cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('cancel flag utilities', () => {
    it('isContentCancelled returns false for fresh content', () => {
      const wv = createSendContentMock({ success: true })
      expect(isContentCancelled(wv)).toBe(false)
    })

    it('cancelContentSends sets the flag for the given content', () => {
      const wv = createSendContentMock({ success: true })
      cancelContentSends(wv)
      expect(isContentCancelled(wv)).toBe(true)
    })

    it('cancellation is per-content (does not affect others)', () => {
      const wv1 = createSendContentMock({ success: true })
      const wv2 = createSendContentMock({ success: true })
      cancelContentSends(wv1)
      expect(isContentCancelled(wv1)).toBe(true)
      expect(isContentCancelled(wv2)).toBe(false)
    })

    it('getOrCreateCancelFlag reuses the same flag object across calls', () => {
      const wv = createSendContentMock({ success: true })
      const flag1 = getOrCreateCancelFlag(wv)
      const flag2 = getOrCreateCancelFlag(wv)
      expect(flag1).toBe(flag2)
      flag1.cancelled = true
      expect(getOrCreateCancelFlag(wv).cancelled).toBe(true)
    })
  })

  describe('renderer cancellation reaches the running script', () => {
    function deferred() {
      let resolve: () => void = () => undefined
      const promise = new Promise<void>((res) => {
        resolve = res
      })
      return { promise, resolve }
    }

    function expectAbortInjection(content: AiContentController) {
      expect(content.executeJavaScript).toHaveBeenCalledWith(
        expect.stringContaining('__quizlabAbortController')
      )
    }

    it('aborts an in-flight script when the user cancels', async () => {
      const content = createSendContentMock()
      const gate = deferred()
      let started = false
      const run = queueForContent(content, async () => {
        started = true
        await gate.promise
        return 'done'
      })
      await vi.waitFor(() => expect(started).toBe(true))

      cancelContentSends(content)

      expectAbortInjection(content)
      gate.resolve()
      await run
    })

    it('aborts the running script when a newer send replaces it', async () => {
      const content = createSendContentMock()
      const gate = deferred()
      let started = false
      const first = queueForContent(content, async () => {
        started = true
        await gate.promise
        return 'first'
      })
      await vi.waitFor(() => expect(started).toBe(true))

      const second = queueForContent(content, async () => 'second')

      // Yeni istek, çalışan eski scripti sayfada da durdurur; aksi halde uzun
      // bir yazım/submit beklemesi yeni gönderimle çakışabilirdi.
      expectAbortInjection(content)
      gate.resolve()
      await expect(first).resolves.toBe('first')
      await expect(second).resolves.toBe('second')
    })

    it('does not start the newer send until the old abort has finished', async () => {
      const content = createSendContentMock()
      const gate = deferred()
      const abortGate = deferred()
      content.executeJavaScript = vi.fn(() => abortGate.promise)
      let firstStarted = false
      let secondStarted = false

      const first = queueForContent(content, async () => {
        firstStarted = true
        await gate.promise
        return 'first'
      })
      await vi.waitFor(() => expect(firstStarted).toBe(true))

      const second = queueForContent(content, async () => {
        secondStarted = true
        return 'second'
      })
      expectAbortInjection(content)

      // A tamamlanmış olsa bile abort henüz sonuçlanmadıysa B başlamamalı:
      // gecikmiş abort B'nin controller'ını iptal edebilirdi.
      gate.resolve()
      await expect(first).resolves.toBe('first')
      await Promise.resolve()
      expect(secondStarted).toBe(false)

      abortGate.resolve()
      await expect(second).resolves.toBe('second')
      expect(secondStarted).toBe(true)
    })

    it('cancels a queued run whose version is superseded while it waits for an abort', async () => {
      const content = createSendContentMock()
      const aGate = deferred()
      const abortGate = deferred()
      let abortCalls = 0
      content.executeJavaScript = vi.fn(() => {
        abortCalls += 1
        return abortCalls === 1 ? abortGate.promise : Promise.resolve()
      })
      let aStarted = false
      let bStarted = false
      let cStarted = false

      const a = queueForContent(content, async () => {
        aStarted = true
        await aGate.promise
        return 'a'
      })
      await vi.waitFor(() => expect(aStarted).toBe(true))

      const b = queueForContent(content, async () => {
        bStarted = true
        return 'b'
      })
      const c = queueForContent(content, async () => {
        cStarted = true
        return 'c'
      })
      expectAbortInjection(content)

      aGate.resolve()
      await expect(a).resolves.toBe('a')
      abortGate.resolve()

      await expect(b).resolves.toEqual({
        success: false,
        error: 'cancelled',
        stage: 'not_started'
      })
      await expect(c).resolves.toBe('c')
      expect(bStarted).toBe(false)
      expect(cStarted).toBe(true)
    })

    it('cancels a queued run when the user cancels while it waits for an abort', async () => {
      const content = createSendContentMock()
      const aGate = deferred()
      const abortGate = deferred()
      content.executeJavaScript = vi.fn(() => abortGate.promise)
      let aStarted = false
      let bStarted = false

      const a = queueForContent(content, async () => {
        aStarted = true
        await aGate.promise
        return 'a'
      })
      await vi.waitFor(() => expect(aStarted).toBe(true))

      const b = queueForContent(content, async () => {
        bStarted = true
        return 'b'
      })
      cancelContentSends(content)

      aGate.resolve()
      abortGate.resolve()

      await expect(a).resolves.toBe('a')
      await expect(b).resolves.toEqual({
        success: false,
        error: 'cancelled',
        stage: 'not_started'
      })
      expect(bStarted).toBe(false)
    })

    it('waits for a navigation-style abort before starting a new send', async () => {
      const content = createSendContentMock()
      const abortGate = deferred()
      content.executeJavaScript = vi.fn(() => abortGate.promise)
      let started = false

      // Navigasyon lifecycle'ı da aynı shared koordinasyonu kullanır.
      const { requestAutomationAbort } = await import('@shared/lib/aiAutomationAbort')
      const abort = requestAutomationAbort(content)
      const run = queueForContent(content, async () => {
        started = true
        return 'done'
      })

      await Promise.resolve()
      expect(started).toBe(false)
      abortGate.resolve()
      await abort
      await expect(run).resolves.toBe('done')
      expect(started).toBe(true)
    })

    it('waits for a pending abort on the same view even through a new controller instance', async () => {
      const first = createSendContentMock() as AiContentController & { viewId?: string }
      const second = createSendContentMock() as AiContentController & { viewId?: string }
      first.viewId = 'view-focus-1'
      second.viewId = 'view-focus-1'
      const abortGate = deferred()
      first.executeJavaScript = vi.fn(() => abortGate.promise)
      let started = false

      const { requestAutomationAbort } = await import('@shared/lib/aiAutomationAbort')
      const abort = requestAutomationAbort(first)
      const run = queueForContent(second, async () => {
        started = true
        return 'done'
      })

      await Promise.resolve()
      expect(started).toBe(false)
      abortGate.resolve()
      await abort
      await expect(run).resolves.toBe('done')
      expect(started).toBe(true)
    })

    it('does not inject an abort when nothing is running yet', () => {
      const content = createSendContentMock()
      cancelContentSends(content)

      expect(content.executeJavaScript).not.toHaveBeenCalled()
      expect(isContentCancelled(content)).toBe(true)
    })
  })

  describe('executePipelineStep respects cancellation', () => {
    it('returns cancelled error before executing script when flag is set', async () => {
      const content = createSendContentMock({ success: true })
      cancelContentSends(content)

      const params = makePipelineParams({ content, scheduledContent: content })
      const result = await executePipelineStep<SendTextResult>(params)

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.error).toBe('cancelled')
        expect(result.error.diagnostics?.classification?.category).toBe('unknown')
        expect(result.error.diagnostics?.classification?.retry).toBe('never')
      }
      expect(content.executeJavaScript).not.toHaveBeenCalled()
    })

    it('newest request wins - resetting flag allows execution', async () => {
      const content = createSendContentMock({ success: true })
      const flag = getOrCreateCancelFlag(content)
      flag.cancelled = true
      expect(isContentCancelled(content)).toBe(true)

      // Caller resets for their own request
      flag.cancelled = false
      expect(isContentCancelled(content)).toBe(false)

      const params = makePipelineParams({ content, scheduledContent: content })
      const result = await executePipelineStep<SendTextResult>(params)
      expect(result.success).toBe(true)
      expect(content.executeJavaScript).toHaveBeenCalledTimes(1)
    })
  })
})
