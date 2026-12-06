/**
 * Tests for src/shared/lib/errorUtils.ts and logger.ts.
 *
 * - errorUtils.ensureErrorMessage is called in every catch block to
 *   normalize unknown errors to a string. A regression here would mean
 *   uncaught exception messages are lost or shown as "[object Object]".
 * - logger.ts wraps console output and buffers logs for issue reports.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureErrorMessage } from '../../shared/lib/errorUtils'
import { createIssueLogReport, Logger, reportSuppressedError } from '../../shared/lib/logger'

describe('ensureErrorMessage', () => {
  it('returns the message of an Error instance', () => {
    expect(ensureErrorMessage(new Error('boom'))).toBe('boom')
  })

  it('returns string inputs verbatim', () => {
    expect(ensureErrorMessage('plain string')).toBe('plain string')
    expect(ensureErrorMessage('')).toBe('')
  })

  it('returns JSON string for plain objects', () => {
    expect(ensureErrorMessage({ code: 500, msg: 'server' })).toBe(
      JSON.stringify({ code: 500, msg: 'server' })
    )
  })

  it('returns JSON string for arrays', () => {
    expect(ensureErrorMessage([1, 2, 3])).toBe(JSON.stringify([1, 2, 3]))
  })

  it('returns JSON string for numbers', () => {
    expect(ensureErrorMessage(42)).toBe('42')
  })

  it('returns JSON string for null', () => {
    expect(ensureErrorMessage(null)).toBe('null')
  })

  it('returns JSON string for booleans', () => {
    expect(ensureErrorMessage(true)).toBe('true')
    expect(ensureErrorMessage(false)).toBe('false')
  })

  it('returns the default message for circular references (cannot be JSON-serialized)', () => {
    const obj: any = {}
    obj.self = obj // circular
    // JSON.stringify(obj) throws → caught → returns fallback
    expect(ensureErrorMessage(obj, 'CIRCULAR')).toBe('CIRCULAR')
  })

  it('returns the fallback for undefined (guaranteed string contract)', () => {
    // JSON.stringify(undefined) returns undefined (not a throw); the helper
    // guards this case explicitly so the return type is always a string.
    expect(ensureErrorMessage(undefined, 'FALLBACK')).toBe('FALLBACK')
  })

  it('does not throw for non-serializable inputs', () => {
    expect(() => ensureErrorMessage(() => {}, 'FALLBACK')).not.toThrow()
    // JSON.stringify(function) returns undefined (not throws); the guard
    // maps it to the fallback so callers always receive a string.
    expect(ensureErrorMessage(() => {}, 'FALLBACK')).toBe('FALLBACK')
  })

  it('handles BigInt by falling back (JSON.stringify throws on BigInt)', () => {
    // BigInt can't be JSON.stringified, so it falls back to "default"
    const result = ensureErrorMessage(BigInt(1), 'FALLBACK')
    expect(result).toBe('FALLBACK')
  })
})

describe('Logger - basic API', () => {
  let warnSpy: any
  let errorSpy: any
  let infoSpy: any

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
    errorSpy.mockRestore()
    infoSpy.mockRestore()
  })

  it('Logger.error always calls console.error', () => {
    Logger.error('test error')
    expect(errorSpy).toHaveBeenCalledWith('test error')
  })

  it('Logger.warn does not call console.warn in non-dev mode', () => {
    Logger.warn('test warning')
    // In non-development mode, warn is suppressed (only buffered).
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('Logger.info does not call console.info in non-dev mode', () => {
    Logger.info('test info')
    // In non-development mode, info is suppressed (only buffered).
    expect(infoSpy).not.toHaveBeenCalled()
  })

  it('Logger.error handles multiple args', () => {
    Logger.error('context:', 'detail:', 42)
    expect(errorSpy).toHaveBeenCalled()
    expect(errorSpy.mock.calls[0].length).toBe(3)
  })
})

describe('Logger - reportSuppressedError', () => {
  it.each([
    ['a bare scope', () => reportSuppressedError('test-scope')],
    ['a cause', () => reportSuppressedError('test-scope', { cause: new Error('inner') })],
    [
      'a circular cause',
      () => {
        const cause: any = {}
        cause.self = cause
        reportSuppressedError('circular', { cause })
      }
    ],
    ['an undefined cause', () => reportSuppressedError('test', { cause: undefined })]
  ])('does not throw for %s', (_label, call) => {
    expect(call).not.toThrow()
  })
})

describe('Logger - Electron forwarding', () => {
  it('normalizes a record once and reuses it for the buffer and the forwarder', () => {
    const log = vi.fn()
    const host = window as unknown as { electronAPI?: unknown }
    host.electronAPI = { log }
    const stringify = vi.spyOn(JSON, 'stringify')

    try {
      Logger.warn({ big: 'payload' })

      // One serialization and one redaction pass, not two.
      expect(stringify).toHaveBeenCalledTimes(1)
      expect(log).toHaveBeenCalledWith(
        'warn',
        expect.stringContaining('payload'),
        expect.any(String)
      )
    } finally {
      stringify.mockRestore()
      delete host.electronAPI
    }
  })
})

describe('Logger - createIssueLogReport', () => {
  it('returns a markdown-formatted report', () => {
    const report = createIssueLogReport({
      appVersion: '1.2.3',
      language: 'en'
    })
    expect(typeof report).toBe('string')
    expect(report).toContain('# Quizlab Reader Error Report')
    expect(report).toContain('App Version: 1.2.3')
    expect(report).toContain('Language: en')
  })

  it('includes a fenced "Recent Logs" section', () => {
    const report = createIssueLogReport({
      appVersion: '0.1.0',
      language: 'tr'
    })
    expect(report).toContain('## Recent Logs')
    expect(report).toContain('```text')
    // Match the logs block — must end with a code fence
    expect(report.trim().endsWith('```')).toBe(true)
  })

  it('includes a user agent line (or "unknown" in node)', () => {
    const report = createIssueLogReport({
      appVersion: '0.1.0',
      language: 'en'
    })
    expect(report).toMatch(/User Agent: .+/)
  })

  it('includes reproduction steps placeholder', () => {
    const report = createIssueLogReport({
      appVersion: '0.1.0',
      language: 'en'
    })
    expect(report).toContain('## Reproduction Steps')
    expect(report).toContain('1.')
  })

  it('keeps sensitive values redacted in the copied report', () => {
    Logger.info('pairing token: super-secret-value')
    Logger.info('request api_key=sk-live-123456')

    const report = createIssueLogReport({
      appVersion: '0.1.0',
      language: 'en'
    })

    expect(report).not.toContain('super-secret-value')
    expect(report).not.toContain('sk-live-123456')
    expect(report).toContain('token=[REDACTED]')
    expect(report).toContain('api_key=[REDACTED]')
  })
})
