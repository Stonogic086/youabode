import { HOUSE_CATALOG } from './catalog.js'
import {
  boxOf, cellBox, compareId, dot, edgeBox, edgeFacing, edgeMidpoint, edgeSides, keyCell,
  move, OPPOSITE, RIGHT, shapeDistance, VECTOR, type Box, type Direction, type Point,
} from './baker-grid.js'
import { localWidth, rayDistance, type BoundaryEdge, type Topology, type WallNode } from './baker-l2-topology.js'
import { facingOrder, type Zone } from './baker-l2-visibility.js'
import { unitsCenter, type Index, type Item, type Items } from './baker-prepass.js'
import type { Room, Scene } from './baker-scene.js'
import { blockedReason, ENTRY_WEIGHT, otherRoom, type Entry, type Walkable } from './baker-walkable.js'

export interface Feature {
  id: string
  kind: 'door' | 'open_arch' | 'main_entrance' | 'window' | 'floor_window' | 'virtual_divider' | 'blocked_divider' | 'outside' | 'inner'
  name: string
  measureWord?: string
  noun?: string
  units: number[]
  center: Point
  weight: number
  target?: string
}
export interface Thing {
  id: string
  zone: Zone
  center: Point
  weight: number
  item?: Item
  feature?: Feature
  outer?: BoundaryEdge
  inner?: { wall: WallNode; normal: Direction }
  corner?: boolean
  near?: Item[]
  position?: string
}

export const isWindow = (feature: Feature): boolean => feature.kind === 'window' || feature.kind === 'floor_window'
export const parenthetical = (parts: string[]): string => parts.length ? `（${parts.join('，')}）` : ''

export function roomFeatures(scene: Scene, room: Room, walk: Walkable): Feature[] {
  const exits = new Map(walk.entries.get(room.id)!.map(entry => [entry.id, entry]))
  const features: Feature[] = []
  for (const opening of room.openings) {
    const units = scene.edgeUnitsForOpening.get(opening.id)!
    const door = exits.get(opening.id)
    const target = door?.neighbor ? scene.roomById.get(door.neighbor)?.name : undefined
    const window = opening.kind === 'window' || opening.kind === 'floor_window'
    const internal = edgeSides(units[0]!).every(cell => room.cellSet.has(cell))
    const kind = internal ? 'inner' : !window && !door ? 'outside' : opening.kind
    const name = internal ? opening.kind === 'door' ? '一扇隔断门' : opening.kind === 'open_arch' ? '一扇隔断玻璃推拉门' : '一扇内窗' :
      window || opening.kind === 'main_entrance' ? HOUSE_CATALOG.openings[opening.kind].label :
      target ? `通往${target}的${opening.kind === 'door' ? '门' : '玻璃推拉门'}` : '一扇外门'
    features.push({ id: opening.id, kind, name, measureWord: '扇', noun: name.replace(/^一扇/, ''),
      units, center: unitsCenter(units), weight: window ? 70 : ENTRY_WEIGHT,
      ...(target && { target }) })
  }
  for (const link of walk.adjacent.get(room.id)!) {
    if (link.kind !== 'virtual_divider') continue
    const other = scene.roomById.get(otherRoom(link, room.id))!, entry = exits.get(link.id)
    features.push({ id: link.id, kind: entry ? 'virtual_divider' : 'blocked_divider',
      name: entry ? `与${other.name}开放式相连` : blockedReason(other), target: other.name,
      units: entry?.viewUnits ?? link.units, center: entry?.point ?? unitsCenter(link.units), weight: ENTRY_WEIGHT })
  }
  return features.sort((a, b) => compareId(a.id, b.id))
}

interface Run { units: BoundaryEdge[]; normal: Direction; box: Box }
function boundaryRuns(topology: Topology): Run[] {
  const edges = topology.outerLoop.edges
  const corner = edges.findIndex((edge, i) => edge.tangent !== edges.at(i - 1)!.tangent)
  const ordered = [...edges.slice(corner), ...edges.slice(0, corner)]
  const groups: Run[] = []
  for (const edge of ordered) {
    const last = groups.at(-1)
    if (last?.normal === edge.normal) last.units.push(edge)
    else groups.push({ units: [edge], normal: edge.normal, box: boxOf([edge.from, edge.to]) })
  }
  for (const run of groups) run.box = boxOf([run.units[0]!.from, run.units.at(-1)!.to])
  return groups
}
const overlap = (a: Box, b: Box, normal: Direction): number => normal === 'E' || normal === 'W' ?
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) :
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
const dist = (item: Item, box: Box) => shapeDistance(item.box, box, item.exact)
const contact = (item: Item, box: Box, normal: Direction) => item.exact ?
  item.exact.reduce((sum, part) => sum + (shapeDistance(part, box) === 0 ? overlap(part, box, normal) : 0), 0) : overlap(item.box, box, normal)

