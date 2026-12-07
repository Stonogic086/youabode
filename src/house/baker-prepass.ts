import { ANCHOR_SALIENCE_THRESHOLD, effectiveEntityName, effectiveSalience, effectiveTags, effectiveViewFacing, getFurniture, getModularRole } from './catalog.js'
import { entityWorldCells, mountedSegment, unitEdgeKey, unitEdges } from './geometry.js'
import { sanitizePromptText } from './validator.js'
import type { AliasTarget, BakedHouse, Entity, ModularRole, Placement, Rotation, ViewFacing } from './types.js'
import {
  avg, boxCenter, boxOf, cellBox, cellKey, compareId, edgeBox, edgeKey, edgeMidpoint, keyCell, keyEdge, lineVisible,
  shapeDistance, type Box, type Direction, type Point,
} from './baker-grid.js'
import { compareMemberOrder as cmpItem, formatModularGroupNames, resolveModularClusters } from './modular-groups.js'
import { indexModularSurfaces, isModularSurfaceAccessory } from './modular-names.js'
import type { Scene } from './baker-scene.js'
import { ENTRY_WEIGHT, type Entry, type Walkable } from './baker-walkable.js'

export interface WallGeometry {
  box: Box
  exact?: Box[]
  center: Point
}

export interface Item {
  id: string
  roomId: string
  catalogId: string
  name: string
  display: string
  baseName: string
  placement: Placement
  keys: number[]
  box: Box
  exact?: Box[]
  wallAnchor?: WallGeometry
  center: Point
  sort: number[]
  rotation: Rotation
  viewFacing: ViewFacing
  salience: number
  tags: readonly string[]
  parentId?: string
  members?: Item[]
  modularRole?: ModularRole
  measureWord?: string
  modularGroup?: string
  wallUnits?: number[]
  wallFacing?: Direction
  attachment?: { id: string; distance: number; entry: boolean }
  absorbedByModularGroup?: boolean
  small: Item[]
  surface: Item[]
}

function individual(entity: Entity, roomId: string, parent?: Item): Item {
  const catalog = getFurniture(entity.catalogId)!
  const name = sanitizePromptText(effectiveEntityName(entity)) || catalog.defaultName
  const keys = parent ? [] : entityWorldCells(entity).map(cellKey)
  const mounted = mountedSegment(entity)
  const wallUnits = mounted ? unitEdges(mounted).map(edgeKey) : undefined
  const box = parent?.box ?? (wallUnits ? boxOf(unitEdges(mounted!).flatMap(unit => {
    const b = edgeBox(edgeKey(unit))
    return [{ x: b.left, y: b.top }, { x: b.right, y: b.bottom }]
  })) : boxOf(keys.map(keyCell), true))
  const sort = parent ? [...parent.sort, entity.localY!, entity.localX!] : [box.top, box.left]
  return { id: entity.id, catalogId: entity.catalogId, roomId, name, display: name, baseName: name, placement: catalog.placement,
    keys, box, center: boxCenter(box), sort, rotation: entity.rotation, viewFacing: effectiveViewFacing(entity),
    salience: effectiveSalience(entity), tags: effectiveTags(entity), measureWord: catalog.measureWord ?? '个', small: [], surface: [],
    ...(parent && { parentId: parent.id }), ...(catalog.modularGroup && { modularGroup: catalog.modularGroup,
       modularRole: getModularRole(entity.catalogId) }),
    ...(wallUnits && { wallUnits, wallFacing: entity.mountedEdge!.facing }) }
}

function mode<T>(values: T[]): T {
  const count = new Map<T, number>()
  for (const value of values) count.set(value, (count.get(value) ?? 0) + 1)
  return values.reduce((best, value) => count.get(value)! > count.get(best)! ? value : best)
}

