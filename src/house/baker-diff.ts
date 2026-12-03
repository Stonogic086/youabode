import { HOUSE_CATALOG } from './catalog.js'
import type { BakedHouse, DiffAnchorFingerprint, DiffFingerprint, DiffRoomFingerprint } from './types.js'
import { compareId } from './baker-grid.js'
import { CELL_AREA } from './baker-l1.js'
import type { Scene } from './baker-scene.js'
import { DEFAULT_ENTRY, type PublishedWalkable as Walkable } from './baker-walkable.js'

export function buildDiffFingerprint(houseName: string, scene: Scene, walk: Walkable,
  baked: Pick<BakedHouse, 'roomAnchors' | 'anchorNames' | 'groupMembers' | 'blockedAnchors' | 'defaultEntryDoor' | 'shortestPathEntryMatrix'>): DiffFingerprint {
  const from = walk.main.roomId, paths = baked.shortestPathEntryMatrix
  const rooms: DiffRoomFingerprint[] = scene.rooms.map(room => ({ id: room.id, name: room.name, type: room.type,
    areaSqm: room.keys.length * CELL_AREA, wallStyle: room.wallStyle, flooring: room.flooring, reachable: paths[from]![room.id]!.reachable }))
  const anchors: DiffAnchorFingerprint[] = scene.rooms.flatMap(room => {
    const blocked = new Set(baked.blockedAnchors[room.id]![baked.defaultEntryDoor[room.id] ?? DEFAULT_ENTRY])
    return baked.roomAnchors[room.id]!.map(id => ({ id, roomId: room.id, roomName: room.name,
      displayName: baked.anchorNames[id]!, memberIds: baked.groupMembers[id] ?? [id], isBlocked: blocked.has(id) }))
  }).sort((a, b) => compareId(a.id, b.id))
  const blockedTransitions: DiffFingerprint['blockedTransitions'] = []
  for (const room of scene.rooms) for (const target of scene.rooms) {
    const step = paths[room.id]![target.id]!
    if (!step.reachable && step.blockedReason) blockedTransitions.push({ fromRoomId: room.id, toRoomId: target.id, reason: step.blockedReason })
  }
  return { houseName, rooms, anchors, blockedTransitions }
}

const indexById = <T extends { id: string }>(values: T[]) => new Map(values.map(value => [value.id, value]))
const signature = (ids: string[]) => [...ids].sort(compareId).join('\0')

function matchAnchors(prev: DiffAnchorFingerprint[], next: DiffAnchorFingerprint[]) {
  const matches = new Map<string, DiffAnchorFingerprint>(), used = new Set<string>()
  const nextById = indexById(next)
  const match = (old: DiffAnchorFingerprint, current: DiffAnchorFingerprint) => {
    matches.set(old.id, current)
    used.add(current.id)
  }
  for (const item of prev) {
    const hit = nextById.get(item.id)
    if (hit && hit.memberIds.length === 1 && item.memberIds.length === 1) match(item, hit)
  }
  const remaining = prev.filter(item => !matches.has(item.id)).flatMap(item => {
    const members = new Set(item.memberIds)
    return next.filter(value => !used.has(value.id)).map(value => ({ item, value, overlap: value.memberIds.filter(id => members.has(id)).length }))
      .filter(entry => entry.overlap)
  }).sort((a, b) => b.overlap - a.overlap || compareId(a.item.id, b.item.id) || compareId(a.value.id, b.value.id))
  for (const { item, value } of remaining) if (!matches.has(item.id) && !used.has(value.id)) match(item, value)
  return { matches, used }
}

function matchRooms(previous: DiffRoomFingerprint[], current: DiffRoomFingerprint[]) {
  const oldByNewId = indexById(previous), newById = indexById(current)
  const newIdByOldId = new Map<string, string>()
  const removed = previous.filter(room => !newById.has(room.id)).sort((a, b) => compareId(b.id, a.id))
  const roomKey = (room: DiffRoomFingerprint) => JSON.stringify([room.name, room.type])
  const candidates = new Map<string, DiffRoomFingerprint[]>()
  for (const room of removed) {
    oldByNewId.delete(room.id)
    const key = roomKey(room), group = candidates.get(key)
    if (group) group.push(room)
    else candidates.set(key, [room])
  }
  // Stable IDs take precedence. Pair redraws in ascending ID order on both sides.
  for (const room of [...current].sort((a, b) => compareId(a.id, b.id))) {
    const old = oldByNewId.get(room.id) ?? candidates.get(roomKey(room))?.pop()
    if (old) {
      oldByNewId.set(room.id, old)
      newIdByOldId.set(old.id, room.id)
    }
  }
  return { oldByNewId, newIdByOldId, newById }
}

