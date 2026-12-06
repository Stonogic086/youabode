import { randomBytes } from 'node:crypto'
import { applyReplyTime, forceWake, worldStatus, type Emit } from './fsm.js'
import { contextSnapshot, dropLedger } from './ledger.js'
import type { HouseData } from './storage.js'
import { v1Hash } from './v1-idempotency.js'
import {
  boundHistory, ensureL2Scope, idConflict, l2BatchLimit, l2LeaseMs, l2MessageLimit,
  l2MessagesPerScope, l2Retention, l2Scope, leaseConflict, mailboxFull, staleEpoch,
  type HouseV1L2Scope, type L2WakeResult,
} from './v1-l2-mailbox.js'
import type { HouseV1L2Batch, V1L2Input } from './v1-l2-protocol.js'

type WriteOp = 'ingress' | 'wake' | 'claim' | 'settle' | 'reanchor'
type Routed<Op extends WriteOp> = { owner: string; session: string; op: Op; input: V1L2Input<Op> }
export type HouseV1L2Command = { [Op in WriteOp]: Routed<Op> }[WriteOp]

function hold(data: HouseData, now: number, cmd: Routed<'ingress'>, known: HouseV1L2Scope | undefined) {
  const { input, session, owner } = cmd
  if (!input.addressed) return { decision: 'pass' }
  const key = v1Hash(input.eventId), digest = v1Hash(input)
  const prior = known?.held.find(item => item.key === key) ?? known?.messages.find(item => item.key === key)
  if (prior) {
    if (prior.digest !== digest) throw idConflict()
    return { decision: 'held' }
  }
  if (!worldStatus(data).dnd) return { decision: 'pass' }
  const scope = ensureL2Scope(data, session, owner, input.scope, now)
  const total = Object.values(data.l2Mailbox!.scopes).reduce((sum, row) => sum + row.messages.length, 0)
  if (scope.messages.length >= l2MessagesPerScope || total >= l2MessageLimit) throw mailboxFull()
  const record = { key, digest, expiresAt: now + l2Retention }
  const { text, actorLabel } = input
  scope.messages.push({ ...record, text, actorLabel, receivedAt: new Date(now).toISOString() })
  boundHistory(scope.held, record)
  return { decision: 'held' }
}

function wake(data: HouseData, now: number, emit: Emit, cmd: Routed<'wake'>): L2WakeResult & { batch?: HouseV1L2Batch | null } {
  const { input, session, owner } = cmd
  const row = ensureL2Scope(data, session, owner, input.scope, now)
  const key = v1Hash(input.eventId), digest = v1Hash(input)
  const requestId = v1Hash(['wake', input.eventId])
  const claimInput = { scope: input.scope, epoch: input.epoch, requestId, trigger: 'inbound' as const, limit: input.limit }
  const prior = row.wakes.find(item => item.key === key)
  if (prior) {
    if (prior.digest !== digest) throw idConflict()
    return prior.result.triggered && input.claimPending && row.lease?.request === v1Hash([requestId, 'inbound'])
      ? { ...prior.result, ...claim(data, now, claimInput, row) } : prior.result
  }
  let wakeText = ''
  const woke = forceWake(data, now, session, input.actorLabel || '当前会话的来电者', emit, text => { wakeText = text })
  const result: L2WakeResult = woke.triggered
    ? { triggered: true, wakeText }
    : { triggered: false, replyText: woke.message ?? '无需唤醒' }
  boundHistory(row.wakes, { key, digest, result, expiresAt: now + l2Retention })
  return result.triggered && input.claimPending ? { ...result, ...claim(data, now, claimInput, row) } : result
}

function claim(data: HouseData, now: number, input: V1L2Input<'claim'>, row: HouseV1L2Scope | undefined): { batch: HouseV1L2Batch | null } {
  if (!row) return { batch: null }
  const request = v1Hash([input.requestId, input.trigger])
  const settled = row.settled.find(item => item.digest === request)
  let lease = row.lease
  const prior = lease?.request === request ? lease : settled
  // Existing records omitted the limit and were issued in batches of eight.
  const previousLimit = prior ? prior.limit ?? 8 : undefined
  if (previousLimit !== undefined && input.limit !== undefined && previousLimit !== input.limit) throw idConflict()
  const limit = input.limit ?? l2BatchLimit
  const status = worldStatus(data)
  if (!row.messages.length || !status.enabled || !status.hasPublishedBlueprint || status.dnd) return { batch: null }
  if (lease) {
    if (lease.request !== request) return { batch: null }
  } else {
    if (input.trigger === 'background' && (status.isForceWakeWindow || row.deferred)) return { batch: null }
    if (settled) return { batch: null }
    lease = row.lease = {
      request, trigger: input.trigger, receipt: randomBytes(24).toString('base64url'),
      expiresAt: now + l2LeaseMs, keys: row.messages.slice(0, limit).map(item => item.key), limit,
    }
    row.expiresAt = Math.max(row.expiresAt, lease.expiresAt)
  }
  return { batch: { receipt: lease.receipt, expiresAt: new Date(lease.expiresAt).toISOString(),
    messages: row.messages.filter(item => lease.keys.includes(item.key)).map(({ text, receivedAt, actorLabel }) => ({ text, receivedAt, actorLabel })) } }
}

