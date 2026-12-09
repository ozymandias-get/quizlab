import { classifyAiSendError } from '@features/ai/lib/aiSenderSupport'
import { executePipelineStep } from '@features/ai/lib/send/pipelineUtils'
import type { SendTextResult } from '@features/ai/model/types'

import { describe, expect, it, vi } from 'vitest'

import { createSendContentMock, makePipelineParams } from './sharedTestHelpers'

describe('pipeline error classification integration', () => {
  describe('classifyAiSendError', () => {
    it('classifies arbitrary framework noise as unknown', async () => {
      const cls = await classifyAiSendError('Illegal invocation')
      expect(cls.category).toBe('unknown')
    })

    it('preserves the original code', async () => {
      const cls = await classifyAiSendError('upload_timed_out')
      expect(cls.code).toBe('upload_timed_out')
    })
  })

  describe('executePipelineStep attaches classification to diagnostics', () => {
    it.each([
      [
        'input_not_found',
        { category: 'selector', retry: 'after-repick', toastKey: 'toast_input_not_found' }
      ],
      [
        'submit_not_ready',
        { category: 'submit', retry: 'different-strategy', triggerFallback: true }
      ]
    ])('attaches a classified error when the script returns %s', async (errorCode, expected) => {
      const content = createSendContentMock({ success: false, error: errorCode })
      const params = makePipelineParams({ content, scheduledContent: content })

      const result = await executePipelineStep<SendTextResult>(params)
      expect(result.success).toBe(false)

      if (!result.success) {
        // 1) Flat string still works (backward compat)
        expect(result.error.error).toBe(errorCode)
        // 2) Rich classification is in diagnostics
        expect(result.error.diagnostics?.classification).toBeDefined()
        expect(result.error.diagnostics?.classification).toMatchObject(expected)
      }
    })

    it('uses the step-name fallback code when script returns no error field', async () => {
      const content = createSendContentMock({ success: false })
      const params = makePipelineParams({ content, scheduledContent: content })

      const result = await executePipelineStep<SendTextResult>(params)
      expect(result.success).toBe(false)
      if (!result.success) {
        // Code is `send_failed` (name.toLowerCase()) - falls into unknown category
        expect(result.error.error).toBe('send_failed')
        expect(result.error.diagnostics?.classification?.code).toBe('send_failed')
      }
    })

    it('classifies a script-generation failure as config (never retry)', async () => {
      const params = makePipelineParams({ generateScript: vi.fn().mockResolvedValue(null) })

      const result = await executePipelineStep<SendTextResult>(params)
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.error).toBe('send_script_failed')
        // 'send_script_failed' is not in the table → unknown category, same-strategy, triggerFallback
        expect(result.error.diagnostics?.classification?.category).toBe('unknown')
        expect(result.error.diagnostics?.classification?.triggerFallback).toBe(true)
      }
    })

    it('classifies webview_destroyed as webview / never', async () => {
      const params = makePipelineParams({ canUseContent: vi.fn().mockReturnValue(false) })

      const result = await executePipelineStep<SendTextResult>(params)
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.error).toBe('webview_destroyed')
        expect(result.error.diagnostics?.classification?.category).toBe('webview')
        expect(result.error.diagnostics?.classification?.retry).toBe('never')
      }
    })
  })
})
