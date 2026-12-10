/**
 * The HTTP half of the selector transfer.
 *
 * Origin, environment and profile handling are shared with the cookie bridge
 * and tested there; this suite pins what is specific to a pick: the signed
 * payload, the idempotency key, the body bound, the direct staged write and the
 * one regression the new architecture depends on — no managed view is created
 * or touched for a transfer.
 */
import { createHmac } from 'node:crypto'
import { EventEmitter } from 'node:events'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SELECTOR_REQUEST_ID_HEADER,
  SELECTOR_TRANSFER_PATH,
  selectorSitesSigningPayload,
  selectorTransferSigningPayload
} from '../../../../shared/constants/selectorTransfer.js'

const SECRET = 'selector-bridge-secret'
const PROFILE_ID = 'test-profile-1234'
const REQUEST_ID = 'request-0123456789abcdef'

const readAiConfigMap = vi.hoisted(() => vi.fn(async () => ({})))
const saveAiConfigPatch = vi.hoisted(() =>
  vi.fn(
    async (
      _hostname: string,
      _patch: Record<string, unknown>,
      _options?: Record<string, unknown>
    ) => true
  )
)
const buildSelectorSiteTargets = vi.hoisted(() =>
  vi.fn(async () => [
    {
      siteId: 'chatgpt',
      displayName: 'ChatGPT',
      hostname: 'chatgpt.com',
      hosts: ['chatgpt.com', 'openai.com'],
      fields: ['input', 'button'],
      canonicalHostname: 'openai.com',
      submitMode: 'mixed'
    }
  ])
)
const listManagedAiViewIds = vi.hoisted(() => vi.fn(() => []))
const getAiViewUrl = vi.hoisted(() => vi.fn(() => null))
const attachAiView = vi.hoisted(() => vi.fn(async () => ({})))

const SITE = {
  siteId: 'chatgpt',
  displayName: 'ChatGPT',
  hostname: 'chatgpt.com',
  hosts: ['chatgpt.com', 'openai.com'],
  fields: ['input', 'button'] as Array<'input' | 'button'>,
  canonicalHostname: 'openai.com',
  submitMode: 'mixed' as const
}

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: vi.fn(() => '/tmp/quizlab-userdata') },
  BrowserWindow: { getAllWindows: vi.fn(() => []) }
}))

vi.mock('../../../../electron/features/ai-view/aiWebContentsViewManager.js', () => ({
  listManagedAiViewIds,
  getAiViewUrl,
  attachAiView
}))

vi.mock('../../../../electron/features/ai/aiConfigHandlers.js', () => ({
  readAiConfigMap,
  saveAiConfigPatch
}))

vi.mock('../../../../electron/features/ai/selectorTargets.js', () => ({
  buildSelectorSiteTargets,
  doesHostBelongToSelectorSite: (host: string, site: typeof SITE) =>
    site.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)),
  findSelectorSiteMatch: (host: string, sites: Array<typeof SITE>, pathname?: string) => {
    if (pathname && /^\/(?:auth|login|signin|account|oauth)(?:\/|$)/i.test(pathname)) return null
    const site = sites.find((entry) =>
      entry.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
    )
    return site ? { site, ambiguous: false } : null
  },
  matchSelectorSite: (host: string, sites: Array<typeof SITE>) =>
    sites.find((site) =>
      site.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
    ) ?? null,
  statusOfSite: () => ({ input: 'ready', button: 'missing' }),
  hostStatusesOfSite: () => undefined
}))

import { handleSelectorBridgeRequest as importBridgeHandler } from '../../../../electron/features/native-messaging/selectorBridge.js'

let handleSelectorBridgeRequest: typeof importBridgeHandler

interface ResponseDouble {
  setHeader: ReturnType<typeof vi.fn>
  writeHead: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  once: (event: string, listener: (...args: unknown[]) => void) => ResponseDouble
  removeListener: (event: string, listener: (...args: unknown[]) => void) => ResponseDouble
  emit: (event: string, ...args: unknown[]) => boolean
  disconnect: () => void
  readonly writableEnded: boolean
  readonly headersSent: boolean
  readonly status: number | null
  readonly body: unknown
}

