import { z } from 'zod'

const PERSONA_HOUSE_MOVE_TOOL = 'position_move'

/** Host-owned identity fields are never part of the model's tool schema. */
export const v1Identity = z.string().min(1).max(512).refine(value => value.trim().length > 0)
export const HOUSE_V1_MOVE_ARGS = z.strictObject({
  room: z.string().optional(), anchor: z.string().optional(), activity: z.string().optional(),
})
export const HOUSE_V1_MOVE_DESCRIPTION = '在房屋内移动落脚点或进行活动。不填参数可查看当前位置与可用选项。'
export const HOUSE_V1_TOOL: { name: typeof PERSONA_HOUSE_MOVE_TOOL; description: string; parameters: Record<string, unknown> } = {
  name: PERSONA_HOUSE_MOVE_TOOL, description: HOUSE_V1_MOVE_DESCRIPTION, parameters: z.toJSONSchema(HOUSE_V1_MOVE_ARGS),
}
export const HOUSE_V1_COMMANDS = [{ name: '/状态', kind: 'status' }] as const

export const HOUSE_V1_SNAPSHOT_DEFAULTS = {
  recentWindowHours: 12,
  maxRecentEvents: 8,
  remodelStickyTurns: 3,
  remodelStickyMinutes: 30,
} as const

export const HOUSE_V1_SNAPSHOT_OPTIONS = z.strictObject({
  recentWindowHours: z.number().int().min(0).max(24).optional(),
  maxRecentEvents: z.number().int().min(0).max(20).optional(),
  remodelStickyTurns: z.number().int().min(0).max(10).optional(),
  remodelStickyMinutes: z.number().int().min(0).max(1440).optional(),
  touchActivity: z.boolean().optional(),
})
export type HouseV1SnapshotOptions = z.infer<typeof HOUSE_V1_SNAPSHOT_OPTIONS>

export function v1Input<T>(schema: z.ZodType<T>): (body: unknown) => T {
  return body => {
    const parsed = schema.safeParse(body)
    if (!parsed.success) throw new HouseV1Error(400, 'invalid_request')
    return parsed.data
  }
}

export const HOUSE_V1_INPUTS = {
  context: v1Input(z.strictObject({ scope: v1Identity, turnId: v1Identity, mode: z.enum(['snapshot', 'delta']),
    layout: z.enum(['split', 'singleTurn']).optional(), snapshot: HOUSE_V1_SNAPSHOT_OPTIONS.optional(),
  }).superRefine((value, ctx) => {
    if (value.mode !== 'snapshot' && value.snapshot !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['snapshot'], message: 'snapshot options require snapshot mode' })
    }
  })),
  ingress: v1Input(z.strictObject({ scope: v1Identity, eventId: v1Identity, text: z.string().optional(),
    shape: z.enum(['plain', 'addressedPlain', 'other']), addressed: z.boolean(), actorLabel: z.string().max(256).optional() })),
  move: v1Input(z.strictObject({ scope: v1Identity, turnId: v1Identity, callId: v1Identity, args: HOUSE_V1_MOVE_ARGS })),
  complete: v1Input(z.strictObject({ scope: v1Identity, turnId: v1Identity, receipt: v1Identity, completedAt: z.iso.datetime({ offset: true }) })),
}

export interface HouseV1Features { cmd: boolean; move: boolean; delta: boolean; assets: boolean; events: boolean; l2?: boolean }
export function resolveHouseV1Features(names: readonly string[] = ['cmd', 'move']): HouseV1Features {
  const features: HouseV1Features = { cmd: false, move: false, delta: false, assets: false, events: false }
  for (const name of names) {
    if (name !== 'cmd' && name !== 'move' && name !== 'delta' && name !== 'assets' && name !== 'l2') throw new Error('unsupported_house_feature')
    features[name] = true
  }
  return features
}

export type HouseV1ContextRequest = ReturnType<typeof HOUSE_V1_INPUTS.context>
export type HouseV1IngressRequest = ReturnType<typeof HOUSE_V1_INPUTS.ingress>
export type HouseV1MoveRequest = ReturnType<typeof HOUSE_V1_INPUTS.move>
export type HouseV1CompleteRequest = ReturnType<typeof HOUSE_V1_INPUTS.complete>
export interface HouseV1MetaResponse {
  apiMajor: 1; ready: true; published: boolean; features: HouseV1Features
  commands: readonly (typeof HOUSE_V1_COMMANDS[number])[]; toolSchema?: typeof HOUSE_V1_TOOL
  snapshotDefaults: typeof HOUSE_V1_SNAPSHOT_DEFAULTS
  l2Options?: { claimLimit: boolean }
}
export interface HouseV1Image { id: string; mimeType: 'image/png' }
export interface HouseV1ContextResponse {
  systemBlock: string; systemRev: string; turnBlock: string; images: HouseV1Image[]; receipt?: string
}
export interface HouseV1IngressResponse { decision: 'pass' | 'reply' | 'suppress'; replyText?: string; images?: HouseV1Image[] }
export interface HouseV1MoveResponse {
  ok: boolean; moveType: 'room_change' | 'same_room' | 'activity' | 'help' | 'rejected'; feedbackText: string
}
export interface HouseV1CompleteResponse { applied: true }

const l2Paths = [
  '/v1/l2/state', '/v1/l2/ingress', '/v1/l2/wake', '/v1/l2/ready',
  '/v1/l2/claim', '/v1/l2/settle', '/v1/l2/reanchor',
] as const

export type V1L2Route = typeof l2Paths[number]

export function isV1L2Route(path: string): path is V1L2Route {
  return (l2Paths as readonly string[]).includes(path)
}

/** Only known route templates, never raw query/asset identifiers, may reach a request log. */
export function houseV1RoutePath(url: string): string {
  const path = url.split('?', 1)[0]!
  if (/^\/v1\/assets\/[^/]+$/u.test(path)) return '/v1/assets/:id'
  if (isV1L2Route(path)) return path
  const op = path.slice(4)
  return path.startsWith('/v1/') && (op === 'meta' || op === 'events' || Object.hasOwn(HOUSE_V1_INPUTS, op)) ? path : '/v1/unknown'
}

/** A machine error only exposes a low-cardinality code, never the request body. */
export class HouseV1Error extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
