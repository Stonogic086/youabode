import { randomUUID } from 'node:crypto'
import { minutesFromStartTime, scheduleSlotAt } from '../house-web/core/schedule-validator.js'
import type { HouseCoreEvent, HouseForceWakeResult, HouseStatus } from './core-contract.js'
import { addDaysToCalendarDate, getZonedParts, resolveHouseTimeZone, zonedDateTimeToUtcMs } from './house-time.js'
import { recordHouseEvent, registerSession } from './ledger.js'
import { applyPlace, currentPlace, mainFloor, placeNames, slotPlace, type Place } from './reanchor.js'
import { formatLocalIso, renderHouseTemplate, renderStatus, sanitizePromptText } from './settings.js'
import type { HouseData, RuntimeWorld } from './storage.js'
import { HOUSE_SCHEMA_VERSION as v } from './types.js'
import type { BakedHouse, PendingTransition, ScheduleSlot, WorldState } from './types.js'

export type Emit = (event: HouseCoreEvent) => void
const minute = 60_000
const at = (value?: string | null) => value ? Date.parse(value) : -Infinity
const minDeadline = (pending: PendingTransition) => Math.min(at(pending.idleDeadlineAt), at(pending.forceDeadlineAt))
const houseTimeZone = (data: Pick<HouseData, 'schedule'>) => resolveHouseTimeZone(data.schedule?.timeZone)

export interface Occurrence { slot: ScheduleSlot; start: number }

export function occurrences(slots: readonly ScheduleSlot[], now: number, pastDays: number, timeZone?: string): Occurrence[] {
  const tz = resolveHouseTimeZone(timeZone)
  const base = getZonedParts(now, tz)
  const result: Occurrence[] = []
  for (let delta = -pastDays; delta <= 2; delta++) {
    const { year, month, day } = addDaysToCalendarDate(base.year, base.month, base.day, delta)
    for (const slot of slots) {
      const minutes = minutesFromStartTime(slot.startTime)
      if (!Number.isFinite(minutes)) continue
      const start = zonedDateTimeToUtcMs({
        year, month, day, hour: Math.floor(minutes / 60), minute: minutes % 60,
      }, tz)
      if (Number.isFinite(start)) result.push({ slot, start })
    }
  }
  return result.sort((a, b) => a.start - b.start || a.slot.startTime.localeCompare(b.slot.startTime))
}

export function activeScheduleSlot(data: HouseData): ScheduleSlot | undefined {
  return data.schedule?.slots.find(slot => slot.slotId === data.world?.agent.activeSlotId)
}

export function setDnd(world: WorldState, enabled: boolean, emit: Emit): void {
  const ending = !enabled && (world.hasPendingDndUnread || world.agent.dnd)
  world.agent.dnd = enabled
  world.hasPendingDndUnread = enabled
  if (ending) emit({ type: 'dnd.ended', data: {} })
}

export interface Route { entryId: string | null; blockedReason?: string }
export function routeTo(baked: BakedHouse, source: Place, target: Place): Route {
  const sameRoom = source.roomId === target.roomId
  if (sameRoom && source.anchorId === target.anchorId) return { entryId: baked.defaultEntryDoor[target.roomId] ?? null }
  const path = sameRoom ? null : baked.shortestPathEntryMatrix[source.roomId]?.[target.roomId]
  const entryId = sameRoom ? baked.defaultEntryDoor[target.roomId] ?? null : path?.finalEntryDoorId ?? null
  if (!Object.hasOwn(baked.rooms, target.roomId) || (!sameRoom && !path?.reachable)) {
    return { entryId, blockedReason: path?.blockedReason ?? '去那里的路不通' }
  }
  if (target.anchorId && (!baked.roomAnchors[target.roomId]?.includes(target.anchorId)
      || baked.blockedAnchors[target.roomId]?.[entryId ?? 'default']?.includes(target.anchorId))) {
    return { entryId, blockedReason: `去${baked.anchorNames[target.anchorId] ?? '那个落脚点'}的路被挡住了` }
  }
  return { entryId }
}

