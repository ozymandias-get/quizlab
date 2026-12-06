/**
 * Live partition ownership is the hard safety gate for disk sweeps. Activity
 * categories are only a recent-use hint and must not be able to expose a
 * partition that a running guest still owns.
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  beginPartitionAttach,
  beginPartitionCleanup,
  getLivePartitionKeys,
  isLivePartition,
  isPartitionCleanupActive,
  registerLivePartition,
  resetLivePartitionsForTest,
  tryBeginPartitionCleanup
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

  it('refuses a cleanup while a guest owns the partition', () => {
    const release = registerLivePartition('persist:ai_chatgpt')

    expect(tryBeginPartitionCleanup('persist:ai_chatgpt')).toBeNull()

    release()
    const cleanupRelease = tryBeginPartitionCleanup('persist:ai_chatgpt')
    expect(cleanupRelease).not.toBeNull()
    expect(isPartitionCleanupActive('persist:ai_chatgpt')).toBe(true)
    cleanupRelease?.()
    expect(isPartitionCleanupActive('persist:ai_chatgpt')).toBe(false)
  })

  it('makes an attach wait until the active cleanup releases', async () => {
    const cleanupRelease = tryBeginPartitionCleanup('persist:ai_chatgpt')
    expect(cleanupRelease).not.toBeNull()

    let attachSettled = false
    const attach = beginPartitionAttach('persist:ai_chatgpt').then((release) => {
      attachSettled = true
      return release
    })

    await Promise.resolve()
    expect(attachSettled).toBe(false)
    expect(isLivePartition('persist:ai_chatgpt')).toBe(false)

    cleanupRelease?.()
    const releaseLive = await attach
    expect(attachSettled).toBe(true)
    expect(isLivePartition('persist:ai_chatgpt')).toBe(true)
    releaseLive()
    expect(isLivePartition('persist:ai_chatgpt')).toBe(false)
  })

  it('lets a data-reset cleanup wait for an earlier sweep', async () => {
    const first = tryBeginPartitionCleanup('persist:ai_chatgpt')
    let settled = false
    const reset = beginPartitionCleanup('persist:ai_chatgpt').then((release) => {
      settled = true
      return release
    })

    await Promise.resolve()
    expect(settled).toBe(false)

    first?.()
    const release = await reset
    expect(settled).toBe(true)
    expect(isPartitionCleanupActive('persist:ai_chatgpt')).toBe(true)
    release?.()
    expect(isPartitionCleanupActive('persist:ai_chatgpt')).toBe(false)
  })
})
