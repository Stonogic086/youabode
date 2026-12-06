import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { performance } from 'node:perf_hooks'
import { HOUSE_API_ROUTES } from '../house-web/core/http-protocol.js'
import type { HouseHttpHandler } from './http-server.js'
import { errorDetails, safeErrorCode, safeStack } from './log-redaction.js'
import { houseLogContext, type HouseLogContext, type HouseLogger } from './logger.js'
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

export function observeHouseHttp(dispatch: HouseHttpHandler, logger?: HouseLogger, log?: (entry: HouseSidecarRequestLog) => void): HouseHttpHandler {
  return (req, res) => {
    const path = req.url?.split('?', 1)[0] ?? ''
    const route = path === '/v1' || path.startsWith('/v1/') ? houseV1RoutePath(path) : consolePaths.has(path) ? path
      : path.startsWith(consolePrefix) ? `${consolePrefix}unknown` : path === '/' ? '/' : '/static'
    const context: HouseLogContext = { req: randomUUID() }
    const start = performance.now()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Request-Id', context.req)
    res.once('close', () => {
      const status = res.writableFinished ? res.statusCode : 499
      const elapsedMs = Math.round(performance.now() - start)
      try {
        log?.({ requestId: context.req, path: route, status, elapsedMs, apiMajor: 1,
          ...(context.scope && { scopeHash: context.scope.slice(0, 8) }) })
      } catch { /* Observability must not affect request processing. */ }
      if (status >= 500) {
        logger?.emit('internal', { route, status, error: errorDetails(context.fault).error, stack: safeStack(context.fault) }, context)
      } else if (status >= 400) {
        logger?.emit('rejected', { route, status, code: status === 499 ? 'client_closed' : safeErrorCode(context.code), elapsedMs }, context)
      } else logger?.emit('completed', { route, status, elapsedMs }, context)
    })
    return houseLogContext.run(context, async () => {
      try { await dispatch(req, res) }
      catch (error) {
        context.fault = error
        req.resume()
        if (res.headersSent || res.destroyed) res.destroy()
        else res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'internal_error' }))
      }
    })
  }
}

export function sidecarHttpRoutes(v1: V1Handler, consoleEnabled: boolean, log?: (entry: HouseSidecarRequestLog) => void, logger?: HouseLogger) {
  const active = new Set<Promise<void>>()
  const logKey = randomBytes(32)
  function wrapHandler(editor: HouseHttpHandler): HouseHttpHandler {
    return observeHouseHttp(async (req, res) => {
      const path = req.url?.split('?', 1)[0] ?? ''
      const context = houseLogContext.getStore()!
      const dispatch = async () => {
        if (path === '/v1' || path.startsWith('/v1/')) return v1(req, res, scope => {
          context.scope = createHmac('sha256', logKey).update(scope).digest('hex')
        })
        if (path.startsWith(consolePrefix) && (!consoleEnabled || req.headers.authorization !== undefined)) {
          context.code = 'forbidden'
          req.resume()
          res.writeHead(403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'forbidden' }))
          return
        }
        return editor(req, res)
      }
      const pending = dispatch()
      active.add(pending)
      try { await pending } finally { active.delete(pending) }
    }, logger, log)
  }
  // Called after listener & sockets close: a disconnected client's storage work may still be running.
  return { wrapHandler, drain: async () => { await Promise.allSettled(active) } }
}
