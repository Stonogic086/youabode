import {
  avg, cellKey, centerOf, DELTAS, dot, edgeEndpoints, edgeMidpoint, edgeSides, GRID_SIZE, LEFT, lineVisible,
  minus, OPPOSITE, RIGHT, sightOrigins, stepEdge, VECTOR, type Direction, type Point,
} from './baker-grid.js'
import { directionToward, edgeComponents, type Topology, type WallNode } from './baker-l2-topology.js'
import type { Room, Scene } from './baker-scene.js'

export type Turn = 'straight' | 'turn_left' | 'turn_right' | 'turn_back'
export type BlockerKind = 'partition' | 'inner_core' | 'outer_corner' | 'glass'
export interface Portal { units: number[]; point: Point; cell: number; passable: boolean }
export interface Zone {
  id: number
  depth: number
  keys: number[]
  position: Point
  center: Point
  facing: Direction
  turn: Turn
  parent: Zone | null
  blockerKind: BlockerKind
  blocker?: WallNode
  portals: Portal[]
  activePortals: Portal[]
  allPortalsBlocked: boolean
}

export function roomOpaque(scene: Scene, topology: Topology): Uint8Array {
  const opaque = new Uint8Array(scene.opaque.length)
  for (const key of topology.physical) opaque[key] = scene.opaque[key]!
  return opaque
}

function visible(cells: readonly number[], origins: Point[], opaque: Uint8Array): number[] {
  return cells.filter(key => {
    const center = centerOf(key)
    return origins.some(point => lineVisible(point, center, opaque))
  })
}

const pointOf = (keys: number[]): Point => avg(keys.map(centerOf))

function components(room: Room, assigned: Int16Array, partition: Uint8Array): number[][] {
  const seen = new Uint8Array(GRID_SIZE)
  const groups: number[][] = []
  for (const key of room.keys) {
    if (seen[key] || assigned[key] !== -1) continue
    const cells = [key]
    seen[key] = 1
    for (const cell of cells) for (let d = 0; d < 4; d++) {
      const next = cell + DELTAS[d]!
      if (assigned[next] !== -1 || seen[next] || partition[stepEdge(cell, d)] || !room.cellSet.has(next)) continue
      seen[next] = 1
      cells.push(next)
    }
    groups.push(cells)
  }
  return groups
}

interface Contact { between: Map<number, number[]>; nextTo: Set<number> }
function boundary(cells: number[], assigned: Int16Array, scene: Scene, glass = false): Contact {
  const between = new Map<number, number[]>(), nextTo = new Set<number>()
  for (const cell of cells) for (let d = 0; d < 4; d++) {
    const zone = assigned[cell + DELTAS[d]!]!
    if (zone === -1) continue
    const edge = stepEdge(cell, d)
    if (glass ? scene.edges.get(edge)?.kind !== 'glass_partition' : scene.partition[edge]) continue
    if (!between.has(zone)) between.set(zone, [])
    between.get(zone)!.push(edge)
    nextTo.add(cell)
  }
  return { between, nextTo }
}

function portalUnits(edges: number[]): number[] {
  const byVertex = new Map<number, number[]>()
  for (const key of edges) for (const p of edgeEndpoints(key)) {
    const vertex = cellKey(p)
    if (!byVertex.has(vertex)) byVertex.set(vertex, [])
    byVertex.get(vertex)!.push(key)
  }
  const vertexOrder = [...byVertex.keys()].sort((a, b) => a - b)
  let vertex = vertexOrder.find(v => byVertex.get(v)!.length === 1) ?? vertexOrder[0]!
  const result: number[] = [], seen = new Set<number>()
  while (result.length < edges.length) {
    const key = byVertex.get(vertex)!.find(k => !seen.has(k))
    if (key === undefined) {
      const next = vertexOrder.find(v => byVertex.get(v)!.some(k => !seen.has(k)))
      if (next === undefined) break
      vertex = next
      continue
    }
    seen.add(key)
    result.push(key)
    vertex = edgeEndpoints(key).map(cellKey).find(v => v !== vertex)!
  }
  return result
}

function blockers(portalGroups: number[][], topology: Topology): WallNode | undefined {
  const counts = new Map<WallNode, number>()
  for (const units of portalGroups) {
    const degree = new Map<number, number>()
    for (const key of units) for (const p of edgeEndpoints(key)) {
      const v = cellKey(p)
      degree.set(v, (degree.get(v) ?? 0) + 1)
    }
    for (const [vertex, count] of degree) {
      if (count !== 1) continue
      for (const wall of topology.wallByVertex.get(vertex) ?? []) counts.set(wall, (counts.get(wall) ?? 0) + 1)
    }
  }
  return [...counts.keys()].sort((a, b) => Number(a.kind !== 'partition') - Number(b.kind !== 'partition') ||
    counts.get(b)! - counts.get(a)! || (a.id < b.id ? -1 : 1))[0]
}

