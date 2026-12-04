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
