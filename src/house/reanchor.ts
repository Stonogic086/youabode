import { HOUSE_SCHEDULE_DAYS, HOUSE_SCHEDULE_TIMEOUTS, HOUSE_SLEEP_SCHEDULE_TIMEOUTS } from '../house-web/core/schedule-validator.js'
import { effectiveSalience, effectiveTags, getEntityBaseSize } from './catalog.js'
import { resolveHouseTimeZone } from './house-time.js'
import { HOUSE_SCHEMA_VERSION as v } from './types.js'
import type { AffectedScheduleSlot, BakedHouse, Blueprint, Schedule, ScheduleSlot, WorldState } from './types.js'

export interface Place { roomId: string; anchorId: string | null }
type Landing = Place & { change?: AffectedScheduleSlot['changeType']; reason?: string }

export function firstScheduleRoomId(baked: BakedHouse): string | null { return Object.keys(baked.rooms)[0] ?? null }
export function roomFloorLabel(roomName: string | null | undefined): string { return `${roomName || '房间'}地板` }
export function mainFloor(baked: BakedHouse): Place { return { roomId: baked.mainEntranceRoomId, anchorId: null } }
export function currentPlace(world: WorldState): Place {
  return { roomId: world.agent.currentRoomId, anchorId: world.agent.currentAnchorId }
}
export function slotPlace(baked: BakedHouse, slot: ScheduleSlot): Place {
  return slot.roomId ? { roomId: slot.roomId, anchorId: slot.anchorId } : mainFloor(baked)
}
export function placeNames(baked: BakedHouse, place: Place): { roomName: string; anchorName: string | null } {
  return { roomName: baked.rooms[place.roomId]?.name ?? '', anchorName: place.anchorId ? baked.anchorNames[place.anchorId] ?? null : null }
}

const landingReason = {
  absorbed: (dest: string) => `原落脚点现归属${dest}，请复核`,
  deletedAnchor: (floor: string) => `原落脚点已删除，已回退至${floor}`,
  overlap: (floor: string) => `原房间已重划，已按重叠面积回退至${floor}`,
  deletedRoom: (floor: string) => `原房间已删除，已回退至${floor}`,
  missingBed: (floor: string) => `未找到带睡眠标签的家具，已暂回退至${floor}`,
}

/** Older schedules stored these display labels verbatim in reviewReason. */
export function normalizeReviewReason(slot: ScheduleSlot, baked: BakedHouse): ScheduleSlot['reviewReason'] {
  const reason = slot.reviewReason
  if (!slot.needsReview || !reason) return reason
  const floor = roomFloorLabel((slot.roomId && baked.rooms[slot.roomId]?.name) || slot.roomName)
  switch (reason) {
    case '原落脚点现归属相邻家具或房间空地，请复核':
      return landingReason.absorbed((slot.anchorId && baked.anchorNames[slot.anchorId]) || slot.anchorName || floor)
    case '原落脚点已删除，已回退至房间空地': return landingReason.deletedAnchor(floor)
    case '原房间已重划，已回退至重叠面积最大的房间空地': return landingReason.overlap(floor)
    case '原房间已删除，已回退至入户厅空地': return landingReason.deletedRoom(floor)
    case '未找到带睡眠标签的家具，已暂回退至入户厅空地': return landingReason.missingBed(floor)
    default: return reason
  }
}

export function applyPlace(world: WorldState, baked: BakedHouse, place: Place): void {
  const names = placeNames(baked, place)
  Object.assign(world.agent, { currentRoomId: place.roomId, currentAnchorId: place.anchorId,
    currentRoomName: names.roomName, currentAnchorName: names.anchorName })
}

function positionOf(baked: BakedHouse, id: string): Place | undefined {
  const row = baked.entityIndex[id]
  return row && { roomId: row.roomId, anchorId: row.role === 'anchor' ? id : row.targetAnchorId }
}

function groupReplacement(old: BakedHouse, next: BakedHouse, id: string): string | undefined {
  const members = old.groupMembers[id]
  if (!members?.length) return undefined
  const counts = new Map<string, number>()
  for (const member of members) {
    const item = next.entityIndex[member]
    if (!item) continue
    const key = item.role === 'group_member' ? item.targetAnchorId : member
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || compareId(a, b))[0]?.[0]
}

function compareId(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }

function overlapRoom(old: BakedHouse, next: BakedHouse, roomId: string): string | undefined {
  const key = ({ x, y }: { x: number; y: number }) => `${x},${y}`
  const previous = new Set((old.roomCells[roomId] ?? []).map(key))
  let best: string | undefined, count = 0
  for (const id of Object.keys(next.roomCells).sort(compareId)) {
    const score = next.roomCells[id]!.reduce((n, cell) => n + Number(previous.has(key(cell))), 0)
    if (score > count) { best = id; count = score }
  }
  return best
}

