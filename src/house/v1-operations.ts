import { effectiveCommandAliases } from './command-aliases.js'
import type { HouseCommitToken, PositionMoveArgs, PositionMoveResult } from './core-contract.js'
import { applyReplyTime, settleSchedule, worldStatus, type Emit } from './fsm.js'
import { commitLedger, pruneLedgers } from './ledger.js'
import { executePositionMove, rejectedMove } from './position-move.js'
import { sanitizePromptText } from './settings.js'
import type { HouseData } from './storage.js'
import { issueV1Receipt, receiptConflict, repeatableV1Operation, resolveV1Receipt, v1Hash, v1History } from './v1-idempotency.js'
import type {
  HouseV1CompleteRequest, HouseV1IngressRequest,
  HouseV1IngressResponse, HouseV1MoveRequest, HouseV1MoveResponse,
} from './v1-protocol.js'

export type HouseV1Command = { session: string } & (
  | { op: 'issue'; turnId: string; cursor: HouseCommitToken }
  | { op: 'complete'; input: HouseV1CompleteRequest }
  | { op: 'ingress'; input: HouseV1IngressRequest }
  | { op: 'move'; input: HouseV1MoveRequest }
)

/** Shared transactional body for native and wire completions. The caller controls stale-token policy. */
export function commitHouseReply(data: HouseData, now: number, emit: Emit, sessionId: string,
  token: HouseCommitToken | null, repliedAt: number): boolean {
  if (!data.config.enabled || !data.world || !data.baked) return false
  pruneLedgers(data, now)
  settleSchedule(data, Math.min(repliedAt, now), emit)
  const applied = commitLedger(data, sessionId, token, repliedAt)
  if (applied) applyReplyTime(data, repliedAt)
  settleSchedule(data, now, emit)
  return applied
}

export const HOUSE_MAX_MOVES_PER_TURN = 3

export interface TurnMoveQuota {
  count(): number
  record(): void
}

/** Native sessions and v1 share move behavior; only turn-claim retention differs. */
export function moveInHouseTurn(data: HouseData, now: number, emit: Emit, sessionId: string,
  args: PositionMoveArgs, turnQuota: TurnMoveQuota): PositionMoveResult {
  if (!data.config.enabled || !data.world || !data.baked) return rejectedMove('当前没有可使用的房屋图纸')
  const isHelpQuery = !sanitizePromptText(args.room ?? '') && !sanitizePromptText(args.anchor ?? '') && !sanitizePromptText(args.activity ?? '')
  if (!isHelpQuery && turnQuota.count() >= HOUSE_MAX_MOVES_PER_TURN) {
    return rejectedMove(`这一轮已经用满 ${HOUSE_MAX_MOVES_PER_TURN} 次 position_move，等下一轮再移动吧`)
  }
  const result = executePositionMove(data, now, sessionId, args, emit)
  if (result.ok && result.moveType !== 'help') turnQuota.record()
  return result
}

function ingressDecision(data: HouseData, input: HouseV1IngressRequest): HouseV1IngressResponse {
  if (input.shape === 'other' || (input.shape === 'addressedPlain' && !input.addressed)) return { decision: 'pass' }
  const commands = effectiveCommandAliases(data.config.commandAliases)
  if (input.text === commands.wake) return { decision: 'reply', replyText: '当前接入未启用强制唤醒' }
  if (input.text === commands.status) {
    return { decision: 'reply', replyText: worldStatus(data).statusCommandReply }
  }
  return { decision: 'pass' }
}

const moveTypes = {
  help: 'help', rejected: 'rejected', activity: 'activity', crossRoom: 'room_change', crossRoomToAnchor: 'room_change',
  sameRoom: 'same_room', sameRoomToAnchor: 'same_room',
} as const satisfies Record<PositionMoveResult['moveType'], HouseV1MoveResponse['moveType']>

/** Executed inside HouseCore's queue and HouseStorage's existing write-ahead transaction. */
export function executeV1Command(data: HouseData, now: number, emit: Emit, cmd: HouseV1Command) {
  const history = v1History(data, now)
  const { session, op } = cmd
  if (cmd.op === 'issue') return { receipt: issueV1Receipt(history, session, cmd.turnId, cmd.cursor, now) }
  if (cmd.op === 'complete') {
    const { turnId, receipt, completedAt } = cmd.input
    const at = Date.parse(completedAt)
    const frozen = resolveV1Receipt(history, session, turnId, receipt, at, now)
    pruneLedgers(data, now)
    const row = data.index.sessions[session]
    if (!data.config.enabled || frozen.cursor.seenRevision !== data.baked?.sourceRevision || !row
      || frozen.cursor.ledgerGeneration !== (row.generation ?? 0)) throw receiptConflict()
    return repeatableV1Operation(history, now, [session, op, turnId], cmd.input, () => {
      if (!commitHouseReply(data, now, emit, session, frozen.cursor, Math.min(at, now))) throw receiptConflict()
      return { response: { applied: true } }
    }, frozen.expiresAt)
  }
  const settle = () => {
    if (data.config.enabled) { pruneLedgers(data, now); settleSchedule(data, now, emit) }
  }
  if (cmd.op === 'ingress') {
    return repeatableV1Operation(history, now, [session, op, cmd.input.eventId], cmd.input, () => {
      settle()
      return { response: ingressDecision(data, cmd.input) }
    })
  }
  return repeatableV1Operation(history, now, [session, op, cmd.input.callId], cmd.input, () => {
    settle()
    const turn = v1Hash([session, cmd.input.turnId])
    let claimedTurn: string | undefined
    const result = moveInHouseTurn(data, now, emit, session, cmd.input.args, {
      count: () => history.results.reduce((total, row) => total + Number(row.claimedTurn === turn), 0),
      record: () => { claimedTurn = turn },
    })
    return { response: { ...result, moveType: moveTypes[result.moveType] }, ...(claimedTurn && { claimedTurn }) }
  })
}