export function mergeModularGroups(items: Item[], reserved = new Set(items.map(item => item.id)), blockedEdgeKeys?: ReadonlySet<string>,
  surfaces?: ReturnType<typeof indexModularSurfaces>) {
  const inputs = items.flatMap(item => item.placement === 'floor' && item.modularGroup ? [{ ...item,
    surface: surfaces?.get(item.id), modularGroup: item.modularGroup, modularRole: item.modularRole!, measureWord: item.measureWord!, cells: item.keys.map(keyCell) }] : [])
  const originals = new Map(items.map(item => [item.id, item]))
  const merged = new Map<string, Item>(), groups: Item[] = []
  for (const cluster of resolveModularClusters(inputs, blockedEdgeKeys)) {
    const members = cluster.members.map(m => originals.get(m.id)!)
    const primaries = members.filter(m => m.modularRole === 'primary')
    const mixed = members.some(m => m.modularRole === 'accessory')
    const item = members[0]!
    const keys = members.flatMap(member => member.keys).sort((a, b) => a - b)
    const box = boxOf(keys.map(keyCell), true), w = box.right - box.left, h = box.bottom - box.top
    const rectangle = keys.length === w * h
    let wallAnchor: WallGeometry | undefined
    if (mixed) {
      const pKeys = primaries.flatMap(member => member.keys).sort((a, b) => a - b)
      const pBox = boxOf(pKeys.map(keyCell), true)
      const pRect = pKeys.length === (pBox.right - pBox.left) * (pBox.bottom - pBox.top)
      wallAnchor = { box: pBox, exact: pRect ? [pBox] : pKeys.map(cellBox), center: avg(pKeys.map(key => boxCenter(cellBox(key)))) }
    }
    const { baseName, bakedName: name } = formatModularGroupNames(cluster.members, cluster.links)
    const group: Item = { ...item, name, display: name, baseName, box, keys, exact: rectangle ? [box] : keys.map(cellBox),
      ...(wallAnchor && { wallAnchor }),
      sort: [item.sort[0]!, item.sort[1]!], center: avg(keys.map(key => boxCenter(cellBox(key)))), members,
      rotation: mode(primaries.map(member => member.rotation)), viewFacing: mode(primaries.map(member => member.viewFacing)),
      salience: Math.max(...members.map(member => member.salience)), tags: [...new Set(members.flatMap(member => member.tags))],
      small: [], surface: [] }
    groups.push(group)
  }
  const seq = new Map<string, number>()
  for (const group of groups.sort(cmpItem)) {
    const type = group.modularGroup!
    let index = seq.get(type) ?? 0
    do group.id = `group_${type}_${++index}`
    while (reserved.has(group.id))
    seq.set(type, index)
    reserved.add(group.id)
    for (const member of group.members!) merged.set(member.id, group)
  }
  const singles = items.filter(item => !merged.has(item.id))
  return { items: [...singles, ...groups].sort(cmpItem), merged }
}

export function buildItems(floorEntities: Entity[], scene: Scene) {
  const eligible = floorEntities.filter(entity => !entity.hidden && getFurniture(entity.catalogId))
  const entityById = new Map(eligible.map(entity => [entity.id, entity]))
  const items = eligible.filter(entity => getFurniture(entity.catalogId)!.placement !== 'surface' && scene.roomById.has(entity.parentId))
    .map(entity => individual(entity, entity.parentId))
  const occupied = new Set(items.filter(item => item.placement === 'floor').flatMap(item => item.keys))
  const originals = new Map(items.map(item => [item.id, item]))
  const blocked = new Set(Array.from(scene.edges.keys(), key => unitEdgeKey(keyEdge(key))))
  const { items: mergedItems, merged } = mergeModularGroups(items, new Set(eligible.map(entity => entity.id)), blocked,
    indexModularSurfaces(eligible, sanitizePromptText))
  const visible = new Map(scene.rooms.map(room => [room.id, [] as Item[]]))
  for (const item of mergedItems) visible.get(item.roomId)!.push(item)
  for (const entity of eligible) {
    if (getFurniture(entity.catalogId)!.placement !== 'surface') continue
    const originalParent = originals.get(entity.parentId)
    if (!originalParent) continue
    const parent = merged.get(entity.parentId) ?? originalParent
    const child = individual(entity, parent.roomId, originalParent)
    child.parentId = parent.id
    if (merged.has(entity.parentId) && isModularSurfaceAccessory(entity, entityById.get(entity.parentId))) child.absorbedByModularGroup = true
    parent.surface.push(child)
    visible.get(parent.roomId)!.push(child)
  }
  for (const items of visible.values()) items.sort(cmpItem)
  for (const item of mergedItems) item.surface.sort(cmpItem)
  return { items: mergedItems, visible, occupied }
}
export type Items = ReturnType<typeof buildItems>

export function disambiguateEntities(items: Item[], roomName: string) {
  const nameGroups = new Map<string, Item[]>()
  const ambiguous: BakedHouse['ambiguousNames'][string] = Object.create(null)
  const used = new Set(items.map(item => item.name))
  for (const item of items) {
    if (!nameGroups.has(item.name)) nameGroups.set(item.name, [])
    nameGroups.get(item.name)!.push(item)
  }
  for (const [name, group] of nameGroups) {
    if (group.length === 1) continue
    let seq = 0
    for (const item of group) {
      do item.display = `${roomName}${name}${++seq}`
      while (used.has(item.display))
      used.add(item.display)
    }
    ambiguous[name] = group.map(item => item.display)
  }
  return { nameGroups, ambiguous }
}

export const itemDistance = (a: Item, b: Item): number => shapeDistance(a.box, b.box, a.exact, b.exact)
export const distanceToUnits = (item: Item, units: number[]): number =>
  units.reduce((min, key) => Math.min(min, shapeDistance(item.box, edgeBox(key), item.exact)), Infinity)

