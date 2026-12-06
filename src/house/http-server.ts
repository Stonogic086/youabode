import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isIP, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOUSE_API_ROUTES, HOUSE_EVENT_TYPES } from '../house-web/core/http-protocol.js'
import { HouseHttpAuth } from './http-auth.js'
import { houseHttpHandler, type HouseCoreEvent, type HouseHttpCore } from './http-routes.js'
import { observeHouseHttp } from './sidecar-http.js'
import type { HouseConfig } from './types.js'

export type HouseHttpHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

export interface HouseHttpOptions {
  wrapHandler?(consoleHandler: HouseHttpHandler): HouseHttpHandler
  dataDir?: string
  staticDir?: string
  features?: readonly string[]
  warn?(message: string): void
  onError?(error: unknown): void
}

type WebUi = HouseConfig['webUi']
type Listener = { server: Server; config: WebUi }
type SseClient = { server: Server; cookie: string | undefined }
const heartbeatMs = 15_000
const maxPendingSseBytes = 1024 * 1024
const logsPrefix = HOUSE_API_ROUTES.logs.path
const browserEvents = new Set<string>(HOUSE_EVENT_TYPES)
export const isHouseLoopbackHost = (host: string) => ['localhost', 'localhost.', '::1', '[::1]'].includes(host.toLowerCase())
  || (isIP(host) === 4 && host.startsWith('127.'))

function loopbackAuthority(host: string | undefined): boolean {
  if (!host || !/^(?:\[[\da-f:]+\]|[\da-z.]+)(?::\d+)?$/iu.test(host)) return false
  try { return isHouseLoopbackHost(new URL(`http://${host}`).hostname) }
  catch { return false }
}

function listen(server: Server, { host, port }: WebUi): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host, port }, () => { server.off('error', reject); resolve() })
  })
}

