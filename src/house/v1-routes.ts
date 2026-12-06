import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { houseLogContext } from './logger.js'
import type { HouseCore } from './core.js'
import { createHouseV1Assets } from './v1-assets.js'
import { dispatchV1L2 } from './v1-l2-routes.js'
import { HOUSE_V1_L2_OPTIONS } from './v1-l2-protocol.js'
import { v1Hash } from './v1-idempotency.js'
import {
  HOUSE_V1_INPUTS, HOUSE_V1_SNAPSHOT_DEFAULTS, HOUSE_V1_TOOL, HouseV1Error, houseV1RoutePath, isV1L2Route,
  type HouseV1ContextResponse, type HouseV1Features, type HouseV1MetaCommand, type HouseV1MetaResponse,
} from './v1-protocol.js'

const bodyLimit = 64 * 1024
const tokenBytes = (text: string): Buffer => createHash('sha256').update(text).digest()
const invalidBody = () => new HouseV1Error(400, 'invalid_request')
const tooLarge = () => new HouseV1Error(413, 'body_too_large')
const forbidden = () => new HouseV1Error(403, 'feature_disabled')

async function v1Body(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') throw invalidBody()
  if (Number(req.headers['content-length']) > bodyLimit) throw tooLarge()
  const parts: Buffer[] = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length
    if (bytes > bodyLimit) throw tooLarge()
    parts.push(chunk)
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))) }
  catch { throw invalidBody() }
}

function sendV1Json(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body))
}

export interface HouseV1HandlerOptions { core: HouseCore; token: string; features: HouseV1Features; now?: () => number }

/** Machine-only bearer router. The console cookie never grants access; no chat text is logged. */
export function createHouseV1Handler({ core, token, features, now = Date.now }: HouseV1HandlerOptions) {
  if (!token.trim()) throw new Error('missing_house_api_token')
  if (features.events) throw new Error('unsupported_house_feature')
  const credential = tokenBytes(token)
  const tokenId = credential.toString('hex')
  const assets = createHouseV1Assets(core, now)
  return async (req: IncomingMessage, res: ServerResponse, onScope?: (scope: string) => void): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const bearer = /^Bearer +([^\s,]+)$/iu.exec(req.headers.authorization ?? '')?.[1]
      if (!bearer || !timingSafeEqual(credential, tokenBytes(bearer))) {
        res.setHeader('WWW-Authenticate', 'Bearer')
        throw new HouseV1Error(401, 'unauthorized')
      }
      const path = req.url?.split('?', 1)[0] ?? ''
      const route = houseV1RoutePath(path)
      if (route === '/v1/unknown') throw new HouseV1Error(404, 'not_found')
      const method = route === '/v1/meta' || route === '/v1/events' || route === '/v1/assets/:id' || route === '/v1/l2/ready' ? 'GET' : 'POST'
      if (req.method !== method) {
        res.setHeader('Allow', method)
        throw new HouseV1Error(405, 'method_not_allowed')
      }
      if (route === '/v1/meta') {
        const { published, commands: aliases } = await core.v1MetaState()
        const commands: HouseV1MetaCommand[] = []
        if (features.cmd) commands.push({ name: aliases.status, kind: 'status' })
        if (features.l2) commands.push({ name: aliases.wake, kind: 'force_wake' })
        return sendV1Json(res, { apiMajor: 1, ready: true, published, features,
          commands, ...(features.move && { toolSchema: HOUSE_V1_TOOL }),
          snapshotDefaults: HOUSE_V1_SNAPSHOT_DEFAULTS,
          ...(features.l2 && { l2Options: HOUSE_V1_L2_OPTIONS }),
        } satisfies HouseV1MetaResponse)
      }
      if (route === '/v1/events') throw forbidden()
      if (route === '/v1/assets/:id') {
        if (!features.assets) throw forbidden()
        const image = await assets.get(path.slice('/v1/assets/'.length))
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length }).end(image)
        return
      }
      if ((route === '/v1/move' && !features.move) || (route === '/v1/ingress' && !features.cmd)
        || (route === '/v1/complete' && !features.delta)) throw forbidden()
      if (isV1L2Route(route)) {
        if (!features.l2) throw forbidden()
        return sendV1Json(res, await dispatchV1L2(core, route, tokenId, method === 'GET' ? null : await v1Body(req), onScope))
      }
      const body = await v1Body(req)
      const parse = <T extends { scope: string }>(validate: (body: unknown) => T): { input: T; session: string } => {
        const input = validate(body)
        onScope?.(input.scope)
        return { input, session: v1Hash([tokenId, input.scope]) }
      }
      if (route === '/v1/context') {
        const { input, session } = parse(HOUSE_V1_INPUTS.context)
        if (input.mode === 'delta' && !features.delta) throw forbidden()
        const { systemBlock, systemRev, turnBlock, publishedRevision, commitToken } = await core.readV1Context(session, {
          mode: input.mode, layout: input.layout, snapshot: input.snapshot, move: features.move, turnId: input.turnId,
        })
        const response: HouseV1ContextResponse = { systemBlock, systemRev, turnBlock,
          images: features.assets && publishedRevision ? [assets.issue(publishedRevision)] : [] }
        if (input.mode === 'delta' && commitToken) {
          const issued = await core.runV1Command({ session, op: 'issue', turnId: input.turnId, cursor: commitToken })
          if (!('receipt' in issued)) throw new Error('unexpected_receipt_result')
          response.receipt = issued.receipt
        }
        return sendV1Json(res, response)
      }
      if (route === '/v1/ingress') return sendV1Json(res, await core.runV1Command({ op: 'ingress', ...parse(HOUSE_V1_INPUTS.ingress) }))
      if (route === '/v1/move') return sendV1Json(res, await core.runV1Command({ op: 'move', ...parse(HOUSE_V1_INPUTS.move) }))
      return sendV1Json(res, await core.runV1Command({ op: 'complete', ...parse(HOUSE_V1_INPUTS.complete) }))
    } catch (error) {
      req.resume()
      const known = error instanceof HouseV1Error
      const context = houseLogContext.getStore()
      if (context) {
        if (known) context.code = error.code
        else context.fault = error
      }
      if (res.headersSent || res.destroyed) { res.destroy(); return }
      // Drain rejected uploads without buffering. Closing mid-upload can reset the socket before the client receives its 413.
      return sendV1Json(res, { code: known ? error.code : 'internal_error' }, known ? error.status : 500)
    }
  }
}