function createResponse(): ResponseDouble {
  let status: number | null = null
  let body: unknown = null
  let writableEnded = false
  let headersSent = false
  const emitter = new EventEmitter()
  const response = {
    once: emitter.once.bind(emitter),
    removeListener: emitter.removeListener.bind(emitter),
    emit: emitter.emit.bind(emitter),
    disconnect: () => emitter.emit('close'),
    setHeader: vi.fn(),
    writeHead: vi.fn((value: number) => {
      status = value
      headersSent = true
    }),
    end: vi.fn((chunk?: unknown) => {
      writableEnded = true
      if (typeof chunk === 'string') {
        try {
          body = JSON.parse(chunk)
        } catch {
          body = chunk
        }
      }
    }),
    get writableEnded() {
      return writableEnded
    },
    get headersSent() {
      return headersSent
    },
    get status() {
      return status
    },
    get body() {
      return body
    }
  }
  return response as unknown as ResponseDouble
}

function createRequest(options: {
  method: string
  url: string
  headers?: Record<string, string>
}): EventEmitter & {
  method: string
  url: string
  headers: Record<string, string>
  socket: { end: () => void }
} {
  return Object.assign(new EventEmitter(), {
    method: options.method,
    url: options.url,
    headers: options.headers ?? {},
    socket: { end: vi.fn() }
  })
}

function signGet(): string {
  return createHmac('sha256', SECRET).update(selectorSitesSigningPayload(PROFILE_ID)).digest('hex')
}

function signPost(body: string, requestId = REQUEST_ID): string {
  return createHmac('sha256', SECRET)
    .update(selectorTransferSigningPayload(PROFILE_ID, requestId, body))
    .digest('hex')
}

function payloadBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    requestId: REQUEST_ID,
    hostname: 'chatgpt.com',
    field: 'input',
    selector: '#composer',
    candidates: ['#composer'],
    fingerprint: { tag: 'textarea', dataTestId: 'prompt' },
    sourceUrl: 'https://chatgpt.com/',
    ...overrides
  })
}

const MANAGER = {
  _sharedSecret: SECRET,
  markExtensionSeen: vi.fn(),
  markExtensionPaired: vi.fn(),
  isProfileRevoked: vi.fn(() => false)
}

const PROFILE = { id: PROFILE_ID, name: 'Test Chrome' }

async function send(
  request: ReturnType<typeof createRequest>,
  body?: string,
  providedResponse?: ResponseDouble
): Promise<ResponseDouble> {
  const response = providedResponse ?? createResponse()
  const handled = handleSelectorBridgeRequest(request as never, response as never, MANAGER, PROFILE)
  expect(handled).toBe(true)
  if (body !== undefined) {
    request.emit('data', Buffer.from(body))
    request.emit('end')
  }
  const startedAt = Date.now()
  while (response.status === null && Date.now() - startedAt < 2000) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return response
}