export function resolveSmallItemAttachments(items: Item[], entries: Entry[], opaque: Uint8Array) {
  const large = items.filter(item => item.placement === 'floor' && item.salience >= ANCHOR_SALIENCE_THRESHOLD)
  const nearEntry = new Map<string, Item[]>()
  for (const item of items) {
    if (item.placement !== 'floor' || item.salience >= ANCHOR_SALIENCE_THRESHOLD) continue
    const candidates = [
      ...large.map(parent => ({ id: parent.id, distance: itemDistance(item, parent), weight: parent.salience,
        point: parent.center, parent, entry: false })),
      ...entries.map(entry => ({ id: entry.id, distance: distanceToUnits(item, entry.viewUnits), weight: ENTRY_WEIGHT,
        point: entry.point, parent: null, entry: true })),
    ].filter(candidate => candidate.distance <= 3 && lineVisible(item.center, candidate.point, opaque))
    const winner = candidates.sort((a, b) => a.distance - b.distance || b.weight - a.weight || compareId(a.id, b.id))[0]
    if (!winner) continue
    const { id, distance, entry, parent } = winner
    item.attachment = { id, distance, entry }
    if (parent) parent.small.push(item)
    else {
      if (!nearEntry.has(id)) nearEntry.set(id, [])
      nearEntry.get(id)!.push(item)
    }
  }
  return nearEntry
}

export function buildEntityIndex(scene: Pick<Scene, 'rooms'>, walk: Walkable, collection: Items, opaqueByRoom: ReadonlyMap<string, Uint8Array>) {
  const roomAnchors: BakedHouse['roomAnchors'] = Object.create(null)
  const anchorNames: BakedHouse['anchorNames'] = Object.create(null)
  const groupMembers: BakedHouse['groupMembers'] = Object.create(null)
  const aliasMap: BakedHouse['aliasMap'] = Object.create(null)
  const ambiguousNames: BakedHouse['ambiguousNames'] = Object.create(null)
  const entityIndex: BakedHouse['entityIndex'] = Object.create(null)
  const anchorsByRoom = new Map<string, Item[]>(), entryItems = new Map<string, Map<string, Item[]>>()
  for (const room of scene.rooms) {
    const items = collection.visible.get(room.id)!
    const { nameGroups, ambiguous } = disambiguateEntities(items, room.name)
    entryItems.set(room.id, resolveSmallItemAttachments(items, walk.entries.get(room.id)!, opaqueByRoom.get(room.id)!))
    const anchors = items.filter(item => item.placement === 'floor' && !item.attachment)
    anchorsByRoom.set(room.id, anchors)
    roomAnchors[room.id] = anchors.map(item => item.id)
    ambiguousNames[room.id] = ambiguous
    const aliases: Record<string, AliasTarget> = Object.create(null)
    aliasMap[room.id] = aliases
    const targets = new Map<string, AliasTarget>()
    for (const item of items) {
      const roomFloor: AliasTarget = { targetType: 'room_floor', roomId: room.id }
      let target: AliasTarget = roomFloor
      let role: BakedHouse['entityIndex'][string]['role'] = item.placement === 'wall' ? 'wall' : 'surface'
      if (item.placement === 'floor') {
        if (item.attachment) {
          role = 'attached_small'
          if (!item.attachment.entry) target = { targetType: 'redirect_anchor', anchorId: item.attachment.id }
        } else {
          role = 'anchor'
          target = { targetType: 'anchor', anchorId: item.id }
          anchorNames[item.id] = item.display
        }
      } else if (item.placement === 'surface') {
        const parent = items.find(candidate => candidate.id === item.parentId)!
        if (!parent.attachment || !parent.attachment.entry) target = {
          targetType: 'redirect_anchor', anchorId: parent.attachment?.id ?? item.parentId!,
        }
      }
      targets.set(item.id, target)
      const targetAnchorId = target.targetType === 'room_floor' ? null : target.anchorId
      entityIndex[item.id] = { roomId: room.id, displayName: item.display, rawName: item.name, placement: item.placement,
        role, targetAnchorId, ...(role === 'anchor' && { viewFacing: item.viewFacing,
          surfaceChildren: item.surface.map(child => child.id), attachedSmallItems: item.small.map(child => child.id) }) }
      if (item.members) {
        groupMembers[item.id] = item.members.map(member => member.id)
        for (const member of item.members) entityIndex[member.id] = { roomId: room.id, displayName: item.display,
          rawName: member.name, placement: 'floor', role: 'group_member', targetAnchorId }
      }
      aliases[item.display] = target
    }
    const baseCounts = new Map<string, number>()
    for (const item of items) baseCounts.set(item.baseName, (baseCounts.get(item.baseName) ?? 0) + 1)
    for (const item of items) {
      const target = targets.get(item.id)!
      for (const name of [nameGroups.get(item.name)!.length === 1 ? `${room.name}${item.name}` : '',
        item.members && baseCounts.get(item.baseName) === 1 ? item.baseName : '']) {
        if (name && !Object.hasOwn(aliases, name) && !Object.hasOwn(ambiguous, name)) aliases[name] = target
      }
    }
  }
  return { roomAnchors, anchorNames, groupMembers, aliasMap, ambiguousNames, entityIndex, anchorsByRoom, entryItems }
}
export type Index = ReturnType<typeof buildEntityIndex>

export const unitsCenter = (units: number[]): Point => avg(units.map(edgeMidpoint))
