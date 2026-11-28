import type { RequestListener } from 'http'
import http from 'http'
import type { AddressInfo } from 'net'

import type { BridgePortRange } from './nativeMessagingTypes.js'

/**
 * What the bridge server asks the manager that owns it for.
 *
 * The server keeps the listening socket and the liveness timer; every piece of
 * state they touch stays in the manager, so its public behaviour is unchanged.
 */
export interface BridgeServerHost {
  /** The request handler the socket answers with. */
  createBridgeHandler(): RequestListener
  /** The port the next listen attempt uses. */
  getBridgePort(): number
  /** Records the port the bridge is bound to, or the next one it tries. */
  setBridgePort(port: number): void
  /** The last port of the range this bridge may use. */
  getBridgePortRange(): BridgePortRange
  /** The server is bound; the bridge is now waiting for the extension. */
  onBridgeListening(): void
  /** Every port of the range is taken; the bridge cannot start. */
  onBridgePortsExhausted(): void
  /** Binding failed for a reason other than a taken port. */
  onBridgeBindError(): void
  /** One period of the liveness check. */
  onBridgeHealthTick(now: number): void
}

/**
 * The HTTP listener of the native messaging bridge.
 *
 * The socket walks the port range of its own environment, gives up at the last
 * port instead of wandering into the other build's range, and keeps the
 * liveness timer that notices an extension that went away.
 */
export class NativeMessagingBridgeServer {
  private server: http.Server | null = null
  private healthCheckInterval: ReturnType<typeof setInterval> | null = null

  constructor(private readonly host: BridgeServerHost) {}

  start(): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.server?.listening) {
        resolve()
        return
      }

      const server = http.createServer(this.host.createBridgeHandler())
      this.server = server

      server.listen(this.host.getBridgePort(), '127.0.0.1', () => {
        const addr = server.address() as AddressInfo
        this.host.setBridgePort(addr?.port || this.host.getBridgePort())
        this.host.onBridgeListening()
        this.startHealthCheck()
        resolve()
      })

      server.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') {
          // The failed instance is no longer usable: close it and drop its
          // listeners before trying the next port. A callback is passed to
          // close() because a server that never listened would otherwise emit
          // an unhandled `error` event after its listeners were removed.
          this.disposeFailedServer(server)

          if (this.host.getBridgePort() >= this.host.getBridgePortRange().end) {
            this.host.onBridgePortsExhausted()
            resolve()
            return
          }

          this.host.setBridgePort(this.host.getBridgePort() + 1)
          this.start().then(resolve)
          return
        }

        this.host.onBridgeBindError()
        resolve()
      })
    })
  }

  /** Closes a server that could not bind and empties the manager's slot. */
  private disposeFailedServer(server: http.Server): void {
    if (this.server === server) this.server = null
    try {
      server.close(() => {
        try {
          server.removeAllListeners()
        } catch {
          // Non-EventEmitter test doubles.
        }
      })
    } catch {
      try {
        server.removeAllListeners()
      } catch {
        // Already disposed.
      }
    }
  }

  stop(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval)
      this.healthCheckInterval = null
    }

    if (this.server) {
      const server = this.server
      this.server = null
      try {
        server.close()
      } catch {
        // close() on an already-closing server must not break dispose()
      }
      // Listener cleanup must never skip the close() above: a throwing
      // removeAllListeners would otherwise leak the server (and break
      // consumers whose server doubles lack the EventEmitter API).
      try {
        server.removeAllListeners()
      } catch {
        // Non-EventEmitter server doubles or already-disposed servers.
      }
    }
  }

  private startHealthCheck(): void {
    if (this.healthCheckInterval) clearInterval(this.healthCheckInterval)

    this.healthCheckInterval = setInterval(() => {
      this.host.onBridgeHealthTick(Date.now())
    }, 30000)
  }
}