export function applySlotState(data: HouseData, slot: ScheduleSlot, place: Place, emit: Emit): void {
  const world = data.world!, previous = world.agent.activeSlotId
  applyPlace(world, data.baked!, place)
  world.agent.activeSlotId = slot.slotId
  world.agent.currentActivity = sanitizePromptText(slot.activity)
  world.agent.isSleep = slot.isSleep
  world.pendingTransition = null
  setDnd(world, slot.dnd, emit)
  if (previous !== slot.slotId) emit({ type: 'schedule.switched', data: { slotId: slot.slotId } })
}

function enterSlot(data: HouseData, slot: ScheduleSlot, now: number, emit: Emit, log: boolean, occurredAtMs = now): void {
  const world = data.world!, baked = data.baked!, source = currentPlace(world), target = slotPlace(baked, slot)
  const wasAsleep = world.agent.isSleep
  applySlotState(data, slot, routeTo(baked, source, target).blockedReason ? source : target, emit)
  if (log) {
    const slotNote = slot.note ? sanitizePromptText(slot.note) : ''
    recordHouseEvent(data, now, { kind: 'schedule', activity: world.agent.currentActivity,
      room: world.agent.currentRoomName, anchor: world.agent.currentAnchorName, wakePrefix: wasAsleep && !slot.isSleep,
      ...(slotNote && { note: slotNote }) }, occurredAtMs)
  }
}

export function alignSchedule(data: HouseData, now: number, emit: Emit, log: boolean): void {
  if (!data.world || !data.baked || !data.schedule) return
  const tz = houseTimeZone(data)
  const slot = scheduleSlotAt(data.schedule.slots, new Date(now), tz)
  if (!slot) return
  const occurrence = occurrences(data.schedule.slots, now, 1, tz).findLast(item => item.slot === slot && item.start <= now)
  data.world.scheduleCursorAt = formatLocalIso(occurrence?.start ?? now, tz)
  enterSlot(data, slot, now, emit, log)
}

export function initialWorld(baked: BakedHouse, now: number, timeZone?: string): RuntimeWorld {
  const place = mainFloor(baked)
  const { roomName } = placeNames(baked, place)
  return { schemaVersion: v, locationMode: 'indoor', hasPendingDndUnread: false,
    lastSeenBlueprint: { blueprintId: baked.sourceBlueprintId, revision: baked.sourceRevision, seenAt: formatLocalIso(now, timeZone) },
    agent: { currentRoomId: place.roomId, currentRoomName: roomName, currentAnchorId: null, currentAnchorName: null,
      currentActivity: '发呆', activeSlotId: null, dnd: false, isSleep: false, lastReplyAt: null }, pendingTransition: null }
}

function makePending(
  world: WorldState, baked: BakedHouse, slot: ScheduleSlot, start: number, kind: PendingTransition['kind'], timeZone?: string,
): PendingTransition {
  const origin = currentPlace(world), target = slotPlace(baked, slot)
  const force = start + slot.forceEnterMinutes * minute
  const idle = (kind === 'force_wake_window' ? start : at(world.agent.lastReplyAt)) + slot.idleEnterMinutes * minute
  return { transitionId: randomUUID(), kind, originIsSleep: world.agent.isSleep,
    originRoomId: origin.roomId, originAnchorId: origin.anchorId, targetSlotId: slot.slotId, targetActivity: sanitizePromptText(slot.activity),
    targetRoomId: target.roomId, targetAnchorId: target.anchorId, scheduledAt: formatLocalIso(start, timeZone),
    idleDeadlineAt: formatLocalIso(Math.max(start, Math.min(force, idle)), timeZone),
    forceDeadlineAt: formatLocalIso(force, timeZone), hintInjectedSessions: [] }
}

function recoverWake(data: HouseData, pending: PendingTransition, now: number, emit: Emit, occurredAtMs = now): void {
  const world = data.world!, baked = data.baked!, source = currentPlace(world)
  const same = source.roomId === pending.originRoomId && source.anchorId === pending.originAnchorId
  const target = { roomId: pending.targetRoomId, anchorId: pending.targetAnchorId }
  const origin = { roomId: pending.originRoomId, anchorId: pending.originAnchorId }
  const destination = same ? source : [target, origin].find(place => !routeTo(baked, source, place).blockedReason) ?? source
  const returned = destination.roomId !== source.roomId || destination.anchorId !== source.anchorId
  applyPlace(world, baked, destination)
  world.agent.isSleep = pending.originIsSleep
  world.agent.currentActivity = pending.targetActivity
  world.pendingTransition = null
  setDnd(world, true, emit)
  const key = pending.originIsSleep ? (returned ? 'recoverSleepReturn' : 'recoverSleepInPlace')
    : (returned ? 'recoverActivityReturn' : 'recoverActivityInPlace')
  const text = renderHouseTemplate(data.config, key, { 活动: pending.targetActivity, 原房间: world.agent.currentRoomName,
    原落脚点: world.agent.currentAnchorName ? '的' + world.agent.currentAnchorName : '' })
  recordHouseEvent(data, now, { kind: 'recover', activity: text, room: null, anchor: null }, occurredAtMs)
}

