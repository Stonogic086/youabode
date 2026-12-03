import { scheduleSlotAt } from '../house-web/core/schedule-validator.js'
import { HOUSE_TEXT_LIMITS, houseTextLength } from './house-text.js'
import { resolveHouseTimeZone } from './house-time.js'
import type { PositionMoveArgs, PositionMoveResult } from './core-contract.js'
import { activeScheduleSlot, applySlotState, routeTo, setDnd, type Emit } from './fsm.js'
import { recordHouseEvent, registerSession } from './ledger.js'
import { applyPlace, currentPlace, slotPlace, type Place } from './reanchor.js'
import { sanitizePromptText } from './settings.js'
import type { HouseData } from './storage.js'
import type { AliasTarget, BakedHouse, ScheduleSlot } from './types.js'

const helpLimit = 300
const unknown = (name: string) => `房子里好像没有${name}呢，再想想吧`
const own = <T>(record: Record<string, T> | undefined, id: string): T | undefined =>
  record && Object.hasOwn(record, id) ? record[id] : undefined

export function rejectedMove(feedbackText: string): PositionMoveResult { return { ok: false, moveType: 'rejected', feedbackText } }

function help(baked: BakedHouse, source: Place): PositionMoveResult {
  const describe = (ids: string[]) => ids.filter(id => !routeTo(baked, source, { roomId: id, anchorId: null }).blockedReason).map(id => {
    const names = (baked.roomAnchors[id] ?? []).filter(anchorId => !routeTo(baked, source, { roomId: id, anchorId }).blockedReason)
      .map(anchorId => baked.anchorNames[anchorId] ?? anchorId)
    return `${baked.rooms[id]!.name}：${names.length ? names.join('、') : '空地'}`
  }).join('；')
  const all = describe(Object.keys(baked.rooms))
  const nearby = houseTextLength(all) > helpLimit ? describe([source.roomId, ...(baked.rooms[source.roomId]?.adjacentRoomIds ?? [])]) : all
  const characters = Array.from(nearby)
  return { ok: true, moveType: 'help', feedbackText: characters.length > helpLimit ? `${characters.slice(0, helpLimit - 1).join('')}…` : nearby }
}

function aliasPlace(roomId: string, alias: AliasTarget): Place {
  return alias.targetType === 'room_floor' ? { roomId: alias.roomId, anchorId: null } : { roomId, anchorId: alias.anchorId }
}

type Choice = { place: Place; steps?: number } | { error: string }
const ambiguous = (names: string[]) => ({ error: `这个名称有重名，请填写：${[...new Set(names)].join('、')}` })

function candidate(baked: BakedHouse, roomId: string, name: string): Choice | undefined {
  const alias = own(baked.aliasMap[roomId], name)
  if (alias) return { place: aliasPlace(roomId, alias) }
  const names = own(baked.ambiguousNames[roomId], name)
  if (names?.length) return ambiguous(names)
}

function resolveAnchor(baked: BakedHouse, source: Place, name: string): Choice {
  const here = candidate(baked, source.roomId, name)
  if (here) return here
  const all = Object.entries(baked.rooms)
  for (const [id, room] of all) {
    if (id !== source.roomId && name.startsWith(room.name) && own(baked.aliasMap[id], name)) return candidate(baked, id, name)!
  }
  const remote = all.flatMap(([id, room]) => {
    const path = baked.shortestPathEntryMatrix[source.roomId]?.[id]
    if (id === source.roomId || !path?.reachable || path.steps === null || (!own(baked.aliasMap[id], name) && !own(baked.ambiguousNames[id], name))) return []
    return [{ id, label: room.name, steps: path.steps }]
  }).sort((a, b) => a.steps - b.steps || a.id.localeCompare(b.id))
  const nearest = remote[0]
  if (!nearest) return { error: unknown(name) }
  const ties = remote.filter(item => item.steps === nearest.steps)
  if (ties.length > 1) return ambiguous(ties.flatMap(({ id, label }) => own(baked.ambiguousNames[id], name) ?? [`${label}${name}`]))
  return candidate(baked, nearest.id, name)!
}

