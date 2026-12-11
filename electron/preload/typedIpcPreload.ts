import { ipcRenderer } from 'electron'

import { IPC_CHANNELS } from '../../shared/constants/ipcChannels.js'
import { failure, type IpcResult } from '../../shared/lib/typedIpc.js'
import type {
  IpcEventChannel,
  IpcEventMap,
  IpcInvokeChannel,
  IpcInvokeRequestMap
} from '../../shared/types/ipcContract.js'

const MAX_IPC_ARG_SIZE = 1024 * 512
// 100 MB UTF-16 budget matches main's 50M-char data-URL caps for bare strings
// (COPY_IMAGE) and object payloads (AI_VIEW_CDP_SET_IMAGE) consistently.
const MAX_IMAGE_IPC_ARG_SIZE = 100 * 1024 * 1024

// Channels that legitimately carry image data URLs (and, for the CDP text
// channel, a long prompt). The main process re-checks every limit.
const LARGE_PAYLOAD_CHANNELS: ReadonlySet<string> = new Set([
  IPC_CHANNELS.COPY_IMAGE,
  IPC_CHANNELS.AI_VIEW_CDP_INSERT_TEXT,
  IPC_CHANNELS.AI_VIEW_CDP_SET_IMAGE
])

function measurePayloadSize(
  channel: string,
  args: unknown[]
): { ok: true } | { ok: false; reason: string } {
  const maxLimit = LARGE_PAYLOAD_CHANNELS.has(channel) ? MAX_IMAGE_IPC_ARG_SIZE : MAX_IPC_ARG_SIZE

  let totalSize = 0
  for (const arg of args) {
    if (arg === null || arg === undefined) {
      totalSize += 4
    } else if (typeof arg === 'string') {
      totalSize += arg.length * 2
    } else if (typeof arg === 'number' || typeof arg === 'boolean') {
      totalSize += 8
    } else if (arg instanceof ArrayBuffer || ArrayBuffer.isView(arg)) {
      totalSize += arg.byteLength
    } else {
      try {
        const serialized = JSON.stringify(arg)
        if (typeof serialized !== 'string') {
          return { ok: false, reason: 'Unserializable IPC payload' }
        }
        totalSize += serialized.length
      } catch {
        return { ok: false, reason: 'Unserializable IPC payload' }
      }
    }
    if (totalSize > maxLimit) {
      console.warn(
        `[Preload] IPC argument size exceeded (${totalSize} bytes > ${maxLimit} bytes) for channel "${channel}". Request rejected.`
      )
      return { ok: false, reason: 'Payload too large' }
    }
  }
  return { ok: true }
}

function safeInvoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const check = measurePayloadSize(channel, args)
  if (!check.ok) {
    return Promise.resolve(failure('internal_error', check.reason))
  }
  return ipcRenderer.invoke(channel, ...args)
}

export function typedInvoke<C extends IpcInvokeChannel>(
  channel: C,
  ...args: IpcInvokeRequestMap[C]['args']
): Promise<IpcInvokeRequestMap[C]['result']> {
  return safeInvoke(channel, ...args) as Promise<IpcInvokeRequestMap[C]['result']>
}

export function typedSend<C extends IpcEventChannel>(
  channel: C,
  ...args: IpcEventMap[C]['args']
): void {
  const check = measurePayloadSize(channel, args)
  if (!check.ok) return
  ipcRenderer.send(channel, ...args)
}

export async function unwrapIpcResult<T>(promise: Promise<IpcResult<T>>): Promise<T> {
  const result = await promise
  if (!result.ok) {
    const error = new Error(result.error.message)
    ;(error as unknown as Record<string, unknown>).code = result.error.code
    throw error
  }
  return result.data
}

export function onEvent<C extends IpcEventChannel>(
  channel: C,
  eventListener: (...args: IpcEventMap[C]['args']) => void
): () => void {
  const handleIpcInvoke = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => {
    eventListener(...(args as IpcEventMap[C]['args']))
  }
  ipcRenderer.on(channel, handleIpcInvoke)
  return () => ipcRenderer.removeListener(channel, handleIpcInvoke)
}