function shallow(cells: ReadonlySet<number>, contacts: Set<number>, partition: Uint8Array): boolean {
  const depth2 = new Set(contacts)
  for (const cell of contacts) for (let d = 0; d < 4; d++) {
    const next = cell + DELTAS[d]!
    if (cells.has(next) && !partition[stepEdge(cell, d)]) depth2.add(next)
  }
  return depth2.size === cells.size
}

function farthest(cells: number[], facing: Direction, topology: Topology): number {
  const direction = VECTOR[facing]
  return cells.reduce((best, cell) => {
    const delta = dot(minus(centerOf(cell), centerOf(best)), direction) ||
      (topology.outerDistance.get(best) ?? 0) - (topology.outerDistance.get(cell) ?? 0) || best - cell
    return delta > 0 ? cell : best
  })
}

function turn(facing: Direction, parent: Direction): Turn {
  return facing === parent ? 'straight' : facing === LEFT[parent] ? 'turn_left' :
    facing === RIGHT[parent] ? 'turn_right' : 'turn_back'
}

export function splitVisibility(
  scene: Scene, room: Room, topology: Topology, opaque: Uint8Array, walkable: Uint8Array,
  point: Point, facing: Direction,
) {
  const keys = visible(room.keys, sightOrigins(point, room.cellSet), opaque)
  const root: Zone = { id: 0, keys, position: point, center: pointOf(keys), depth: 0, parent: null,
    facing, turn: 'straight', blockerKind: 'outer_corner', portals: [], activePortals: [], allPortalsBlocked: false }
  const zones = [root]
  const assigned = new Int16Array(GRID_SIZE).fill(-1)
  for (const key of keys) assigned[key] = 0
  let visited = keys.length
  while (visited < room.keys.length) {
    const next: Array<{ zone: Zone; keys: number[] }> = []
    for (const cells of components(room, assigned, scene.partition)) {
      let contact = boundary(cells, assigned, scene)
      const glass = !contact.between.size
      if (glass) contact = boundary(cells, assigned, scene, true)
      if (!contact.between.size) continue
      const parent = [...contact.between.keys()].map(id => zones[id]!).sort((a, b) =>
        contact.between.get(b.id)!.length - contact.between.get(a.id)!.length || a.depth - b.depth || a.id - b.id)[0]!
      const components = edgeComponents(contact.between.get(parent.id)!)
      const cellSet = new Set(cells)
      const blocker = blockers(components, topology) ?? (glass ? topology.wallByEdge.get(components[0]![0]!) : undefined)
      const blockerKind = blocker?.kind ?? 'outer_corner'
      if (blockerKind !== 'glass' && (blockerKind === 'outer_corner' ?
        cells.length < 8 || shallow(cellSet, contact.nextTo, scene.partition) : cells.length < 3)) {
        next.push({ zone: parent, keys: cells })
        continue
      }
      const portals = components.map(group => {
        const units = portalUnits(group), middle = units[Math.floor((units.length - 1) / 2)]!
        return { units, point: edgeMidpoint(middle), cell: edgeSides(middle).find(c => cellSet.has(c))!,
          passable: !glass && units.some(key => edgeSides(key).every(c => walkable[c])) }
      })
      const passable = portals.filter(portal => portal.passable)
      const activePortals = passable.length ? passable : portals
      const union = new Set<number>()
      for (const portal of activePortals) {
        const shot = visible(cells, [centerOf(portal.cell)], opaque)
        const supplement = blockerKind === 'inner_core' && activePortals.length >= 2 ?
          visible(cells, [centerOf(farthest(shot, parent.facing, topology))], opaque) : []
        for (const key of shot) union.add(key)
        for (const key of supplement) union.add(key)
      }
      const selected = [...union].sort((a, b) => a - b)
      const position = avg(activePortals.map(portal => portal.point)), center = pointOf(selected)
      const facing = directionToward(minus(center, position), parent.facing)
      const zone: Zone = { id: zones.length, depth: parent.depth + 1, keys: [], position, center, facing,
        turn: turn(facing, parent.facing), parent, blockerKind, portals, activePortals, allPortalsBlocked: !passable.length,
        ...(blocker && { blocker }) }
      zones.push(zone)
      next.push({ zone, keys: selected })
    }
    // On a fully partitioned component without any opening, keep a deterministic terminal zone.
    if (!next.length) {
      const unseen = room.keys.filter(key => assigned[key] === -1)
      next.push({ zone: root, keys: unseen })
    }
    for (const { zone, keys } of next) {
      zone.keys.push(...keys)
      for (const key of keys) assigned[key] = zone.id
      visited += keys.length
    }
  }
  for (const zone of zones) zone.center = pointOf(zone.keys)
  return { zones, assigned }
}

export function angle(point: Point, origin: Point, facing: Direction): number {
  const delta = minus(point, origin)
  return Math.atan2(dot(delta, VECTOR[RIGHT[facing]]), dot(delta, VECTOR[facing])) * 180 / Math.PI
}

export const facingOrder = (direction: Direction): Direction[] => [
  OPPOSITE[direction], LEFT[direction], RIGHT[direction], direction,
]
