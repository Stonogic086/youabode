import { createHash, randomBytes } from 'node:crypto'
import type { HouseCommitToken } from './core-contract.js'
import type { HouseData } from './storage.js'
import { HOUSE_SCHEMA_VERSION } from './types.js'
import { HouseV1Error, type HouseV1CompleteResponse, type HouseV1IngressResponse, type HouseV1MoveResponse } from './v1-protocol.js'

// Separate capacities keep a flood of unacknowledged turns from evicting all operation results.
const resultLimit = 2048
const receiptLimit = 2048
const resultTtl = 7 * 24 * 60 * 60_000
const receiptTtl = 15 * 60_000
const allowedSkew = 5 * 60_000

type Response = HouseV1CompleteResponse | HouseV1IngressResponse | HouseV1MoveResponse
interface ResponseRecord {
  key: string; digest: string; expiresAt: number; response: Response; claimedTurn?: string
}
interface FrozenReceipt {
  key: string; binding: string; issuedAt: number; expiresAt: number; cursor: HouseCommitToken
}
export interface SnapshotStickyRemodel {
  fromRevision: number
  targetRevision: number
  startedAt: number
  expiresAt: number
  shownTurns: number
  lastTurnId: string
}

export interface SnapshotScopeState {
  acknowledgedRevision: number
  lastActiveAt: number
  sticky?: SnapshotStickyRemodel
}

export interface HouseV1History {
  schemaVersion: typeof HOUSE_SCHEMA_VERSION
  results: ResponseRecord[]
  receipts: FrozenReceipt[]
  snapshotScopes?: Record<string, SnapshotScopeState>
}
export const v1Hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const receiptConflict = (): HouseV1Error => new HouseV1Error(409, 'invalid_receipt')
const expiredScope = (state: SnapshotScopeState, now: number): boolean => now - state.lastActiveAt >= resultTtl

function trimSnapshotScopes(scopes: Record<string, SnapshotScopeState>): void {
  const entries = Object.entries(scopes)
  if (entries.length <= resultLimit) return
  entries.sort(([, left], [, right]) => left.lastActiveAt - right.lastActiveAt)
  for (const [id] of entries.slice(0, entries.length - resultLimit)) delete scopes[id]
}

export function readSnapshotScope(scopes: HouseV1History['snapshotScopes'], id: string, now: number): SnapshotScopeState | undefined {
  const state = scopes && Object.hasOwn(scopes, id) ? scopes[id] : undefined
  if (state && !expiredScope(state, now)) return state
}

export function registerSnapshotScope(scopes: Record<string, SnapshotScopeState>, id: string, state: SnapshotScopeState): void {
  Object.defineProperty(scopes, id, { value: state, writable: true, enumerable: true, configurable: true })
  trimSnapshotScopes(scopes)
}

export function v1History(data: HouseData, now: number): HouseV1History {
  const history = data.idempotency ??= { schemaVersion: HOUSE_SCHEMA_VERSION, results: [], receipts: [] }
  history.results = history.results.filter(row => row.expiresAt > now)
  history.receipts = history.receipts.filter(row => row.expiresAt > now)
  const scopes = history.snapshotScopes
  if (scopes) {
    for (const [id, state] of Object.entries(scopes)) if (expiredScope(state, now)) delete scopes[id]
    trimSnapshotScopes(scopes)
  }
  return history
}

/** Called on the same WAL draft as the world/ledger operation. No success can be persisted alone. */
export function repeatableV1Operation(history: HouseV1History, now: number, index: readonly string[], request: unknown,
  work: () => { response: Response; claimedTurn?: string }, expiresAt = now + resultTtl): Response {
  const key = v1Hash(index)
  // Inputs are strict, parsed Zod objects; schema order canonicalizes optional fields and nested move args.
  const digest = v1Hash(request)
  const previous = history.results.find(row => row.key === key)
  if (previous) {
    if (previous.digest !== digest) throw new HouseV1Error(409, 'idempotency_conflict')
    return previous.response
  }
  const result = work()
  history.results.push({ key, digest, expiresAt, ...result })
  if (history.results.length > resultLimit) history.results.splice(0, history.results.length - resultLimit)
  return result.response
}

export function issueV1Receipt(history: HouseV1History, session: string, turn: string, cursor: HouseCommitToken, now: number): string {
  const receipt = randomBytes(32).toString('base64url')
  history.receipts.push({ key: v1Hash(receipt), binding: v1Hash([session, turn]), cursor, issuedAt: now, expiresAt: now + receiptTtl })
  if (history.receipts.length > receiptLimit) history.receipts.splice(0, history.receipts.length - receiptLimit)
  return receipt
}

export function resolveV1Receipt(history: HouseV1History, session: string, turn: string, receipt: string, at: number, now: number): FrozenReceipt {
  const key = v1Hash(receipt)
  const row = history.receipts.find(item => item.key === key)
  if (!row || row.binding !== v1Hash([session, turn]) || now >= row.expiresAt || !Number.isFinite(at)
    || at < row.issuedAt - allowedSkew || at >= row.expiresAt || at > now + allowedSkew || now < row.issuedAt - allowedSkew) throw receiptConflict()
  return row
}