function choosePlace(baked: BakedHouse, source: Place, room?: string, anchor?: string): Choice {
  if (room) {
    const roomId = Object.entries(baked.rooms).find(([, value]) => value.name === room)?.[0] ?? (own(baked.rooms, room) ? room : null)
    if (!roomId) return { error: unknown(room) }
    if (!anchor) return { place: { roomId, anchorId: null } }
    return candidate(baked, roomId, anchor) ?? { error: unknown(anchor) }
  }
  return anchor ? resolveAnchor(baked, source, anchor) : { place: source }
}

function view(baked: BakedHouse, source: Place, target: Place, entry: string | null): PositionMoveResult {
  const across = source.roomId !== target.roomId
  const around = baked.roomViews[target.roomId]?.[`from_${entry ?? 'default'}`] ?? ''
  const close = target.anchorId ? baked.furnitureViews[target.anchorId] ?? '' : ''
  const moveType = target.anchorId ? (across ? 'crossRoomToAnchor' : 'sameRoomToAnchor') : (across ? 'crossRoom' : 'sameRoom')
  return { ok: true, moveType, feedbackText: across && close ? `${around}\n${close}` : close || around }
}

export function executePositionMove(data: HouseData, now: number, sessionId: string, args: PositionMoveArgs, emit: Emit): PositionMoveResult {
  const baked = data.baked!, world = data.world!, source = currentPlace(world)
  const room = sanitizePromptText(args.room ?? ''), anchor = sanitizePromptText(args.anchor ?? ''), activity = sanitizePromptText(args.activity ?? '')
  if (!room && !anchor && !activity) return help(baked, source)
  if (!activity) return rejectedMove('记得写上要做的活动，比如读书或只是看一看')
  if (houseTextLength(activity) > HOUSE_TEXT_LIMITS.activity) return rejectedMove(`活动名最多 ${HOUSE_TEXT_LIMITS.activity} 字`)
  const pending = world.pendingTransition
  const activeSlot = activeScheduleSlot(data)
  const currentSlot = scheduleSlotAt(data.schedule?.slots ?? [], new Date(now), resolveHouseTimeZone(data.schedule?.timeZone))
  const targetSlot = pending ? data.schedule?.slots.find(slot => slot.slotId === pending.targetSlotId) : currentSlot
  const forcedReturn = pending?.kind === 'force_wake_window' && pending.targetActivity === activity
  const onlyActivity = !room && !anchor
  const enter: ScheduleSlot | undefined = (forcedReturn || (onlyActivity && (pending?.targetActivity ?? targetSlot?.activity) === activity)) ? targetSlot : undefined
  const choice = enter && onlyActivity ? { place: pending ? { roomId: pending.targetRoomId, anchorId: pending.targetAnchorId } : slotPlace(baked, enter) }
    : choosePlace(baked, source, room, anchor)
  if ('error' in choice) return rejectedMove(choice.error)
  const route = routeTo(baked, source, choice.place)
  if (route.blockedReason && !(enter && onlyActivity)) return rejectedMove(route.blockedReason)
  const target = route.blockedReason ? source : choice.place
  const wasAsleep = world.agent.isSleep
  if (enter) applySlotState(data, enter, target, emit)
  else {
    applyPlace(world, baked, target)
    world.agent.currentActivity = activity
    if (pending?.kind === 'force_wake_window' && !pending.originIsSleep && activity !== pending.targetActivity) {
      world.pendingTransition = null
      setDnd(world, false, emit)
    } else if (activeSlot?.dnd && !activeSlot.isSleep && activeSlot === currentSlot && activity === activeSlot.activity && !world.agent.dnd) {
      setDnd(world, true, emit)
    }
  }
  const slotNote = enter?.note && !forcedReturn ? sanitizePromptText(enter.note) : ''
  registerSession(data, sessionId, now)
  recordHouseEvent(data, now, { kind: 'move', activity, room: world.agent.currentRoomName, anchor: world.agent.currentAnchorName,
    mutedSession: sessionId, wakePrefix: Boolean(enter && wasAsleep && !enter.isSleep), ...(slotNote && { note: slotNote }) })
  const result: PositionMoveResult = onlyActivity && (route.blockedReason || (target.roomId === source.roomId && target.anchorId === source.anchorId))
    ? { ok: true, moveType: 'activity', feedbackText: route.blockedReason ? `${route.blockedReason}，你在原地${activity}` : `你现在正在${activity}` }
    : view(baked, source, target, route.entryId)
  if (slotNote) result.feedbackText += ` 注：${slotNote}`
  return result
}