function chooseOuter(item: Item, runs: Run[], topology: Topology) {
  let best: Run | undefined, distance = Infinity, span = -1, index = -1
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!, d = dist(item, run.box)
    if (d > distance) continue
    const o = contact(item, run.box, run.normal)
    if (d < distance || o > span) {
      best = run
      distance = d
      span = o
      index = i
    }
  }
  const run = best!, normal = run.normal
  const boundary = run.units.reduce((chosen, unit) => {
    const a = dist(item, edgeBox(unit.key)), b = dist(item, edgeBox(chosen.key))
    return a < b || a === b && Math.abs(dot(unit.from, VECTOR[RIGHT[normal]]) - dot(item.center, VECTOR[RIGHT[normal]])) <
      Math.abs(dot(chosen.from, VECTOR[RIGHT[normal]]) - dot(item.center, VECTOR[RIGHT[normal]])) ? unit : chosen
  })
  let corner = false
  if (distance === 0) {
    for (const side of [-1, 1]) {
      const other = runs[(index + side + runs.length) % runs.length]!
      const convex = side === 1 ? RIGHT[run.units[0]!.tangent] === other.units[0]!.tangent :
        RIGHT[other.units[0]!.tangent] === run.units[0]!.tangent
      if (!convex) continue
      const d2 = dist(item, other.box)
      if (d2 > 1) continue
      const outward = OPPOSITE[other.normal], opposite = rayDistance(item.center, other.normal, topology.outerKeys)
      const half = outward === 'E' ? item.box.right - item.center.x : outward === 'W' ? item.center.x - item.box.left :
        outward === 'S' ? item.box.bottom - item.center.y : item.center.y - item.box.top
      if (d2 < opposite - half) corner = true
    }
  }
  return { boundary, distance, span, corner }
}

function chooseInner(item: Item, topology: Topology, facing: Direction) {
  let best: { wall: WallNode; normal: Direction } | undefined, distance = Infinity, span = -1
  const priority = facingOrder(facing)
  for (const wall of topology.structures) {
    const spans = new Map<Direction, { distance: number; span: number }>()
    for (const key of wall.units) {
      const box = edgeBox(key), d = dist(item, box), point = edgeMidpoint(key)
      if (d > 1) continue
      const direction = (key & 1) ? (item.center.x >= point.x ? 'E' : 'W') : (item.center.y >= point.y ? 'S' : 'N')
      const o = contact(item, box, direction), prev = spans.get(direction)
      if (!prev || prev.distance > d) spans.set(direction, { distance: d, span: o })
      else if (prev.distance === d) prev.span += o
    }
    for (const normal of priority) {
      const hit = spans.get(normal)
      if (!hit) continue
      if (hit.distance < distance || hit.distance === distance && (hit.span > span || hit.span === span &&
          priority.indexOf(normal) < priority.indexOf(best!.normal))) {
        best = { wall, normal }
        distance = hit.distance
        span = hit.span
      }
    }
  }
  return { best, distance, span }
}

function byVote(cells: number[], assigned: Int16Array, zones: Zone[]): Zone {
  const counts = new Map<Zone, number>()
  for (const key of cells) {
    const zone = zones[assigned[key]!]
    if (zone) counts.set(zone, (counts.get(zone) ?? 0) + 1)
  }
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.depth - b.depth || a.id - b.id)[0] ?? zones[0]!
}

export function zonePosition(p: Point, zone: Zone, multiple: boolean, box = boxOf(zone.keys.map(keyCell), true)): string {
  const F = VECTOR[zone.facing], R = VECTOR[RIGHT[zone.facing]]
  const t = (v: Point) => {
    const p0 = dot({ x: box.left, y: box.top }, v), p1 = dot({ x: box.right, y: box.bottom }, v)
    return (dot(p, v) - Math.min(p0, p1)) / Math.abs(p1 - p0)
  }
  const u = t(R), v = t(F)
  const x = u < 1 / 3 ? '偏左' : u > 2 / 3 ? '偏右' : '正中'
  const y = v < 1 / 3 ? zone.depth ? '靠前' : '靠入口' : v > 2 / 3 ? '靠里' : '中段'
  if (x === '正中') {
    if (y === '中段') return multiple ? '正中' : '房间正中'
    if (y === '靠入口') return '进门正前方'
  }
  return y + x
}

