import { computeHouseDiff } from './baker-diff.js'
import type { HouseCommitToken, HouseReanchorToken } from './core-contract.js'
import { resolveHouseTimeZone } from './house-time.js'
import { formatLocalIso, renderHouseTemplate, sanitizePromptText } from './settings.js'
import type { HouseData } from './storage.js'
import { HOUSE_SCHEMA_VERSION as v } from './types.js'
import { formatHouseRemodelNotice } from './house-text.js'
import type { RecentActivityEntry, SessionLedger, SessionLedgerEntry } from './types.js'

const day = 86_400_000
const sessionTtl = 7 * day
const expiresAt = (row: { lastActiveAt: string }) => Date.parse(row.lastActiveAt) + sessionTtl
export const movementMergeMs = 3 * 60_000
const stored = <T>(record: Record<string, T> | undefined, id: string): T | undefined =>
  record && Object.hasOwn(record, id) ? record[id] : undefined
const set = <T>(record: Record<string, T>, id: string, value: T): void => {
  Object.defineProperty(record, id, { value, writable: true, enumerable: true, configurable: true })
}

function generation(data: HouseData, id: string): number {
  return stored(data.index.sessions, id)?.generation ?? stored(data.index.generations, id) ?? 0
}

function freshLedger(data: HouseData, id: string, bound?: HouseReanchorToken): SessionLedger {
  const seq = bound?.maxSeq ?? data.index.globalSeq
  return { schemaVersion: v, sessionId: id, cursor: seq, previousCommittedCursor: seq,
    lastSeenRevision: bound?.seenRevision ?? data.blueprint?.revision ?? 0, baselineInjected: false, entries: [] }
}

export function registerSession(data: HouseData, id: string, now: number, bound?: HouseReanchorToken | null): SessionLedger | undefined {
  if (!data.config.enabled || !data.world || !data.baked || !id || (bound && generation(data, id) !== bound.ledgerGeneration)) return
  const time = formatLocalIso(now, resolveHouseTimeZone(data.schedule?.timeZone))
  const previous = stored(data.index.sessions, id)
  if (!previous) set(data.index.sessions, id, { createdAt: time, lastActiveAt: time, generation: generation(data, id) })
  else if (Date.parse(previous.lastActiveAt) < now) previous.lastActiveAt = time
  let ledger = data.ledgers.get(id)
  if (!ledger) { ledger = freshLedger(data, id, bound ?? undefined); data.ledgers.set(id, ledger) }
  return ledger
}

export function dropLedger(data: HouseData, id: string): void {
  if (!id) return
  data.index.generations ??= {}
  set(data.index.generations, id, generation(data, id) + 1)
  delete data.index.sessions[id]
  data.ledgers.delete(id)
  const transition = data.world?.pendingTransition
  if (transition) transition.hintInjectedSessions = transition.hintInjectedSessions.filter(session => session !== id)
}

export function pruneLedgers(data: HouseData, now: number): void {
  for (const [id, row] of Object.entries(data.index.sessions)) if (now >= expiresAt(row)) dropLedger(data, id)
}

export function nextLedgerExpiry(data: HouseData): number {
  let first = Infinity
  for (const row of Object.values(data.index.sessions)) first = Math.min(first, expiresAt(row))
  return first
}

export function resetLedgerBaselines(data: HouseData, now: number): void {
  pruneLedgers(data, now)
  for (const [id, ledger] of data.ledgers) {
    const nextGeneration = generation(data, id) + 1
    const active = stored(data.index.sessions, id)
    if (active) active.generation = nextGeneration
    Object.assign(ledger, freshLedger(data, id))
  }
}

export function anchorFirstPublication(data: HouseData): void {
  for (const ledger of data.ledgers.values()) ledger.lastSeenRevision = 1
}

interface HouseActivity {
  kind: RecentActivityEntry['kind']
  activity: string
  room: string | null
  anchor: string | null
  wakePrefix?: boolean
  note?: string
  mutedSession?: string
  privateText?: { sessionId: string; text: string }
  recentSummary?: string
}

