import type { HouseV1L2Message } from './v1-l2-protocol.js'
import { HouseV1Error } from './v1-protocol.js'
import type { HouseData } from './storage.js'
import { HOUSE_SCHEMA_VERSION } from './types.js'

export const l2Retention = 7 * 24 * 60 * 60_000
export const l2LeaseMs = 5 * 60_000
export const l2ScopeLimit = 512
export const l2MessageLimit = 512
export const l2MessagesPerScope = 24
export const l2BatchLimit = 15
export const l2HistoryLimit = 64

export interface StoredL2Message extends HouseV1L2Message {
  key: string
  digest: string
  expiresAt: number
}
interface L2HistoryRow { key: string; digest: string; expiresAt: number }
export type L2WakeResult = { triggered: false; replyText: string } | { triggered: true; wakeText: string }

interface L2Lease {
  receipt: string
  request: string
  trigger: 'background' | 'inbound'
  expiresAt: number
  keys: string[]
  limit?: number
}

export interface HouseV1L2Scope {
  owner: string
  scope: string
  epoch: number
  expiresAt: number
  messages: StoredL2Message[]
  held: L2HistoryRow[]
  wakes: (L2HistoryRow & { result: L2WakeResult })[]
  settled: (L2HistoryRow & { outcome: 'delivered' | 'defer'; limit?: number })[]
  lease?: L2Lease
  deferred?: boolean
  changeKey?: string
}

export interface HouseV1L2Data {
  schemaVersion: typeof HOUSE_SCHEMA_VERSION
  scopes: Record<string, HouseV1L2Scope>
}

export const mailboxFull = () => new HouseV1Error(409, 'mailbox_full')
export const staleEpoch = () => new HouseV1Error(409, 'stale_epoch')
export const leaseConflict = () => new HouseV1Error(409, 'invalid_delivery_receipt')
export const idConflict = () => new HouseV1Error(409, 'idempotency_conflict')

export function l2Scope(data: HouseData, session: string, now: number) {
  const row = data.l2Mailbox?.scopes[session]
  return row && row.expiresAt > now ? row : undefined
}

export function ensureL2Scope(data: HouseData, session: string, owner: string, scope: string, now: number): HouseV1L2Scope {
  const book = data.l2Mailbox ??= { schemaVersion: HOUSE_SCHEMA_VERSION, scopes: {} }
  const row = book.scopes[session]
  if (row) {
    row.expiresAt = now + l2Retention
    return row
  }
  if (Object.keys(book.scopes).length >= l2ScopeLimit) throw mailboxFull()
  return book.scopes[session] = { owner, scope, epoch: 0, expiresAt: now + l2Retention, messages: [], held: [], wakes: [], settled: [] }
}

export function boundHistory<T extends L2HistoryRow>(rows: T[], item: T): void {
  rows.push(item)
  if (rows.length > l2HistoryLimit) rows.shift()
}

export function pruneV1L2(data: HouseData, now: number): void {
  if (!data.l2Mailbox) return
  const { scopes } = data.l2Mailbox
  for (const [id, row] of Object.entries(scopes)) {
    const lease = row.lease
    if (lease && lease.expiresAt <= now) {
      if (lease.trigger === 'background') row.deferred = true
      delete row.lease
    }
    const prune = <T extends L2HistoryRow>(rows: T[]) => rows.filter(item => item.expiresAt > now)
    row.messages = row.messages.filter(item => item.expiresAt > now || row.lease?.keys.includes(item.key))
    row.held = prune(row.held)
    row.wakes = prune(row.wakes)
    row.settled = prune(row.settled)
    if (row.expiresAt <= now && !row.lease) delete scopes[id]
  }
  if (!Object.keys(scopes).length) data.l2Mailbox = null
}

export function nextV1L2Expiry(data: HouseData): number {
  let next = Infinity
  for (const row of Object.values(data.l2Mailbox?.scopes ?? {})) {
    const lease = row.lease
    next = Math.min(next, lease?.expiresAt ?? row.expiresAt,
      row.held[0]?.expiresAt ?? Infinity, row.wakes[0]?.expiresAt ?? Infinity, row.settled[0]?.expiresAt ?? Infinity)
    for (const message of row.messages) {
      if (!lease?.keys.includes(message.key)) next = Math.min(next, message.expiresAt)
    }
  }
  return next
}