type Blocked = DiffFingerprint['blockedTransitions'][number]
function transitionKey(value: Blocked) { return JSON.stringify([value.fromRoomId, value.toRoomId]) }

export function computeHouseDiff(previous: DiffFingerprint, current: DiffFingerprint): string | null {
  const lines: string[] = []
  const { oldByNewId, newIdByOldId, newById } = matchRooms(previous.rooms, current.rooms)
  const lost = (id: string) => !newIdByOldId.has(id), gained = (id: string) => !oldByNewId.has(id)
  if (previous.houseName !== current.houseName) lines.push(`房屋由${previous.houseName}改名为${current.houseName}`)
  for (const room of current.rooms) {
    const old = oldByNewId.get(room.id)
    if (!old) {
      lines.push(`新增${room.name}`)
      continue
    }
    const changes = [old.name !== room.name ? `由${old.name}改名` : '', old.type !== room.type ?
      `改为${HOUSE_CATALOG.roomTypes[room.type]}` : '', old.areaSqm !== room.areaSqm ? `面积改为${room.areaSqm}㎡` : '',
    old.wallStyle !== room.wallStyle ? `墙面改为${HOUSE_CATALOG.wallStyles[room.wallStyle].label}` : '',
    old.flooring !== room.flooring ? `地面改为${room.flooring ? HOUSE_CATALOG.flooringMaterials[room.flooring] : '未指定材质'}` : ''].filter(Boolean)
    if (changes.length) lines.push(`${room.name}${changes.join('，')}`)
    if (old.reachable !== room.reachable) lines.push(room.reachable ? `${room.name}重新与入户厅连通` : `${room.name}暂时与入户厅不通`)
  }
  for (const room of previous.rooms) if (lost(room.id)) lines.push(`移除了${room.name}`)
  const { matches, used } = matchAnchors(previous.anchors, current.anchors)
  const currentMembers = new Set(current.anchors.flatMap(item => item.memberIds))
  const oldMembers = new Set(previous.anchors.flatMap(item => item.memberIds))
  for (const old of previous.anchors) {
    const item = matches.get(old.id)
    if (!item) {
      if (!lost(old.roomId) && !old.memberIds.some(id => currentMembers.has(id))) lines.push(`${old.roomName}移走了${old.displayName}`)
      continue
    }
    if (newIdByOldId.get(old.roomId) !== item.roomId) lines.push(`${old.displayName}搬到了${item.roomName}`)
    if (signature(old.memberIds) !== signature(item.memberIds)) lines.push(`${item.roomName}的${old.displayName}重新拼接为${item.displayName}`)
    else if (old.displayName !== item.displayName) lines.push(`${item.roomName}的${old.displayName}改名为${item.displayName}`)
    if (old.isBlocked !== item.isBlocked) lines.push(item.isBlocked ? `暂时走不到${item.roomName}的${item.displayName}` :
      `现在可以走到${item.roomName}的${item.displayName}`)
  }
  for (const item of current.anchors) if (!used.has(item.id) && !gained(item.roomId) && !item.memberIds.some(id => oldMembers.has(id))) {
    lines.push(`${item.roomName}新增${item.displayName}`)
  }
  const blockedOld = new Map<string, Blocked>()
  for (const item of previous.blockedTransitions) {
    const fromRoomId = newIdByOldId.get(item.fromRoomId), toRoomId = newIdByOldId.get(item.toRoomId)
    if (fromRoomId === undefined || toRoomId === undefined) continue
    const aligned = { ...item, fromRoomId, toRoomId }
    blockedOld.set(transitionKey(aligned), aligned)
  }
  const blockedNew = new Map(current.blockedTransitions.map(value => [transitionKey(value), value]))
  for (const item of current.blockedTransitions) {
    const old = blockedOld.get(transitionKey(item))
    if (gained(item.fromRoomId) || gained(item.toRoomId) || old?.reason === item.reason) continue
    lines.push(`从${newById.get(item.fromRoomId)!.name}出发，${item.reason}`)
  }
  for (const [key, item] of blockedOld) {
    if (blockedNew.has(key)) continue
    lines.push(`${newById.get(item.fromRoomId)!.name}到${newById.get(item.toRoomId)!.name}恢复畅通`)
  }
  return lines.length ? lines.slice(0, 10).join('；') + (lines.length > 10 ? '；其余细节微调略' : '') : null
}
