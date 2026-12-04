import { changesSince, movementMergeMs, renderEvents } from './ledger.js'
import type { HouseData } from './storage.js'
import type { SessionLedgerEntry } from './types.js'
import { readSnapshotScope, registerSnapshotScope, v1History } from './v1-idempotency.js'
import { HOUSE_V1_SNAPSHOT_DEFAULTS, type HouseV1SnapshotOptions } from './v1-protocol.js'

export function renderSnapshotRecentEvents(data: HouseData, now: number, options?: HouseV1SnapshotOptions): string[] {
  const windowHours = options?.recentWindowHours ?? HOUSE_V1_SNAPSHOT_DEFAULTS.recentWindowHours
  const maxEvents = options?.maxRecentEvents ?? HOUSE_V1_SNAPSHOT_DEFAULTS.maxRecentEvents
  if (!windowHours || !maxEvents) return []

  const entries: SessionLedgerEntry[] = []
  for (const [index, entry] of data.recent.entries.entries()) {
    const at = Date.parse(entry.occurredAt)
    const age = now - at
    if (!Number.isFinite(at) || age < 0 || age > windowHours * 3_600_000) continue

    if (entry.kind === 'move' && entry.roomName && entry.anchorName) {
      const prior = entries.findLast(item => item.room !== null && !item.isMuted)
      if (prior?.room === entry.roomName && prior.anchor === null && !prior.wakePrefix && at - Date.parse(prior.occurredAt) < movementMergeMs) {
        prior.isMuted = true
      }
    }
    entries.push({ seq: Number(entry.id) || index + 1, occurredAt: entry.occurredAt, timeStr: entry.occurredAt.slice(11, 16),
      room: entry.roomName, anchor: entry.anchorName, event: entry.activityText ?? entry.summary, note: entry.note,
      wakePrefix: entry.wakePrefix ?? false, isMuted: false })
  }
  return renderEvents(entries.filter(entry => !entry.isMuted).slice(-maxEvents)).lines
}

export function resolveSnapshotRemodelDiff(data: HouseData, sessionId: string, turnId: string, now: number,
  options: HouseV1SnapshotOptions | undefined, mutate: boolean): string | undefined {
  if (!data.config.enabled || !data.baked || !data.blueprint || data.baked.sourceRevision < 1) return

  const currentRev = data.baked.sourceRevision
  const stickyTurns = options?.remodelStickyTurns ?? HOUSE_V1_SNAPSHOT_DEFAULTS.remodelStickyTurns
  const stickyMinutes = options?.remodelStickyMinutes ?? HOUSE_V1_SNAPSHOT_DEFAULTS.remodelStickyMinutes
  const enabled = stickyTurns > 0 && stickyMinutes > 0
  const scopes = mutate ? (v1History(data, now).snapshotScopes ??= {}) : data.idempotency?.snapshotScopes
  const saved = readSnapshotScope(scopes, sessionId, now)
  if (!saved) {
    if (mutate && scopes) registerSnapshotScope(scopes, sessionId, { acknowledgedRevision: currentRev, lastActiveAt: now })
    return
  }

  const state = mutate ? saved : structuredClone(saved)
  state.lastActiveAt = now
  const sticky = state.sticky
  if (sticky && (now >= sticky.expiresAt || (enabled && sticky.lastTurnId !== turnId && sticky.shownTurns >= stickyTurns))) {
    state.acknowledgedRevision = Math.max(state.acknowledgedRevision, sticky.targetRevision)
    delete state.sticky
  }
  if (!enabled) return

  const active = state.sticky
  const fromRevision = active?.fromRevision ?? state.acknowledgedRevision
  if (!active && currentRev <= fromRevision) return

  const diff = changesSince(data, fromRevision)
  if (!diff) {
    state.acknowledgedRevision = Math.max(state.acknowledgedRevision, currentRev, active?.targetRevision ?? 0)
    delete state.sticky
    return
  }

  if (!active || currentRev > active.targetRevision) {
    state.sticky = { fromRevision, targetRevision: currentRev, startedAt: now, expiresAt: now + stickyMinutes * 60_000,
      shownTurns: 1, lastTurnId: turnId }
  } else if (active.lastTurnId !== turnId) {
    active.shownTurns++
    active.lastTurnId = turnId
  }
  return diff
}
