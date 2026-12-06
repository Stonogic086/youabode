import { readFile, realpath } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { HOUSE_API_ROUTES, type HouseApiRequests } from '../house-web/core/http-protocol.js'
import { HouseConflictError, HouseValidationError, type HouseCoreEvent } from './core-contract.js'
import type { HouseHttpAuth } from './http-auth.js'
import { renderHouseL3Png } from './http-l3-png.js'
import { houseLogContext } from './logger.js'
import type { HouseCore } from './core.js'

export type HouseHttpCore = Pick<HouseCore, 'dataDir' | 'getConfig' | 'bootstrap' | 'state' | 'getDraft' | 'saveDraft' | 'deleteDraft'
  | 'previewPublish' | 'publish' | 'getTemplates' | 'saveSchedule' | 'saveBakedPrompts' | 'saveAgentProfile' | 'subscribe'>
  & Partial<Pick<HouseCore, 'logger' | 'diagnosticSummary' | 'getSettings' | 'saveSettings'>>

export interface HouseHttpRoutes {
  core: HouseHttpCore
  auth: HouseHttpAuth
  staticDir: string
  events(req: IncomingMessage, res: ServerResponse): void
  features?: readonly string[]
  onError?(error: unknown): void
}

export type { HouseCoreEvent }
const maxBodyBytes = 1024 * 1024
const api = Object.entries(HOUSE_API_ROUTES) as [keyof typeof HOUSE_API_ROUTES, typeof HOUSE_API_ROUTES[keyof typeof HOUSE_API_ROUTES]][]
const apiRoot = HOUSE_API_ROUTES.bootstrap.path.slice(0, HOUSE_API_ROUTES.bootstrap.path.lastIndexOf('/') + 1)
const socketSecure = (req: IncomingMessage) => (req.socket as { encrypted?: boolean }).encrypted === true

/** Carries the HTTP status and public error code returned by a house route. */
class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

const badJson = () => new RequestError(400, 'invalid_request', '请求必须是符合接口的 JSON 对象')
const tooLarge = () => new RequestError(413, 'body_too_large', '请求体超过 1 MiB')
const notFound = () => new RequestError(404, 'not_found', '未找到请求的资源')
const unauthorized = () => new RequestError(401, 'unauthorized', '请解锁房屋控制台')

function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
}

function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers['sec-fetch-site']
  if (site === 'same-origin') return true // A same-origin reverse proxy may rewrite Host.
  if (site && site !== 'none') return false
  const origin = req.headers.origin
  if (!origin) return true // Non-browser/local clients need not send browser headers.
  if (!req.headers.host || origin === 'null') return false
  try {
    const parsed = new URL(origin)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.origin === new URL(`${parsed.protocol}//${req.headers.host}`).origin
  } catch { return false }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const nullableString = (value: unknown) => value === undefined || value === null || typeof value === 'string'
const numericVersion = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

async function readBody<K extends keyof HouseApiRequests>(req: IncomingMessage, key: K): Promise<HouseApiRequests[K]> {
  if (Number(req.headers['content-length']) > maxBodyBytes) throw tooLarge()
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') throw badJson()
  const parts: Buffer[] = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length
    if (length > maxBodyBytes) throw tooLarge()
    parts.push(chunk)
  }
  let value: unknown
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))) }
  catch { throw badJson() }
  if (!isRecord(value)) throw badJson()
  const valid = {
    verifyPasscode: typeof value.passcode === 'string',
    saveAgentProfile: nullableString(value.agentName) && nullableString(value.avatarUrl),
    saveBakedPrompts: typeof value.text === 'string' && (value.kind === 'l1'
      || (value.kind === 'roomView' && typeof value.roomId === 'string' && typeof value.entryKey === 'string')
      || (value.kind === 'furnitureView' && typeof value.anchorId === 'string')),
    saveDraft: isRecord(value.blueprint) && nullableString(value.expectedDraftUpdatedAt),
    previewPublish: isRecord(value.blueprint) && numericVersion(value.expectedPublishedRevision),
    publish: isRecord(value.blueprint) && numericVersion(value.expectedPublishedRevision),
    saveSettings: Object.keys(value).length === 1 && isRecord(value.commands) && Object.keys(value.commands).length === 2
      && typeof value.commands.status === 'string' && typeof value.commands.wake === 'string',
    setLogDebug: typeof value.enabled === 'boolean' && Object.keys(value).length === 1,
    saveSchedule: Array.isArray(value.slots) && value.slots.every(isRecord)
      && (value.timeZone === undefined || typeof value.timeZone === 'string')
      && nullableString(value.expectedUpdatedAt),
  }
  if (!valid[key]) throw badJson()
  return value as unknown as HouseApiRequests[K]
}

const staticTypes: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
}

function inside(root: string, file: string) {
  const path = relative(root, file)
  return !!path && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, rawPath: string, dir: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw notFound()
  let path: string
  try { path = decodeURIComponent(rawPath) }
  catch { throw notFound() }
  if (path === '/') path = '/index.html'
  if (/[%\\\0]/u.test(path) || path.split('/').some(part => part.startsWith('.'))) throw notFound()
  const contentType = staticTypes[extname(path)]
  if (!contentType) throw notFound()
  try {
    const root = await realpath(dir)
    const file = await realpath(resolve(root, `.${path}`))
    if (!inside(root, file)) throw notFound()
    const body = await readFile(file)
    res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length })
      .end(req.method === 'HEAD' ? undefined : body)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw notFound()
    throw error
  }
}