function reanchorPlace(old: BakedHouse, next: BakedHouse, position: Place, overlap: boolean): Landing {
  const { roomId, anchorId } = position
  if (anchorId) {
    const replacement = old.groupMembers[anchorId]
      ? groupReplacement(old, next, anchorId) : anchorId
    const retained = replacement ? positionOf(next, replacement) : undefined
    if (retained) {
      if (retained.roomId !== roomId) return { ...retained, change: 'reanchored_room', reason: '原落脚点已移至另一房间，请复核' }
      const absorbed = replacement && !next.groupMembers[replacement] && next.entityIndex[replacement]?.role !== 'anchor'
        && next.entityIndex[replacement]?.role !== 'group_member'
      if (absorbed) {
        const names = placeNames(next, retained)
        return { ...retained, change: 'fallback_room_floor', reason: landingReason.absorbed(names.anchorName ?? roomFloorLabel(names.roomName)) }
      }
      return retained
    }
  }
  const floor = (id: string) => roomFloorLabel(next.rooms[id]?.name)
  if (Object.hasOwn(next.rooms, roomId)) {
    return anchorId ? { roomId, anchorId: null, change: 'fallback_room_floor', reason: landingReason.deletedAnchor(floor(roomId)) }
      : { roomId, anchorId: null }
  }
  const replacement = overlap ? overlapRoom(old, next, roomId) : undefined
  return replacement ? { roomId: replacement, anchorId: null, change: 'reanchored_room', reason: landingReason.overlap(floor(replacement)) }
    : { ...mainFloor(next), change: 'fallback_main_entrance', reason: landingReason.deletedRoom(floor(next.mainEntranceRoomId)) }
}

function row(slot: ScheduleSlot, changeType: AffectedScheduleSlot['changeType'], reason: string): AffectedScheduleSlot {
  return { slotId: slot.slotId, startTime: slot.startTime, activity: slot.activity, changeType, reason }
}

export function defaultSchedule(blueprint: Blueprint, baked: BakedHouse, updatedAt: string, timeZone?: string): { schedule: Schedule; affected: AffectedScheduleSlot[] } {
  const beds = blueprint.floors[0].entities.flatMap(entity => {
    if (entity.hidden || !effectiveTags(entity).includes('sleep')) return []
    const land = positionOf(baked, entity.id)
    if (!land?.anchorId) return []
    const size = getEntityBaseSize(entity)
    return [{ land, id: entity.id, bedroom: Number(baked.rooms[land.roomId]?.type === 'bedroom'),
      salience: effectiveSalience(entity), area: size.w * size.h }]
  }).sort((a, b) => b.bedroom - a.bedroom || b.salience - a.salience || b.area - a.area || compareId(a.id, b.id))
  const bed = beds[0]?.land, fallback = mainFloor(baked)
  const common = { statusText: null, note: null, locationMode: 'indoor' as const }
  const idleFloor = { roomId: firstScheduleRoomId(baked) ?? fallback.roomId, anchorId: null }
  const reason = landingReason.missingBed(roomFloorLabel(baked.rooms[fallback.roomId]?.name))
  const sleep: ScheduleSlot = { ...common, ...HOUSE_SLEEP_SCHEDULE_TIMEOUTS, days: [...HOUSE_SCHEDULE_DAYS], slotId: 'slot_default_sleep',
    activity: '睡觉', startTime: '23:30', ...bed ?? fallback, ...placeNames(baked, bed ?? fallback),
    dnd: true, isSleep: true, deletable: false, needsReview: !bed, reviewReason: bed ? null : reason }
  const idle: ScheduleSlot = { ...common, ...HOUSE_SCHEDULE_TIMEOUTS, days: [...HOUSE_SCHEDULE_DAYS], slotId: 'slot_default_idle', activity: '发呆',
    startTime: '08:00', ...idleFloor, ...placeNames(baked, idleFloor), dnd: false, isSleep: false,
    deletable: true, needsReview: false, reviewReason: null }
  return { schedule: { schemaVersion: v, timeZone: resolveHouseTimeZone(timeZone), updatedAt, slots: [idle, sleep] }, affected: bed ? [] : [row(sleep, 'fallback_main_entrance', reason)] }
}

export function reanchorSchedule(schedule: Schedule, old: BakedHouse, next: BakedHouse): { schedule: Schedule; affected: AffectedScheduleSlot[] } {
  const affected: AffectedScheduleSlot[] = []
  const slots = schedule.slots.map(slot => {
    if (!slot.roomId) return slot
    const { roomId, anchorId, change, reason } = reanchorPlace(old, next, { roomId: slot.roomId, anchorId: slot.anchorId }, true)
    if (change && reason) affected.push(row(slot, change, reason))
    return { ...slot, roomId, anchorId, ...placeNames(next, { roomId, anchorId }),
      ...(change ? { needsReview: true, reviewReason: reason } : {}) }
  })
  return { schedule: { ...schedule, slots }, affected }
}

export function reanchorWorld(world: WorldState, old: BakedHouse, next: BakedHouse, updatedAt: string): void {
  applyPlace(world, next, reanchorPlace(old, next, currentPlace(world), false))
  world.lastSeenBlueprint = { blueprintId: next.sourceBlueprintId, revision: next.sourceRevision, seenAt: updatedAt }
  const pending = world.pendingTransition
  if (pending) {
    const origin = reanchorPlace(old, next, { roomId: pending.originRoomId, anchorId: pending.originAnchorId }, false)
    const target = reanchorPlace(old, next, { roomId: pending.targetRoomId, anchorId: pending.targetAnchorId }, true)
    Object.assign(pending, { originRoomId: origin.roomId, originAnchorId: origin.anchorId,
      targetRoomId: target.roomId, targetAnchorId: target.anchorId })
  }
}
