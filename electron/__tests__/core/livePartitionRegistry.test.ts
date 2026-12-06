/**
 * Live partition ownership is the hard safety gate for disk sweeps. Activity
 * categories are only a recent-use hint and must not be able to expose a
 * partition that a running guest still owns.
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  getLivePartitionKeys,
  isLivePartition,
  registerLivePartition,
  resetLivePartitionsForTest
} from '@electron/core/livePartitionRegistry'

afterEach(() => {
  resetLivePartitionsForTest()
})

describe('livePartitionRegistry', () => {
  it('keeps a partition live until every owner releases it', () => {
    const releaseFirst = registerLivePartition('persist:ai_chatgpt')
    const releaseSecond = registerLivePartition('ai_chatgpt')

    expect(isLivePartition('persist:ai_chatgpt')).toBe(true)
    expect(isLivePartition('ai_chatgpt')).toBe(true)

    releaseFirst()
    // One guest of the same partition is still alive.
    expect(isLivePartition('persist:ai_chatgpt')).toBe(true)

    releaseSecond()
    expect(isLivePartition('persist:ai_chatgpt')).toBe(false)
  })

  it('ignores duplicate releases and empty partition names', () => {
    const release = registerLivePartition('persist:ai_chatgpt')
    release()
    release()

    const releaseEmpty = registerLivePartition('persist:')
    expect(isLivePartition('persist:')).toBe(false)
    releaseEmpty()
    expect([...getLivePartitionKeys()]).toEqual([])
  })
})