export function recordHouseEvent(data: HouseData, now: number, event: HouseActivity, occurredAtMs = now): void {
  pruneLedgers(data, now)
  const seq = ++data.index.globalSeq
  const occurredAt = formatLocalIso(occurredAtMs, resolveHouseTimeZone(data.schedule?.timeZone))
  const note = event.note ? sanitizePromptText(event.note) : ''
  for (const [id, ledger] of data.ledgers) {
    if (event.kind === 'move' && event.anchor && event.room) {
      const prior = ledger.entries.findLast(entry => entry.room !== null)
      if (prior?.room === event.room && prior.anchor === null && !prior.wakePrefix && occurredAtMs - Date.parse(prior.occurredAt) < movementMergeMs) {
        prior.isMuted = true
      }
    }
    ledger.entries.push({ seq, occurredAt, timeStr: occurredAt.slice(11, 16), room: event.room, anchor: event.anchor,
      event: event.privateText?.sessionId === id ? event.privateText.text : event.activity,
      ...(note && { note }), wakePrefix: event.wakePrefix ?? false, isMuted: event.mutedSession === id })
    // Retain a bounded tombstone for the 24-hour truncation notice without keeping old message text.
    trimExpiredEntries(ledger, now)
  }
  data.recent.entries.push({ id: String(seq), occurredAt, kind: event.kind, roomName: event.room, anchorName: event.anchor,
    summary: event.recentSummary ?? event.activity, ...(note && { note }), ...(event.wakePrefix && { wakePrefix: true }),
    ...(event.recentSummary && event.recentSummary !== event.activity && { activityText: event.activity }) })
  if (data.recent.entries.length > 30) data.recent.entries.splice(0, data.recent.entries.length - 30)
}

function trimExpiredEntries(ledger: SessionLedger, now: number): void {
  const lastUnreadExpired = ledger.entries.findLast(entry => entry.seq > ledger.cursor && now - Date.parse(entry.occurredAt) > day)
  ledger.entries = ledger.entries.filter(entry => now - Date.parse(entry.occurredAt) <= day)
  if (lastUnreadExpired) {
    const { note: _note, ...tombstone } = lastUnreadExpired
    ledger.entries.unshift({ ...tombstone, event: '', room: null, anchor: null, isMuted: true })
  }
}

export function renderEvents(entries: SessionLedgerEntry[]): { lines: string[]; hadActivity: boolean } {
  const lines: string[] = []
  let previous: SessionLedgerEntry | undefined
  entries.forEach((entry, index) => {
    if (entry.isMuted) return
    if (entry.room === null) { lines.push(`[事件] ${entry.timeStr} ${entry.event}`); return }
    const clock = entry.timeStr + (index === entries.length - 1 ? '到现在' : '')
    const where = !previous || entry.room !== previous.room ? `在${entry.room}${entry.anchor ? '的' + entry.anchor : ''}`
      : entry.anchor === previous.anchor ? '在原地' : `在同房间${entry.anchor ? '的' + entry.anchor : '空地'}`
    const noteSuffix = entry.note ? ` 注：${entry.note}` : ''
    lines.push(`[事件] ${clock} ${entry.wakePrefix ? '你醒了，' : ''}${where}${entry.event}${noteSuffix}`)
    previous = entry
  })
  return { lines, hadActivity: previous !== undefined }
}

export function renderHouseBaseline(data: HouseData): string {
  const { agent, pendingTransition } = data.world!
  return `[当前状态] 你现在在${agent.currentRoomName}${agent.currentAnchorName ? '的' + agent.currentAnchorName : ''}，正在${agent.currentActivity}`
    + (pendingTransition?.kind === 'force_wake_window' ? '（正处于强制唤醒临时放行中）' : '')
}

export function changesSince(data: HouseData, revision: number): string | undefined {
  const baked = data.baked!
  if (revision >= baked.sourceRevision || revision < 1) return
  const previous = data.history.snapshots.find(snapshot => snapshot.revision === revision)
  if (!previous) return '（你的房屋在此前经历过多次大幅翻新，当前最新格局请以系统提供的最新房屋总览为准。）'
  const diff = computeHouseDiff(previous.diffFingerprint, baked.diffFingerprint)
  if (diff) return formatHouseRemodelNotice(diff)
}

/** Only hosts that actually expose position_move may include this transition instruction. */
export function renderMoveHint(data: HouseData): string | null {
  const pending = data.world?.pendingTransition
  if (!pending) return null
  const activity = pending.targetActivity
  return `${renderHouseTemplate(data.config, 'physiologicalHint', { 活动: activity })}（调用position_move时activity参数填写${activity}且其他参数留空即可进行该活动）`
}

