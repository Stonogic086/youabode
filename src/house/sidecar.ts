import { defaultHouseDataDir } from './storage.js'
import { fileURLToPath } from 'node:url'
import { HouseCore } from './core.js'
import { HouseHttpServer, isHouseLoopbackHost } from './http-server.js'
import { HOUSE_DEFAULT_WEB_UI } from './settings.js'
import { acquireSidecarDirectory, HouseSidecarStartupError } from './sidecar-directory.js'
import { sidecarHttpRoutes, type HouseSidecarRequestLog } from './sidecar-http.js'
import { resolveHouseV1Features } from './v1-protocol.js'
import { createHouseV1Handler } from './v1-routes.js'

export type { HouseSidecarRequestLog }
export interface HouseSidecarOptions {
  dataDir?: string
  host?: string
  port?: number
  token?: string
  webuiPassword?: string
  features?: readonly string[]
  staticDir?: string
  now?: () => number
  log?(entry: HouseSidecarRequestLog): void
}
export interface HouseSidecar {
  readonly url: string
  readonly core: HouseCore
  close(): Promise<void>
}

/** Starts one CLI/ESM runtime; resolves only after storage recovery and a successful HTTP bind. */
export async function createHouseSidecar(options: HouseSidecarOptions = {}): Promise<HouseSidecar> {
  const token = options.token
  if (!token || token.includes(',') || !/^[\x21-\x7e]{1,4096}$/u.test(token)) {
    throw new HouseSidecarStartupError('Set a nonempty Bearer token with --token or HOUSE_API_TOKEN (printable ASCII, no spaces or commas).')
  }
  const host = options.host ?? HOUSE_DEFAULT_WEB_UI.host
  const port = options.port ?? HOUSE_DEFAULT_WEB_UI.port
  if (!host.trim() || host !== host.trim() || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new HouseSidecarStartupError('Specify a host and an integer port in 0..65535.')
  }
  const passcode = options.webuiPassword ?? HOUSE_DEFAULT_WEB_UI.passcode
  if (passcode.length > 512 || passcode === token || (passcode && !passcode.trim())) {
    throw new HouseSidecarStartupError('Use a distinct WebUI password of at most 512 characters.')
  }
  const features = resolveHouseV1Features(options.features)
  const directory = options.dataDir ?? defaultHouseDataDir()
  if (!directory.trim()) throw new HouseSidecarStartupError('Specify a nonempty House dataDir.')
  const staticDir = options.staticDir ?? fileURLToPath(new URL('./house-web/', import.meta.url))
  const lock = await acquireSidecarDirectory(directory, staticDir)
  let core: HouseCore | undefined
  let server: HouseHttpServer | undefined
  let routes: ReturnType<typeof sidecarHttpRoutes> | undefined
  let closing: Promise<void> | undefined
  const close = () => closing ??= (async () => {
    try {
      try { await server?.stop() } finally { await routes?.drain() }
    } finally {
      try { await core?.stop() } finally { lock.release() }
    }
  })()
  try {
    core = new HouseCore({ dataDir: lock.dataDir, now: options.now })
    await core.start()
    const v1 = createHouseV1Handler({ core, token, features, now: options.now })
    const editorEnabled = !!passcode || isHouseLoopbackHost(host)
    routes = sidecarHttpRoutes(v1, editorEnabled, options.log)
    server = new HouseHttpServer(core, { staticDir, wrapHandler: routes.wrapHandler,
      // If no password is set the sidecar disables non-loopback console API requests entirely.
      warn: () => {} })
    await server.start({ host: host === '[::1]' ? '::1' : host, port, passcode })
    const address = server.address()!
    return { url: `http://${address.family === 'IPv6' ? `[${address.address}]` : address.address}:${address.port}`, core, close }
  } catch (error) {
    await close()
    throw error
  }
}