function settle(data: HouseData, now: number, input: V1L2Input<'settle'>, row: HouseV1L2Scope | undefined) {
  if (!row) throw leaseConflict()
  const key = v1Hash(input.receipt)
  const prior = row.settled.find(item => item.key === key)
  if (prior) {
    if (prior.outcome !== input.outcome) throw idConflict()
    return { applied: true }
  }
  const lease = row.lease
  if (!lease || lease.receipt !== input.receipt) throw leaseConflict()
  if (input.outcome === 'delivered') {
    row.messages = row.messages.filter(message => !lease.keys.includes(message.key))
    delete row.deferred
    if (data.config.enabled) applyReplyTime(data, now)
  } else {
    row.deferred = true
  }
  delete row.lease
  boundHistory(row.settled, { key, digest: lease.request, outcome: input.outcome, expiresAt: now + l2Retention, limit: lease.limit })
  row.expiresAt = now + l2Retention
  return { applied: true }
}

function reanchor(data: HouseData, now: number, cmd: Routed<'reanchor'>, known: HouseV1L2Scope | undefined) {
  const { input, session, owner } = cmd
  const changeKey = v1Hash(input.changeId)
  const repeated = known?.changeKey === changeKey && (known.epoch === input.epoch + 1 || known.epoch === input.epoch)
  if (!repeated && input.epoch !== (known?.epoch ?? 0)) throw staleEpoch()
  const row = ensureL2Scope(data, session, owner, input.scope, now)
  if (!repeated) {
    row.epoch++
    row.changeKey = changeKey
    row.messages = []
    row.held = []
    row.wakes = []
    row.settled = []
    delete row.lease
    delete row.deferred
    dropLedger(data, session)
    if (data.idempotency?.snapshotScopes) delete data.idempotency.snapshotScopes[session]
  }
  return { epoch: row.epoch, anchorText: data.config.enabled ? contextSnapshot(data, session, now)?.text ?? '' : '' }
}

type OperationLog = (event: 'held' | 'woke' | 'settled' | 'reanchored', meta: Record<string, unknown>) => void

/** Keep each decision and its mailbox write in the same transaction as schedule state. */
export function executeV1L2(data: HouseData, now: number, emit: Emit, cmd: HouseV1L2Command, log?: OperationLog) {
  const row = l2Scope(data, cmd.session, now)
  const epoch = row?.epoch ?? 0
  const pending = row?.messages.length ?? 0
  if (cmd.op === 'reanchor') {
    const result = reanchor(data, now, cmd, row)
    if (result.epoch !== epoch) log?.('reanchored', { epoch: result.epoch, clearedPending: pending })
    return result
  }
  if (cmd.input.epoch !== epoch) throw staleEpoch()
  switch (cmd.op) {
    case 'ingress': {
      const result = hold(data, now, cmd, row)
      const pendingCount = data.l2Mailbox?.scopes[cmd.session]?.messages.length ?? 0
      if (pendingCount > pending) log?.('held', { epoch, pendingCount })
      return result
    }
    case 'wake': {
      const repeated = row?.wakes.some(item => item.key === v1Hash(cmd.input.eventId))
      const result = wake(data, now, emit, cmd)
      if (result.triggered && !repeated) {
        log?.('woke', { epoch, claimedCount: result.batch?.messages.length ?? 0 })
      }
      return result
    }
    case 'claim': return claim(data, now, cmd.input, row)
    case 'settle': {
      const hadLease = Boolean(row?.lease)
      const result = settle(data, now, cmd.input, row)
      if (hadLease && !row?.lease) log?.('settled', { epoch, outcome: cmd.input.outcome, remaining: row?.messages.length ?? 0 })
      return result
    }
  }
}

export function readV1L2State(data: HouseData, session: string, now: number) {
  const { enabled, hasPublishedBlueprint: published, dnd, isSleep, isForceWakeWindow: forceWakeWindow } = worldStatus(data)
  return { enabled, published, dnd, isSleep, forceWakeWindow, epoch: l2Scope(data, session, now)?.epoch ?? 0 }
}

export function listV1L2Ready(data: HouseData, owner: string, now: number) {
  const status = worldStatus(data)
  if (!status.enabled || !status.hasPublishedBlueprint || status.dnd || status.isForceWakeWindow) return { scopes: [] }
  const scopes = Object.values(data.l2Mailbox?.scopes ?? {})
    .filter(row => row.owner === owner && row.expiresAt > now && !row.deferred
      && (!row.lease || (row.lease.trigger === 'inbound' && row.lease.expiresAt <= now))
      && row.messages.some(message => message.expiresAt > now))
    .map(({ scope, epoch }) => ({ scope, epoch }))
  return { scopes }
}
