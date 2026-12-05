import { z } from 'zod'
import { v1Identity, v1Input } from './v1-protocol.js'

const scope = { scope: v1Identity }
const current = { ...scope, epoch: z.number().int().min(0) }
const event = { ...current, eventId: v1Identity }
const actorLabel = z.string().trim().max(128).optional()
const limit = z.number().positive().refine(Number.isInteger).optional()

export const HOUSE_V1_L2_OPTIONS = { claimLimit: true } as const

export const V1_L2_INPUTS = {
  state: v1Input(z.strictObject(scope)),
  ingress: v1Input(z.strictObject({ ...event, addressed: z.boolean(), text: z.string().trim().min(1).max(2048), actorLabel })),
  wake: v1Input(z.strictObject({ ...event, actorLabel, claimPending: z.boolean().optional(), limit })),
  claim: v1Input(z.strictObject({ ...current, requestId: v1Identity, trigger: z.enum(['background', 'inbound']), limit })),
  settle: v1Input(z.strictObject({ ...current, receipt: v1Identity, outcome: z.enum(['delivered', 'defer']) })),
  reanchor: v1Input(z.strictObject({ ...current, changeId: v1Identity })),
}

export type V1L2Input<Op extends keyof typeof V1_L2_INPUTS> = ReturnType<typeof V1_L2_INPUTS[Op]>

export interface HouseV1L2Message {
  receivedAt: string
  text: string
  actorLabel?: string
}

export interface HouseV1L2Batch {
  receipt: string
  expiresAt: string
  messages: HouseV1L2Message[]
}