/** Manages the house HTTP listener and broadcasts core events to authenticated SSE clients. */
export class HouseHttpServer {
  private listener: Listener | undefined
  private readonly clients = new Map<ServerResponse, SseClient>()
  private readonly auth: HouseHttpAuth
  private readonly handler: HouseHttpHandler
  private unsubscribe: (() => void) | undefined
  private unsubscribeLogs: (() => void) | undefined
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly core: HouseHttpCore, private readonly options: HouseHttpOptions = {}) {
    this.auth = new HouseHttpAuth(options.dataDir ?? core.dataDir)
    const staticDir = options.staticDir ?? fileURLToPath(new URL('./house-web/', import.meta.url))
    const consoleHandler = houseHttpHandler({ core, auth: this.auth, staticDir: resolve(staticDir),
      events: (req, res) => this.addClient(req, res), features: options.features, onError: options.onError })
    this.handler = options.wrapHandler?.(consoleHandler) ?? observeHouseHttp(consoleHandler, core.logger)
  }

  start(config?: WebUi): Promise<void> { return this.serial(() => this.apply(config ?? this.core.getConfig().webUi)) }
  reconfigure(config: WebUi): Promise<void> { return this.serial(() => this.apply(config)) }
  address(): AddressInfo | null {
    const address = this.listener?.server.address()
    return typeof address === 'object' ? address : null
  }

  stop(): Promise<void> {
    return this.serial(async () => {
      const listener = this.listener
      this.listener = undefined
      this.unsubscribe?.()
      this.unsubscribe = undefined
      this.unsubscribeLogs?.()
      this.unsubscribeLogs = undefined
      if (this.heartbeat) clearInterval(this.heartbeat)
      this.heartbeat = undefined
      if (listener) await this.close(listener.server)
    })
  }

  private serial(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => {})
    return run
  }

  private async bind(config: WebUi): Promise<Listener> {
    const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
      const current = this.listener
      if (current?.server !== server) { res.writeHead(503, { Connection: 'close' }).end(); return }
      const path = req.url?.split('?', 1)[0]
      const sensitive = path === logsPrefix || path?.startsWith(`${logsPrefix}/`) || path === HOUSE_API_ROUTES.events.path
        || path === HOUSE_API_ROUTES.getSettings.path
      const loopback = isHouseLoopbackHost(current.config.host)
      if (!this.auth.required && ((loopback && !loopbackAuthority(req.headers.host)) || (!loopback && sensitive))) {
        res.writeHead(403, { Connection: 'close' }).end()
        return
      }
      void this.handler(req, res)
    })
    await listen(server, config)
    server.on('error', error => this.options.onError?.(error))
    return { server, config }
  }

  private async apply(next: WebUi) {
    const config = { ...next }
    const previous = this.listener
    const previousPasscode = previous?.config.passcode
    const move = !previous || previous.config.host !== config.host || previous.config.port !== config.port
    let candidate: Listener | undefined
    let previousClosed = false
    try {
      if (move) {
        try { candidate = await this.bind(config) }
        catch (error) {
          // Wildcard/loopback rebinding on the same port can overlap our own socket.
          if (!previous || config.port !== this.address()?.port
              || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
          await this.close(previous.server)
          previousClosed = true
          candidate = await this.bind(config)
        }
      }
      this.core.logger?.protect(config.passcode)
      if (await this.auth.configure(config.passcode)) this.closeClients()
    } catch (error) {
      if (candidate) await this.close(candidate.server)
      if (previous && previousClosed) {
        try { this.listener = await this.bind(previous.config) }
        catch (rollback) {
          this.listener = undefined
          throw new Error('房屋服务重绑失败，且未能恢复原监听', { cause: new AggregateError([error, rollback]) })
        }
      }
      const code = (error as NodeJS.ErrnoException).code
      if (move && code === 'EADDRINUSE') throw new Error(`房屋端口 ${config.port} 已被占用${previous ? '，保留原监听' : ''}`, { cause: error })
      throw error
    }
    if (candidate) this.listener = candidate
    else if (previous) previous.config = config
    if (!this.unsubscribe) this.unsubscribe = this.core.subscribe(event => this.broadcast(event))
    this.unsubscribeLogs ??= this.core.logger?.subscribe(entry => this.broadcast({ type: 'log', data: entry }))
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.send(': heartbeat\n\n'), heartbeatMs)
      this.heartbeat.unref()
    }
    if (!config.passcode && !isHouseLoopbackHost(config.host) && (move || previousPasscode !== config.passcode)) {
      const warn = this.options.warn ?? console.warn
      warn('\u001b[33m房屋服务监听非本机地址且未设置口令\u001b[0m')
    }
    if (previous && candidate && !previousClosed) await this.close(previous.server)
  }

  private addClient(req: IncomingMessage, res: ServerResponse) {
    const server = this.listener!.server
    req.socket.setNoDelay(true)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no' })
    this.clients.set(res, { server, cookie: req.headers.cookie })
    res.once('close', () => this.clients.delete(res))
    res.write(': connected\n\n')
  }

  private broadcast(event: HouseCoreEvent) {
    if (browserEvents.has(event.type)) this.send(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`)
  }

  private send(frame: string) {
    for (const [res, client] of this.clients) {
      if (!this.auth.allows(client.cookie)) { this.clients.delete(res); res.end() }
      else if (res.writableLength > maxPendingSseBytes) { this.clients.delete(res); res.destroy() }
      else res.write(frame)
    }
  }

  private closeClients(server?: Server) {
    for (const [res, client] of this.clients) if (!server || client.server === server) {
      this.clients.delete(res)
      res.end()
    }
  }

  private async close(server: Server) {
    this.closeClients(server)
    const deadline = setTimeout(() => server.closeAllConnections(), 1_000)
    deadline.unref()
    try {
      await new Promise<void>(resolve => server.close(() => resolve()))
    } finally { clearTimeout(deadline) }
  }
}