export function houseHttpHandler({ core, auth, staticDir, events, features, onError }: HouseHttpRoutes) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const path = req.url?.split('?', 1)[0] ?? ''
      if (!path.startsWith('/') || path.startsWith('//')) throw notFound()
      if (!path.startsWith(apiRoot)) return await serveStatic(req, res, path, staticDir)
      const key = api.find(([, route]) => route.path === path && route.method === req.method)?.[0]
      const authenticate = () => { if (!auth.allows(req.headers.cookie)) throw unauthorized() }
      if (key !== 'verifyPasscode') authenticate()
      if (!key) {
        const allowed = api.filter(([, route]) => route.path === path).map(([, route]) => route.method)
        if (!allowed.length) throw notFound()
        res.setHeader('Allow', allowed.join(', '))
        throw new RequestError(405, 'method_not_allowed', '请求方法不受支持')
      }
      const protectedRead = key === 'logs' || key === 'exportLogs' || key === 'getSettings'
      const protectedRoute = protectedRead || key === 'setLogDebug' || key === 'saveSettings'
      if (protectedRoute && req.headers.authorization !== undefined) throw new RequestError(403, 'forbidden', '请解锁房屋控制台')
      if ((req.method !== 'GET' || protectedRead || key === 'events') && !sameOrigin(req)) throw new RequestError(403, 'cross_origin', '请从房屋控制台同源页面提交')
      const authenticatedBody = async <K extends Exclude<keyof HouseApiRequests, 'verifyPasscode'>>(route: K) => {
        const body = await readBody(req, route)
        authenticate() // A slow upload can span a passcode rotation.
        return body
      }
      switch (key) {
        case 'verifyPasscode': {
          if (!auth.required) throw notFound()
          const { passcode } = await readBody(req, key)
          const cookie = auth.verify(passcode, socketSecure(req))
          if (!cookie) throw unauthorized()
          res.writeHead(204, { 'Set-Cookie': cookie }).end()
          return
        }
        case 'bootstrap': return json(res, await core.bootstrap())
        case 'state': return json(res, await core.state())
        case 'events': return events(req, res)
        case 'getDraft': return json(res, await core.getDraft())
        case 'saveDraft': return json(res, await core.saveDraft(await authenticatedBody(key)))
        case 'deleteDraft':
          await core.deleteDraft()
          res.writeHead(204).end()
          return
        case 'previewPublish': return json(res, await core.previewPublish(await authenticatedBody(key)))
        case 'publish': return json(res, await core.publish(await authenticatedBody(key)))
        case 'templates': return json(res, await core.getTemplates())
        case 'saveBakedPrompts': return json(res, await core.saveBakedPrompts(await authenticatedBody(key)))
        case 'saveAgentProfile': return json(res, await core.saveAgentProfile(await authenticatedBody(key)))
        case 'saveSchedule': return json(res, await core.saveSchedule(await authenticatedBody(key)))
        case 'getSettings': {
          if (!core.getSettings) throw notFound()
          return json(res, await core.getSettings())
        }
        case 'saveSettings': {
          if (!core.saveSettings) throw notFound()
          return json(res, await core.saveSettings(await authenticatedBody(key)))
        }
        case 'logs': {
          if (!core.logger || !core.diagnosticSummary) throw notFound()
          const summary = core.diagnosticSummary(features)
          return json(res, { entries: core.logger.recent(), debug: summary.debug, summary })
        }
        case 'setLogDebug': {
          if (!core.logger) throw notFound()
          return json(res, core.logger.setDebug((await authenticatedBody(key)).enabled))
        }
        case 'exportLogs': {
          if (!core.logger || !core.diagnosticSummary) throw notFound()
          const summary = core.diagnosticSummary(features)
          return json(res, { entries: await core.logger.history(), summary })
        }
        case 'exportL3': {
          const { publishedBlueprint, bakedHouse } = await core.bootstrap()
          const png = publishedBlueprint && bakedHouse && renderHouseL3Png(publishedBlueprint, bakedHouse)
          if (!png) throw notFound()
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length }).end(png)
          return
        }
      }
    } catch (error) {
      req.resume()
      const context = houseLogContext.getStore()
      if (context) {
        if (error instanceof RequestError) context.code = error.code
        else if (error instanceof HouseConflictError || error instanceof HouseValidationError) context.code = error.body.code
        else context.fault = error
      }
      if (res.destroyed || res.headersSent) { res.destroy(); return }
      if (error instanceof RequestError) {
        if (error.status === 413) res.setHeader('Connection', 'close')
        return json(res, { code: error.code, message: error.message }, error.status)
      }
      if (error instanceof HouseConflictError) return json(res, error.body, 409)
      if (error instanceof HouseValidationError) return json(res, error.body, 400)
      try { onError?.(error) } catch { /* Keep request failure handling independent of the observer. */ }
      return json(res, { code: 'internal_error', message: '房屋服务处理请求失败' }, 500)
    }
  }
}