function settlePending(data: HouseData, now: number, next: Occurrence | undefined, emit: Emit): void {
  const world = data.world!, pending = world.pendingTransition
  if (!pending) return
  const due = minDeadline(pending)
  if (next && next.start <= now && next.start <= due) {
    world.pendingTransition = null
    if (pending.kind === 'force_wake_window' && !next.slot.dnd) setDnd(world, false, emit)
    return
  }
  if (due > now) return
  const slot = data.schedule?.slots.find(item => item.slotId === pending.targetSlotId)
  if (!slot) { world.pendingTransition = null; return }
  const eventAt = Number.isFinite(due) ? Math.min(due, now) : now
  if (pending.kind === 'force_wake_window') recoverWake(data, pending, now, emit, eventAt)
  else enterSlot(data, slot, now, emit, true, eventAt)
}

export function settleSchedule(data: HouseData, now: number, emit: Emit): void {
  const world = data.world, schedule = data.schedule, baked = data.baked
  if (!world || !baked || !schedule || !schedule.slots.length) return
  const tz = houseTimeZone(data)
  // Keep enough prior occurrences for the full ledger window, plus a predecessor across midnight/DST.
  const timeline = occurrences(schedule.slots, now, 3, tz)
  let cursor = at(world.scheduleCursorAt)
  if (!Number.isFinite(cursor)) {
    const pending = world.pendingTransition
    const reference = pending ? at(pending.scheduledAt) : at(world.lastSeenBlueprint.seenAt)
    cursor = timeline.findLast(item => item.start <= reference
      && item.slot.slotId === (pending?.kind === 'schedule_transition' ? pending.targetSlotId : world.agent.activeSlotId))?.start ?? reference
    if (!Number.isFinite(cursor)) { alignSchedule(data, now, emit, false); return }
    world.scheduleCursorAt = formatLocalIso(cursor, tz)
  }
  const upcoming = timeline.filter(item => item.start > cursor)
  settlePending(data, now, upcoming[0], emit)
  for (const [index, occurrence] of upcoming.entries()) {
    if (occurrence.start > now) break
    const next = upcoming[index + 1]
    const { start, slot } = occurrence
    world.scheduleCursorAt = formatLocalIso(start, tz)
    const transition = makePending(world, baked, slot, start, 'schedule_transition', tz)
    const due = minDeadline(transition)
    if (next && due >= next.start && next.start <= now) continue
    if (due <= now) {
      const eventAt = Number.isFinite(due) ? Math.min(due, now) : now
      enterSlot(data, slot, now, emit, true, eventAt)
    } else world.pendingTransition = transition
  }
}

export function nextScheduleDeadline(data: HouseData, now: number): number {
  if (!data.world || !data.schedule) return Infinity
  const cursor = at(data.world.scheduleCursorAt)
  const next = occurrences(data.schedule.slots, now, 1, houseTimeZone(data))
    .find(item => (Number.isFinite(cursor) ? item.start > cursor : item.start > now))?.start ?? Infinity
  return Math.min(next, data.world.pendingTransition ? minDeadline(data.world.pendingTransition) : Infinity)
}

export function retimePending(data: HouseData): void {
  const world = data.world, pending = world?.pendingTransition
  const slot = pending && data.schedule?.slots.find(item => item.slotId === pending.targetSlotId)
  if (!world || !pending || !slot) return
  const tz = houseTimeZone(data)
  const start = at(pending.scheduledAt), reply = at(world.agent.lastReplyAt)
  const force = start + slot.forceEnterMinutes * minute
  const idleBase = pending.kind === 'force_wake_window' ? Math.max(start, reply) : reply
  pending.forceDeadlineAt = formatLocalIso(force, tz)
  pending.idleDeadlineAt = formatLocalIso(Math.max(start, Math.min(idleBase + slot.idleEnterMinutes * minute, force)), tz)
}