export function assignThings(room: Room, topology: Topology, features: Feature[], collection: Items,
  index: Index, zones: Zone[], assigned: Int16Array, entry: Entry | null) {
  const byZone = zones.map(() => [] as Thing[])
  const byId = new Map<string, Thing>()
  const runs = boundaryRuns(topology)
  const outerByEdge = new Map(topology.outerLoop.edges.map(edge => [edge.key, edge]))
  const items = collection.visible.get(room.id)!.filter(item => item.placement !== 'surface')
  const entryOnOuter = entry?.viewUnits.map(key => outerByEdge.get(key)).find(Boolean)
  const boxes = zones.map(zone => boxOf(zone.keys.map(keyCell), true))
  const assignPlace = (item: Item, zone: Zone): Thing => {
    const thing: Thing = { id: item.id, zone, center: item.center, weight: item.salience, item }
    if (item.wallUnits) {
      thing.outer = item.wallUnits.map(key => outerByEdge.get(key)).find(Boolean)
      const wall = item.wallUnits.map(key => topology.wallByEdge.get(key)).find(Boolean)
      if (!thing.outer && wall) thing.inner = { wall, normal: item.wallFacing! }
    } else {
      const outer = chooseOuter(item, runs, topology), inner = chooseInner(item, topology, zone.facing)
      thing.corner = outer.corner
      if (outer.distance === 0 && (inner.distance > 0 || outer.span >= inner.span) ||
          outer.distance > 0 && outer.distance <= 1 && outer.distance <= inner.distance &&
          localWidth(item.center, outer.boundary.normal, topology.physical) > 4) thing.outer = outer.boundary
      else if (inner.best && (inner.distance === 0 || localWidth(item.center, inner.best.normal, topology.physical) > 4)) thing.inner = inner.best
      if (entry && item.attachment?.entry && item.attachment.id === entry.id) {
        thing.outer = entryOnOuter
        thing.inner = undefined
        if (!entryOnOuter) thing.position = '进门正前方'
      }
    }
    return thing
  }
  for (const item of items) {
    const atEntry = entry && item.attachment?.entry && item.attachment.id === entry.id
    const zone = atEntry ? zones[0]! : byVote(item.keys, assigned, zones)
    byId.set(item.id, assignPlace(item, zone))
  }
  for (const item of items) {
    const thing = byId.get(item.id)!
    if (item.attachment && !item.attachment.entry && byId.get(item.attachment.id)?.zone === thing.zone) continue
    if (item.attachment?.entry && item.attachment.id !== entry?.id) continue
    thing.position ??= zonePosition(thing.center, thing.zone, zones.length > 1, boxes[thing.zone.id]!)
    byZone[thing.zone.id]!.push(thing)
  }
  for (const feature of features) {
    if (feature.id === entry?.id) continue
    const cells = feature.units.flatMap(key => edgeSides(key).filter(cell => room.cellSet.has(cell)))
    const zone = byVote(cells, assigned, zones)
    const thing: Thing = { id: feature.id, zone, center: feature.center, weight: feature.weight, feature,
      near: index.entryItems.get(room.id)?.get(feature.id) ?? [] }
    const wall = feature.units.map(key => topology.wallByEdge.get(key)).find(Boolean)
    thing.outer = feature.units.map(key => outerByEdge.get(key)).find(Boolean)
    if (!thing.outer && wall) {
      const key = feature.units.find(key => topology.wallByEdge.get(key) === wall)!
      const side = edgeSides(key).find(cell => room.cellSet.has(cell) && assigned[cell] === zone.id) ?? cells[0]!
      thing.inner = { wall, normal: edgeFacing(key, side) }
    }
    byZone[zone.id]!.push(thing)
  }
  return { byZone, byId, outerByEdge, runs }
}
export type Things = ReturnType<typeof assignThings>

export function countByKey<T>(values: readonly T[], keyOf: (value: T) => string | undefined) {
  const ordered: { value: T; count: number }[] = [], groups = new Map<string, { value: T; count: number }>()
  for (const value of values) {
    const key = keyOf(value), group = key === undefined ? undefined : groups.get(key)
    if (group) group.count++
    else {
      const first = { value, count: 1 }
      ordered.push(first)
      if (key !== undefined) groups.set(key, first)
    }
  }
  return ordered
}

export function countItemNames(items: Item[], name: (item: Item) => string, prefix = (_item: Item) => ''): string {
  return countByKey(items, item => item.placement === 'floor' && !item.attachment ? undefined :
    JSON.stringify([prefix(item), item.name, item.measureWord ?? '个']))
    .map(({ value, count }) => count === 1 ? name(value) : `${prefix(value)}${count}${value.measureWord ?? '个'}${value.name}`)
    .join('、')
}

export function attachmentPhrases(item: Item, show: (child: Item) => boolean, name: (child: Item) => string,
  prefix?: (child: Item) => string): string[] {
  const distance = (child: Item) => child.attachment!.distance
  const parts = [
    ['旁紧挨着', item.small.filter(child => distance(child) <= .5 && show(child))],
    ['一旁有', item.small.filter(child => distance(child) > .5 && show(child))],
    ['上面放着', item.surface.filter(child => !child.absorbedByModularGroup)],
  ] as const
  return parts.flatMap(([verb, children]) => children.length ? [`${verb}${countItemNames(children, name, prefix)}`] : [])
}

export function interiorSample(wall: WallNode, source: Point): { box: Box; point: Point }[] {
  return wall.units.map(key => {
    const p = edgeMidpoint(key)
    const normal = key & 1 ? (source.x >= p.x ? 'E' : 'W') : (source.y >= p.y ? 'S' : 'N')
    return { box: edgeBox(key), point: move(p, VECTOR[normal], .05) }
  })
}