describe('selector bridge routes', () => {
  beforeEach(async () => {
    vi.resetModules()
    ;({ handleSelectorBridgeRequest } =
      await import('../../../../electron/features/native-messaging/selectorBridge.js'))
    readAiConfigMap.mockReset()
    readAiConfigMap.mockResolvedValue({})
    saveAiConfigPatch.mockReset()
    saveAiConfigPatch.mockResolvedValue(true)
    buildSelectorSiteTargets.mockReset()
    buildSelectorSiteTargets.mockResolvedValue([SITE])
    listManagedAiViewIds.mockReset()
    listManagedAiViewIds.mockReturnValue([])
    getAiViewUrl.mockReset()
    getAiViewUrl.mockReturnValue(null)
    attachAiView.mockClear()
    MANAGER.markExtensionSeen.mockClear()
    MANAGER.markExtensionPaired.mockClear()
    MANAGER.isProfileRevoked.mockReset()
    MANAGER.isProfileRevoked.mockReturnValue(false)
  })

  it('ignores paths that are not selector endpoints', () => {
    const request = createRequest({ method: 'GET', url: '/api/cookies' })
    const response = createResponse()
    expect(handleSelectorBridgeRequest(request as never, response as never, MANAGER, PROFILE)).toBe(
      false
    )
  })

  it('answers the signed site catalogue with the stored status', async () => {
    const request = createRequest({
      method: 'GET',
      url: '/api/selectors/sites',
      headers: { 'x-hmac-signature': signGet() }
    })
    const response = await send(request)

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({
      version: 1,
      sites: [
        {
          siteId: 'chatgpt',
          hostname: 'chatgpt.com',
          fields: ['input', 'button'],
          status: { input: 'ready', button: 'missing' }
        }
      ]
    })
    expect(MANAGER.markExtensionPaired).toHaveBeenCalledWith(PROFILE_ID)
  })

  it('refuses the site catalogue without a valid signature', async () => {
    const request = createRequest({
      method: 'GET',
      url: '/api/selectors/sites',
      headers: { 'x-hmac-signature': 'a'.repeat(64) }
    })
    const response = await send(request)
    expect(response.status).toBe(401)
    expect(MANAGER.markExtensionPaired).not.toHaveBeenCalled()
  })

  it('stores a signed pick as staged candidates without creating a view', async () => {
    const body = payloadBody()
    const request = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers: {
        'x-hmac-signature': signPost(body),
        [SELECTOR_REQUEST_ID_HEADER]: REQUEST_ID
      }
    })
    const response = await send(request, body)

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({
      status: 'saved',
      saved: true,
      field: 'input',
      staged: ['input']
    })
    expect(saveAiConfigPatch).toHaveBeenCalledTimes(1)
    const [hostname, patch, options] = saveAiConfigPatch.mock.calls[0]!
    expect(hostname).toBe('chatgpt.com')
    expect(patch).toMatchObject({
      repair: { input: { selector: '#composer', strategy: 'candidate' } }
    })
    expect(patch.input).toBeUndefined()
    expect(options).toMatchObject({
      expectedTimestamp: 0,
      expectedSignature: expect.any(String),
      preserveAbsentLocators: true
    })
    expect(options).not.toHaveProperty('pickedField')
    // The acceptance criterion: transfer never opens or touches a managed view.
    expect(attachAiView).not.toHaveBeenCalled()
  })

  it('rejects a body whose signature does not match', async () => {
    const body = payloadBody()
    const request = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers: {
        'x-hmac-signature': signPost(payloadBody({ selector: '#other', candidates: ['#other'] })),
        [SELECTOR_REQUEST_ID_HEADER]: REQUEST_ID
      }
    })
    const response = await send(request, body)

    expect(response.status).toBe(401)
    expect(saveAiConfigPatch).not.toHaveBeenCalled()
    expect(attachAiView).not.toHaveBeenCalled()
  })

  it('requires an idempotency key before it reads the body', async () => {
    const request = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers: { 'x-hmac-signature': 'a'.repeat(64) }
    })
    const response = await send(request, payloadBody())
    expect(response.status).toBe(400)
    expect(response.body).toMatchObject({ error: 'invalid_request_id' })
  })

  it('replays the real result of a retried request instead of writing twice', async () => {
    const body = payloadBody({ requestId: 'first-request-0123456789' })
    const headers = {
      'x-hmac-signature': signPost(body, 'first-request-0123456789'),
      [SELECTOR_REQUEST_ID_HEADER]: 'first-request-0123456789'
    }
    const first = await send(
      createRequest({ method: 'POST', url: SELECTOR_TRANSFER_PATH, headers }),
      body
    )
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ status: 'saved', saved: true })

    const second = await send(
      createRequest({ method: 'POST', url: SELECTOR_TRANSFER_PATH, headers }),
      body
    )
    expect(second.status).toBe(200)
    expect(second.body).toMatchObject({ status: 'saved', saved: true })
    expect(saveAiConfigPatch).toHaveBeenCalledTimes(1)
  })

  it('replays a deterministic refusal instead of turning it into a success', async () => {
    const body = payloadBody({ requestId: 'refused-request-0123456789', version: 9 })
    const headers = {
      'x-hmac-signature': signPost(body, 'refused-request-0123456789'),
      [SELECTOR_REQUEST_ID_HEADER]: 'refused-request-0123456789'
    }
    const first = await send(
      createRequest({ method: 'POST', url: SELECTOR_TRANSFER_PATH, headers }),
      body
    )
    expect(first.status).toBe(400)
    expect(first.body).toMatchObject({ error: 'invalid_payload' })

    const second = await send(
      createRequest({ method: 'POST', url: SELECTOR_TRANSFER_PATH, headers }),
      body
    )
    expect(second.status).toBe(400)
    expect(second.body).toMatchObject({ error: 'invalid_payload' })
  })

  it('refuses the same request id with a different body', async () => {
    const requestId = 'reuse-request-0123456789'
    const firstBody = payloadBody({ requestId })
    const firstHeaders = {
      'x-hmac-signature': signPost(firstBody, requestId),
      [SELECTOR_REQUEST_ID_HEADER]: requestId
    }
    expect(
      (
        await send(
          createRequest({ method: 'POST', url: SELECTOR_TRANSFER_PATH, headers: firstHeaders }),
          firstBody
        )
      ).status
    ).toBe(200)

    const secondBody = payloadBody({
      requestId,
      selector: 'textarea[data-testid="prompt"]',
      candidates: ['textarea[data-testid="prompt"]'],
      fingerprint: { tag: 'textarea', dataTestId: 'prompt' }
    })
    const second = await send(
      createRequest({
        method: 'POST',
        url: SELECTOR_TRANSFER_PATH,
        headers: {
          'x-hmac-signature': signPost(secondBody, requestId),
          [SELECTOR_REQUEST_ID_HEADER]: requestId
        }
      }),
      secondBody
    )
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({ error: 'request_id_reuse', retryable: false })
    expect(saveAiConfigPatch).toHaveBeenCalledTimes(1)
  })

  it('requires the header and the body to name the same request id', async () => {
    const body = payloadBody({ requestId: 'another-request-0123456789' })
    const response = await send(
      createRequest({
        method: 'POST',
        url: SELECTOR_TRANSFER_PATH,
        headers: {
          'x-hmac-signature': signPost(body, REQUEST_ID),
          [SELECTOR_REQUEST_ID_HEADER]: REQUEST_ID
        }
      }),
      body
    )
    expect(response.status).toBe(400)
    expect(response.body).toMatchObject({ error: 'invalid_payload', reason: 'request_id_mismatch' })
    expect(saveAiConfigPatch).not.toHaveBeenCalled()
  })

  it('answers two concurrent copies of one request with one write', async () => {
    const body = payloadBody({ requestId: 'concurrent-request-0123456789' })
    const headers = {
      'x-hmac-signature': signPost(body, 'concurrent-request-0123456789'),
      [SELECTOR_REQUEST_ID_HEADER]: 'concurrent-request-0123456789'
    }
    const firstRequest = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers
    })
    const secondRequest = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers
    })
    const firstResponse = createResponse()
    const secondResponse = createResponse()
    expect(
      handleSelectorBridgeRequest(firstRequest as never, firstResponse as never, MANAGER, PROFILE)
    ).toBe(true)
    expect(
      handleSelectorBridgeRequest(secondRequest as never, secondResponse as never, MANAGER, PROFILE)
    ).toBe(true)
    firstRequest.emit('data', Buffer.from(body))
    secondRequest.emit('data', Buffer.from(body))
    firstRequest.emit('end')
    secondRequest.emit('end')

    const deadline = Date.now() + 2000
    while (
      (firstResponse.status === null || secondResponse.status === null) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(firstResponse.status).toBe(200)
    expect(secondResponse.status).toBe(200)
    expect(firstResponse.body).toMatchObject({ status: 'saved' })
    expect(secondResponse.body).toMatchObject({ status: 'saved' })
    expect(saveAiConfigPatch).toHaveBeenCalledTimes(1)
  })

  it('does not report a saved pick as success when the profile is revoked during the write', async () => {
    let releaseWrite!: (saved: boolean) => void
    saveAiConfigPatch.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          releaseWrite = resolve
        })
    )
    const body = payloadBody({ requestId: 'revoked-request-0123456789' })
    const response = createResponse()
    const pending = send(
      createRequest({
        method: 'POST',
        url: SELECTOR_TRANSFER_PATH,
        headers: {
          'x-hmac-signature': signPost(body, 'revoked-request-0123456789'),
          [SELECTOR_REQUEST_ID_HEADER]: 'revoked-request-0123456789'
        }
      }),
      body,
      response
    )
    await vi.waitFor(() => expect(saveAiConfigPatch).toHaveBeenCalled())

    // The user removes the profile while the pick is being written.
    MANAGER.isProfileRevoked.mockReturnValue(true)
    releaseWrite(true)

    await pending
    expect(response.status).toBe(403)
    expect(response.body).toMatchObject({ error: 'profile_revoked', retryable: false })
  })

  it('cancels before the write when the client disconnects', async () => {
    const gate: { release: (() => void) | null } = { release: null }
    buildSelectorSiteTargets.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          gate.release = () => resolve([SITE])
        })
    )
    const body = payloadBody()
    const response = createResponse()
    const pending = send(
      createRequest({
        method: 'POST',
        url: SELECTOR_TRANSFER_PATH,
        headers: {
          'x-hmac-signature': signPost(body),
          [SELECTOR_REQUEST_ID_HEADER]: REQUEST_ID
        }
      }),
      body,
      response
    )
    await vi.waitFor(() => expect(buildSelectorSiteTargets).toHaveBeenCalled())
    response.disconnect()
    gate.release?.()

    await pending
    expect(response.status).toBe(499)
    expect(saveAiConfigPatch).not.toHaveBeenCalled()
  })

  it('answers a config write failure as save_failed, never as success', async () => {
    saveAiConfigPatch.mockResolvedValueOnce(false)
    const body = payloadBody()
    const response = await send(
      createRequest({
        method: 'POST',
        url: SELECTOR_TRANSFER_PATH,
        headers: {
          'x-hmac-signature': signPost(body),
          [SELECTOR_REQUEST_ID_HEADER]: REQUEST_ID
        }
      }),
      body
    )

    expect(response.status).toBe(500)
    expect(response.body).toMatchObject({ error: 'save_failed', retryable: true })
    expect(attachAiView).not.toHaveBeenCalled()
  })

  it('stops without processing when the request aborts while the body is read', async () => {
    const request = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers: { [SELECTOR_REQUEST_ID_HEADER]: 'aborted-request-0123456789' }
    })
    const response = createResponse()
    expect(handleSelectorBridgeRequest(request as never, response as never, MANAGER, PROFILE)).toBe(
      true
    )
    request.emit('data', Buffer.from('{"version":1'))
    request.emit('aborted')
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(response.status).toBeNull()
    expect(saveAiConfigPatch).not.toHaveBeenCalled()
    expect(attachAiView).not.toHaveBeenCalled()
  })

  it('refuses a body that is larger than the transfer allows', async () => {
    const body = payloadBody({ fingerprint: { tag: 'x'.repeat(40 * 1024) } })
    const request = createRequest({
      method: 'POST',
      url: SELECTOR_TRANSFER_PATH,
      headers: {
        'x-hmac-signature': signPost(body),
        [SELECTOR_REQUEST_ID_HEADER]: REQUEST_ID
      }
    })
    const response = await send(request, body)
    expect(response.status).toBe(413)
    expect(saveAiConfigPatch).not.toHaveBeenCalled()
  })
})
