import type { HouseConflict, HouseErrorBody, HouseEvent } from '../house-web/core/http-protocol.js'
import type { ScheduleIssue } from '../house-web/core/schedule-validator.js'
import type { HouseLogger } from './logger.js'
import type { HouseSettingsPatch } from './settings.js'
import type { ValidationIssue } from './types.js'

export interface HouseCoreOptions {
  dataDir?: string
  now?: () => number
  config?: HouseSettingsPatch
  logger?: HouseLogger
  onError?: (error: unknown) => void
}

export type HouseCoreEvent = HouseEvent
  | { type: 'dnd.ended'; data: Record<string, never> }
  | { type: 'schedule.switched'; data: { slotId: string } }

/** Carries the current draft, published revision or schedule when a write used a stale version. */
export class HouseConflictError extends Error {
  readonly body: HouseConflict
  constructor(body: HouseConflict) {
    super(body.message)
    this.name = 'HouseConflictError'
    this.body = structuredClone(body)
  }
}

export type HouseValidationBody = HouseErrorBody & {
  blockingErrors?: ValidationIssue[]
  warnings?: ValidationIssue[]
  issues?: ScheduleIssue[]
}

/** Exposes the validation details for a rejected blueprint or schedule to the HTTP routes. */
export class HouseValidationError extends Error {
  constructor(public readonly body: HouseValidationBody) { super(body.message); this.name = 'HouseValidationError' }
}

export interface HouseStatus {
  enabled: boolean
  hasPublishedBlueprint: boolean
  dnd: boolean
  isSleep: boolean
  isForceWakeWindow: boolean
  roomName: string | null
  anchorName: string | null
  activity: string | null
  statusCommandReply: string
}

export interface HouseReanchorToken {
  maxSeq: number
  seenRevision: number
  ledgerGeneration: number
}

export interface HouseCommitToken extends HouseReanchorToken {
  transitionId: string | null
  injectedHint: boolean
  injectedBaseline: boolean
}

export interface HouseReanchorPlan {
  text: string
  token: HouseReanchorToken
  commit(): Promise<void>
}

export interface PositionMoveArgs { room?: string; anchor?: string; activity?: string }
export interface PositionMoveResult {
  ok: boolean
  moveType: 'help' | 'rejected' | 'activity' | 'crossRoom' | 'sameRoom' | 'crossRoomToAnchor' | 'sameRoomToAnchor'
  feedbackText: string
}
export interface HouseForceWakeResult { triggered: boolean; message?: string }
