/**
 * `chatUtils` — timestamp formatting and message grouping.
 *
 * The chat list groups messages once per update. Streaming replaces only the
 * last message object, so the incremental path must produce exactly the same
 * groups as a full walk while reusing the history before that message.
 */
import type { ApiChatMessage } from '@shared-core/types'

import {
  formatDate,
  formatTime,
  groupMessages,
  groupMessagesIncremental
} from '@features/ai/ui/chat/chatUtils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function makeMessage(
  timestamp: number,
  role: 'user' | 'assistant' = 'user',
  content = 'hello'
): ApiChatMessage {
  return { id: `m-${timestamp}-${role}`, role, content, timestamp }
}

function message(
  id: string,
  role: ApiChatMessage['role'],
  content: string,
  timestamp: number
): ApiChatMessage {
  return { id, role, content, timestamp } as ApiChatMessage
}

const T0 = Date.UTC(2025, 0, 1, 10)

function baseMessages(): ApiChatMessage[] {
  return [
    message('u1', 'user', 'hi', T0),
    message('a1', 'assistant', 'hello', T0 + 60_000),
    message('u2', 'user', 'question', T0 + 120_000),
    message('a2', 'assistant', 'old answer', T0 + 180_000)
  ]
}

function withLastContent(messages: ApiChatMessage[], content: string): ApiChatMessage[] {
  return [...messages.slice(0, -1), { ...messages[messages.length - 1], content }]
}

describe('groupMessagesIncremental', () => {
  it('matches the full walk when there is no previous result', () => {
    const messages = baseMessages()
    expect(groupMessagesIncremental(null, messages)).toEqual(groupMessages(messages))
  })

  it('returns the same result for the same array reference', () => {
    const messages = baseMessages()
    const result = groupMessages(messages)
    expect(groupMessagesIncremental({ messages, result }, messages)).toBe(result)
  })

  it('reuses the history when only the last message content changed', () => {
    const previousMessages = baseMessages()
    const previous = { messages: previousMessages, result: groupMessages(previousMessages) }
    const streamed = withLastContent(previousMessages, 'streaming answer')

    const result = groupMessagesIncremental(previous, streamed)

    // Same grouping as a full walk…
    expect(result.groups).toEqual(groupMessages(streamed).groups)
    // …with the new tail object, not the cached one.
    const lastGroup = result.groups[result.groups.length - 1]
    if (lastGroup.kind !== 'messages') throw new Error('expected a message group')
    expect(lastGroup.messages[lastGroup.messages.length - 1]).toBe(streamed[streamed.length - 1])
    // History before the changed message is shared, so it was not re-walked.
    expect(result.groups[2]).toBe(previous.result.groups[2])
  })

  it('updates lastAssistantId when the streamed message is the assistant tail', () => {
    const previousMessages = baseMessages()
    const previous = { messages: previousMessages, result: groupMessages(previousMessages) }
    const streamed = withLastContent(previousMessages, 'streaming answer')

    expect(groupMessagesIncremental(previous, streamed).lastAssistantId).toBe('a2')
  })

  it('falls back to the full walk when the tail role changes', () => {
    const previousMessages = baseMessages()
    const previous = { messages: previousMessages, result: groupMessages(previousMessages) }
    const changed = [
      ...previousMessages.slice(0, -1),
      { ...previousMessages[previousMessages.length - 1], role: 'user' as const }
    ]

    expect(groupMessagesIncremental(previous, changed)).toEqual(groupMessages(changed))
  })

  it('falls back to the full walk when a message is appended', () => {
    const previousMessages = baseMessages()
    const previous = { messages: previousMessages, result: groupMessages(previousMessages) }
    const appended = [...previousMessages, message('u3', 'user', 'next', T0 + 240_000)]

    expect(groupMessagesIncremental(previous, appended)).toEqual(groupMessages(appended))
  })
})

describe('formatTime', () => {
  it.each([
    ['a two-digit time', new Date(2026, 5, 2, 14, 30), '14:30'],
    ['a single-digit hour and minute', new Date(2026, 5, 2, 9, 5), '09:05'],
    ['midnight', new Date(2026, 5, 2, 0, 0), '00:00']
  ])('formats %s as HH:MM', (_case, date, expected) => {
    expect(formatTime(date.getTime())).toBe(expected)
  })
})

describe('formatDate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-02T15:00:00'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns "Today" for today\'s date (default label)', () => {
    const today = Date.now()
    expect(formatDate(today)).toBe('Today')
  })

  it('returns "Yesterday" for yesterday\'s date (default label)', () => {
    const yesterday = Date.now() - 24 * 60 * 60 * 1000
    expect(formatDate(yesterday)).toBe('Yesterday')
  })

  it('returns "Today" when explicitly passed (custom label)', () => {
    const today = Date.now()
    expect(formatDate(today, 'Bugün')).toBe('Bugün')
  })

  it('returns "Yesterday" with custom label', () => {
    const yesterday = Date.now() - 24 * 60 * 60 * 1000
    expect(formatDate(yesterday, 'Bugün', 'Dün')).toBe('Dün')
  })

  it('returns a formatted date for older dates', () => {
    const result = formatDate(new Date(2026, 0, 15).getTime(), 'Today', 'Yesterday', 'en-US')
    expect(result).toBe('Jan 15')
  })

  it('includes the year when the date is in a different year', () => {
    const result = formatDate(new Date(2025, 5, 2).getTime(), 'Today', 'Yesterday', 'en-US')
    expect(result).toBe('Jun 2, 2025')
  })
})