export function applyReplyTime(data: HouseData, repliedAt: number): void {
  const world = data.world!
  if (!Number.isFinite(repliedAt) || at(world.agent.lastReplyAt) >= repliedAt) return
  world.agent.lastReplyAt = formatLocalIso(repliedAt, houseTimeZone(data))
  retimePending(data)
}

function wakeSuffix(data: HouseData, slot: ScheduleSlot, now: number): string {
  const timeline = occurrences(data.schedule!.slots, now, 1, houseTimeZone(data))
  const index = timeline.findLastIndex(item => item.slot === slot && item.start <= now)
  const start = timeline[index]?.start, end = timeline[index + 1]?.start
  if (start === undefined || end === undefined || end <= start) return ''
  const elapsed = Math.min(now - start, end - start), remaining = Math.max(0, end - now)
  const long = end - start >= 120 * minute
  const since = long ? elapsed <= 60 * minute : elapsed <= (end - start) / 2
  if (long && !since && remaining > 60 * minute) return ''
  const key = slot.isSleep ? (since ? 'wakeTimeSuffixSleepElapsed' : 'wakeTimeSuffixSleepRemaining')
    : (since ? 'wakeTimeSuffixActivityElapsed' : 'wakeTimeSuffixActivityRemaining')
  return renderHouseTemplate(data.config, key, { 活动: sanitizePromptText(slot.activity), N: String(Math.max(1, Math.round((since ? elapsed : remaining) / minute))) })
}

export function forceWake(data: HouseData, now: number, sessionId: string, callerDisplayName: string, emit: Emit,
  onCallerText?: (text: string) => void): HouseForceWakeResult {
  if (!data.config.enabled) return { triggered: false, message: '房屋模块已停用，无需唤醒' }
  const world = data.world, baked = data.baked, slot = activeScheduleSlot(data)
  if (!world || !baked || !slot || !world.agent.dnd || world.pendingTransition?.kind === 'force_wake_window') {
    return { triggered: false, message: '无需唤醒' }
  }
  world.pendingTransition = makePending(world, baked, slot, now, 'force_wake_window', houseTimeZone(data))
  const asleep = world.pendingTransition.originIsSleep
  const activity = world.agent.currentActivity
  world.agent.dnd = false // Temporary window: leave the durable unread marker intact.
  world.agent.isSleep = false
  world.agent.currentActivity = '处理急事'
  const suffix = wakeSuffix(data, slot, now)
  const text = (caller: boolean) => renderHouseTemplate(data.config,
    asleep ? (caller ? 'wakeSleepCaller' : 'wakeSleepOther') : (caller ? 'wakeActivityCaller' : 'wakeActivityOther'),
    { 活动: activity, 唤醒者: caller ? sanitizePromptText(callerDisplayName) : '另有他人', 时间后缀: suffix })
  const callerText = text(true)
  onCallerText?.(callerText)
  registerSession(data, sessionId, now)
  recordHouseEvent(data, now, { kind: 'wake', room: null, anchor: null, activity: text(false),
    privateText: { sessionId, text: callerText }, recentSummary: '紧急唤醒' })
  return { triggered: true }
}

export function worldStatus(data: HouseData): HouseStatus {
  const enabled = data.config.enabled, agent = enabled ? data.world?.agent : undefined
  const active = activeScheduleSlot(data)
  return { enabled, hasPublishedBlueprint: Boolean(data.baked), dnd: agent?.dnd ?? false, isSleep: agent?.isSleep ?? false,
    isForceWakeWindow: Boolean(agent && data.world?.pendingTransition?.kind === 'force_wake_window'),
    roomName: agent?.currentRoomName ?? null, anchorName: agent?.currentAnchorName ?? null, activity: agent?.currentActivity ?? null,
    statusCommandReply: !enabled ? '房屋模块已停用' : !agent ? '尚未配置有效房屋图纸'
      : renderStatus((active?.activity === agent.currentActivity && active.statusText) || data.config.templates.statusDefault!,
        { 活动: agent.currentActivity, 房间: agent.currentRoomName, 落脚点: agent.currentAnchorName ?? '' }) }
}
