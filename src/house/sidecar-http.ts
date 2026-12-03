import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { performance } from 'node:perf_hooks'
import { HOUSE_API_ROUTES } from '../house-web/core/http-protocol.js'
import type { HouseHttpHandler } from './http-server.js'
import { houseV1RoutePath } from './v1-protocol.js'

export interface HouseSidecarRequestLog {
  requestId: string
  path: string
  status: number
  elapsedMs: number
  apiMajor: 1
  scopeHash?: string
}

const consolePaths = new Set<string>(Object.values(HOUSE_API_ROUTES).map(route => route.path))
const consolePrefix = HOUSE_API_ROUTES.state.path.slice(0, HOUSE_API_ROUTES.state.path.lastIndexOf('/') + 1)
type V1Handler = (req: IncomingMessage, res: ServerResponse, onScope: (scope: string) => void) => Promise<void>

export function sidecarHttpRoutes(v1: V1Handler, consoleEnabled: boolean, log?: (entry: HouseSidecarRequestLog) => void) {
  const active = new Set<Promise<void>>()
  const logKey = randomBytes(32)
  function wrapHandler(editor: HouseHttpHandler): HouseHttpHandler {
    return async (req, res) => {
      const path = req.url?.split('?', 1)[0] ?? ''
      const machine = path === '/v1' || path.startsWith('/v1/')
      const requestId = randomUUID()
      const start = performance.now()
      let scopeHash: string | undefined
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Request-Id', requestId)
      if (log) res.once('close', () => {
        // Even a path (not just a query) may contain client-provided text or a credential.
        const route = machine ? houseV1RoutePath(path) : consolePaths.has(path) ? path
          : path.startsWith(consolePrefix) ? `${consolePrefix}unknown` : path === '/' ? '/' : '/static'
        try { log({ requestId, path: route, status: res.writableFinished ? res.statusCode : 499,
          elapsedMs: Math.round(performance.now() - start), apiMajor: 1, ...(scopeHash && { scopeHash }) }) }
        catch { /* Observability must not affect request processing. */ }
      })
      const dispatch = async () => {
        if (machine) return v1(req, res, scope => {
          if (log) scopeHash = createHmac('sha256', logKey).update(scope).digest('hex')
        })
        if (path.startsWith(consolePrefix) && (!consoleEnabled || req.headers.authorization !== undefined)) {
          req.resume()
          res.writeHead(403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'forbidden' }))
          return
        }
        return editor(req, res)
      }
      const pending = dispatch()
      active.add(pending)
      try { await pending }
      catch {
        req.resume()
        if (res.headersSent || res.destroyed) res.destroy()
        else res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'internal_error' }))
      } finally { active.delete(pending) }
    }
  }
  // Called after listener & sockets close: a disconnected client's storage work may still be running.
  return { wrapHandler, drain: async () => { await Promise.allSettled(active) } }
}