describe('groupMessages', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-02T15:00:00'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns empty groups for no messages', () => {
    const result = groupMessages([])
    expect(result.groups).toEqual([])
    expect(result.lastAssistantId).toBeNull()
  })

  it('returns [date, group] for a single message', () => {
    const now = Date.now()
    const messages = [makeMessage(now)]
    const result = groupMessages(messages)
    expect(result.groups.length).toBe(2)
    expect(result.groups[0]).toMatchObject({ kind: 'date' })
    expect(result.groups[1]).toMatchObject({ kind: 'messages', messages })
    // A single user message → no assistant yet
    expect(result.lastAssistantId).toBeNull()
  })

  it('groups consecutive same-role messages into one group', () => {
    const now = Date.now()
    const messages = [
      makeMessage(now, 'user', 'm1'),
      makeMessage(now + 1000, 'user', 'm2'),
      makeMessage(now + 2000, 'user', 'm3')
    ]
    const result = groupMessages(messages)
    // [date, [m1, m2, m3]]
    expect(result.groups.length).toBe(2)
    expect(result.groups[0]).toMatchObject({ kind: 'date' })
    expect(result.groups[1]).toMatchObject({ kind: 'messages', messages })
  })

  it('separates different-role messages into different groups', () => {
    const now = Date.now()
    const messages = [
      makeMessage(now, 'user', 'm1'),
      makeMessage(now + 1000, 'assistant', 'm2'),
      makeMessage(now + 2000, 'user', 'm3')
    ]
    const result = groupMessages(messages)
    // [date, [m1], [m2], [m3]]
    expect(result.groups.length).toBe(4)
    expect(result.groups[0]).toMatchObject({ kind: 'date' })
    expect(result.groups[1]).toMatchObject({ kind: 'messages', messages: [messages[0]] })
    expect(result.groups[2]).toMatchObject({ kind: 'messages', messages: [messages[1]] })
    expect(result.groups[3]).toMatchObject({ kind: 'messages', messages: [messages[2]] })
    // The most recent assistant is m2
    expect(result.lastAssistantId).toBe(messages[1].id)
  })

  it('inserts a "date" marker between messages from different days', () => {
    const now = Date.now()
    const yesterday = now - 24 * 60 * 60 * 1000
    const messages = [makeMessage(yesterday, 'user', 'm1'), makeMessage(now, 'user', 'm2')]
    const result = groupMessages(messages)
    // [date, [m1], date, [m2]]
    expect(result.groups.length).toBe(4)
    expect(result.groups[0]).toMatchObject({ kind: 'date' })
    expect(result.groups[1]).toMatchObject({ kind: 'messages', messages: [messages[0]] })
    expect(result.groups[2]).toMatchObject({ kind: 'date' })
    expect(result.groups[3]).toMatchObject({ kind: 'messages', messages: [messages[1]] })
  })

  it('coalesces a same-day same-role run after a different day', () => {
    const day1 = new Date('2026-06-01T10:00:00').getTime()
    const day2Morning = new Date('2026-06-02T08:00:00').getTime()
    const day2Later = new Date('2026-06-02T20:00:00').getTime()
    const messages = [
      makeMessage(day1, 'user', 'm1'),
      makeMessage(day2Morning, 'user', 'm2'),
      makeMessage(day2Later, 'user', 'm3')
    ]
    const result = groupMessages(messages)
    // [date, [m1], date, [m2, m3]]
    expect(result.groups.length).toBe(4)
    expect(result.groups[0]).toMatchObject({ kind: 'date' })
    expect(result.groups[1]).toMatchObject({ kind: 'messages', messages: [messages[0]] })
    expect(result.groups[2]).toMatchObject({ kind: 'date' })
    const day2Group = result.groups[3]
    expect(day2Group).toMatchObject({ kind: 'messages' })
    if (day2Group.kind === 'messages') {
      expect(day2Group.messages.length).toBe(2)
    }
  })

  it('handles a single message with different role', () => {
    const now = Date.now()
    const messages = [makeMessage(now, 'assistant')]
    const result = groupMessages(messages)
    expect(result.groups.length).toBe(2)
    expect(result.groups[0]).toMatchObject({ kind: 'date' })
    expect(result.groups[1]).toMatchObject({ kind: 'messages', messages })
    expect(result.lastAssistantId).toBe(messages[0].id)
  })
})