export function peekLedger(data: HouseData, id: string, now: number,
  options: { move?: boolean; freezeEmpty?: boolean; currentState?: string } = {},
): { text: string | null; commitToken: HouseCommitToken | null } {
  if (!data.world || !data.baked) return { text: null, commitToken: null }
  const active = stored(data.index.sessions, id)
  const expired = active !== undefined && now >= expiresAt(active)
  const ledger = (expired ? undefined : data.ledgers.get(id)) ?? freshLedger(data, id)
  const all = ledger.entries.filter(entry => entry.seq > ledger.cursor)
  const recent = all.filter(entry => now - Date.parse(entry.occurredAt) <= day)
  const { lines, hadActivity } = renderEvents(recent)
  if (recent.length !== all.length) lines.unshift('此前作息与此相同')
  if (options.currentState) lines.unshift(options.currentState)
  else if (!ledger.baselineInjected && !hadActivity) lines.unshift(renderHouseBaseline(data))
  const diff = changesSince(data, ledger.lastSeenRevision)
  if (diff) lines.push(diff)
  const pending = data.world.pendingTransition
  const hint = pending && options.move !== false && !pending.hintInjectedSessions.includes(id) ? renderMoveHint(data) : null
  if (hint) lines.push(hint)
  if (!lines.length && !options.freezeEmpty) return { text: null, commitToken: null }
  return { text: lines.join('\n') || null, commitToken: {
    maxSeq: all.at(-1)?.seq ?? ledger.cursor, seenRevision: data.baked.sourceRevision,
    ledgerGeneration: generation(data, id) + Number(expired), transitionId: pending?.transitionId ?? null,
    injectedHint: Boolean(hint), injectedBaseline: !ledger.baselineInjected,
  } }
}

function validBound(data: HouseData, id: string, token: HouseReanchorToken): boolean {
  return token.ledgerGeneration === generation(data, id) && Number.isSafeInteger(token.maxSeq) && token.maxSeq >= 0
    && token.maxSeq <= data.index.globalSeq && Number.isSafeInteger(token.seenRevision)
    && token.seenRevision > 0 && token.seenRevision <= (data.baked?.sourceRevision ?? 0)
}

export function commitLedger(data: HouseData, id: string, token: HouseCommitToken | null, now: number): boolean {
  if (token && !validBound(data, id, token)) return false
  const ledger = registerSession(data, id, now, token)
  if (!ledger) return false
  if (!token) {
    // A no-text round may acknowledge note-only revisions, but never a real unseen remodel.
    if (!changesSince(data, ledger.lastSeenRevision)) ledger.lastSeenRevision = data.baked!.sourceRevision
    return true
  }
  if (token.maxSeq > ledger.cursor) {
    ledger.entries = ledger.entries.filter(entry => entry.seq > ledger.previousCommittedCursor)
    ledger.previousCommittedCursor = ledger.cursor
    ledger.cursor = token.maxSeq
    trimExpiredEntries(ledger, now)
  }
  ledger.lastSeenRevision = Math.max(ledger.lastSeenRevision, token.seenRevision)
  ledger.baselineInjected ||= token.injectedBaseline
  const pending = data.world?.pendingTransition
  if (token.injectedHint && pending && pending.transitionId === token.transitionId && !pending.hintInjectedSessions.includes(id)) {
    pending.hintInjectedSessions.push(id)
  }
  return true
}

export function contextSnapshot(data: HouseData, id: string, now: number): { text: string; token: HouseReanchorToken } | null {
  if (!data.world || !data.baked) return null
  const active = stored(data.index.sessions, id)
  const expired = active !== undefined && now >= expiresAt(active)
  return { text: renderHouseBaseline(data), token: { maxSeq: data.index.globalSeq, seenRevision: data.baked.sourceRevision,
    ledgerGeneration: generation(data, id) + Number(expired) } }
}

export function commitReanchor(data: HouseData, id: string, token: HouseReanchorToken, now: number): void {
  if (!validBound(data, id, token)) return
  const ledger = registerSession(data, id, now, token)
  if (!ledger) return
  ledger.cursor = Math.max(ledger.cursor, token.maxSeq)
  ledger.previousCommittedCursor = Math.max(ledger.previousCommittedCursor, token.maxSeq)
  ledger.lastSeenRevision = Math.max(ledger.lastSeenRevision, token.seenRevision)
  ledger.baselineInjected = true
  ledger.entries = ledger.entries.filter(entry => entry.seq > token.maxSeq)
}
