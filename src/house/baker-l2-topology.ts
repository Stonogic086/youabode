import {
  avg, boxOf, cellKey, compareId, DELTAS, DIRECTIONS, dot, edgeEndpoints, edgeFacing, edgeKey, edgeMidpoint, edgeSides,
  keyCell, keyEdge, LEFT, move, OPPOSITE, RIGHT, stepEdge, VECTOR, type Direction, type Point,
} from './baker-grid.js'
import type { Room, Scene } from './baker-scene.js'
import type { Entry } from './baker-walkable.js'
import { HOUSE_CATALOG } from './catalog.js'
import { STRUCTURAL_HOLE_MAX_GRIDS } from './flood-fill.js'

export interface BoundaryEdge { key: number; from: Point; to: Point; tangent: Direction; normal: Direction }
export interface BoundaryLoop { edges: BoundaryEdge[]; area: number }
export interface WallNode {
  id: string
  name: string
  kind: 'inner_core' | 'partition' | 'glass'
  units: number[]
  center: Point
}

const byPosition = (a: Point, b: Point): number => a.y - b.y || a.x - b.x

export function traceLoops(cells: readonly number[], cellSet = new Set(cells)): BoundaryLoop[] {
  const starts = new Map<number, BoundaryEdge[]>()
  const all: BoundaryEdge[] = []
  for (const cell of cells) {
    for (let d = 0; d < 4; d++) {
      if (cellSet.has(cell + DELTAS[d]!)) continue
      const key = stepEdge(cell, d), normal = edgeFacing(key, cell), tangent = LEFT[normal]
      const [a, b] = edgeEndpoints(key)
      const [from, to] = tangent === 'E' || tangent === 'S' ? [a, b] : [b, a]
      const edge = { key, from, to, tangent, normal }
      const start = cellKey(from)
      if (!starts.has(start)) starts.set(start, [])
      starts.get(start)!.push(edge)
      all.push(edge)
    }
  }
  const visited = new Set<BoundaryEdge>()
  const loops: BoundaryLoop[] = []
  const emit = (edges: BoundaryEdge[]) => {
    if (!edges.length) return
    const area = edges.reduce((a, edge) => a + edge.from.x * edge.to.y - edge.to.x * edge.from.y, 0) / 2
    loops.push({ edges, area })
  }
  for (const start of all) {
    if (visited.has(start)) continue
    const path: BoundaryEdge[] = []
    const seenVertex = new Map<number, number>()
    let cursor: BoundaryEdge | undefined = start
    while (cursor && !visited.has(cursor)) {
      const fromKey = cellKey(cursor.from), toKey = cellKey(cursor.to)
      seenVertex.set(fromKey, path.length)
      path.push(cursor)
      visited.add(cursor)
      const split = seenVertex.get(toKey)
      if (split !== undefined) {
        const closed = path.splice(split)
        for (const edge of closed) seenVertex.delete(cellKey(edge.from))
        emit(closed)
      }
      const direction: Direction = cursor.tangent
      const order: Direction[] = [RIGHT[direction], direction, LEFT[direction], OPPOSITE[direction]]
      const candidates = starts.get(toKey) ?? []
      cursor = order.map(d => candidates.find(edge => edge.tangent === d))
        .find(edge => edge && !visited.has(edge))
    }
    emit(path)
  }
  return loops.sort((a, b) => b.area - a.area || byPosition(a.edges[0]!.from, b.edges[0]!.from))
}

export function loopCorners(loop: BoundaryLoop): Point[] {
  return loop.edges.filter((edge, i, edges) => edge.tangent !== edges[(i + edges.length - 1) % edges.length]!.tangent)
    .map(edge => edge.from)
}

export function edgeComponents(edges: Iterable<number>): number[][] {
  const graph = new Map<number, number[]>()
  const keys = [...edges].sort((a, b) => a - b)
  for (const key of keys) for (const endpoint of edgeEndpoints(key)) {
    const vertex = cellKey(endpoint)
    if (!graph.has(vertex)) graph.set(vertex, [])
    graph.get(vertex)!.push(key)
  }
  const seen = new Set<number>()
  const components: number[][] = []
  for (const key of keys) {
    if (seen.has(key)) continue
    const group = [key]
    seen.add(key)
    for (const member of group) for (const p of edgeEndpoints(member)) for (const neighbor of graph.get(cellKey(p))!) {
      if (seen.has(neighbor)) continue
      seen.add(neighbor)
      group.push(neighbor)
    }
    components.push(group)
  }
  return components
}

function clusterName(keys: number[]): string {
  const junctions = new Map<number, number[]>()
  for (const key of keys) for (const p of edgeEndpoints(key)) {
    const vertex = cellKey(p)
    if (!junctions.has(vertex)) junctions.set(vertex, [])
    junctions.get(vertex)!.push(key)
  }
  const points = [...junctions.values()]
  if (points.some(group => group.length >= 3)) return '多岔隔断墙'
  const bends = points.filter(group => group.length === 2 && ((group[0]! ^ group[1]!) & 1)).length
  return bends === 0 ? '隔断墙' : bends === 1 ? 'L型隔断墙' : '折角隔断墙'
}

export function buildTopology(scene: Scene, room: Room) {
  const [outer, ...holes] = traceLoops(room.keys, room.cellSet)
  const outerLoop = outer!
  const outerKeys = new Set(outerLoop.edges.map(edge => edge.key))
  const structures: WallNode[] = holes.map((hole, i) => {
    const box = boxOf(hole.edges.map(edge => edge.from))
    const units = hole.edges.map(edge => edge.key)
    const fitsCoreSize = box.right - box.left <= STRUCTURAL_HOLE_MAX_GRIDS && box.bottom - box.top <= STRUCTURAL_HOLE_MAX_GRIDS
    const holeCellsAreRooms = units.some(key => scene.cells.has(edgeSides(key).find(cell => !room.cellSet.has(cell))!))
    const hasPassableBoundary = units.some(key => {
      const edge = scene.edges.get(key)
      const opening = scene.openings.get(key)
      return (edge && !HOUSE_CATALOG.edges[edge.kind].blocksWalking)
        || (opening !== undefined && HOUSE_CATALOG.openings[opening.kind].passable)
    })
    const allSolidWall = units.every(key => scene.edges.get(key)?.kind === 'solid_wall' && !scene.openings.has(key))
    const name = fitsCoreSize && !holeCellsAreRooms && !hasPassableBoundary
      ? (allSolidWall ? '立柱' : '天井') : '中央封闭墙体'
    return { id: `ic_${room.id}_${i + 1}`, name, kind: 'inner_core', units, center: avg(units.map(edgeMidpoint)) }
  })
  const internal = room.edgeKeys.filter(key => edgeSides(key).every(cell => room.cellSet.has(cell)))
  const walls = (['solid_wall', 'glass_partition'] as const).flatMap(kind =>
    edgeComponents(internal.filter(key => scene.edges.get(key)?.kind === kind)).map(units => ({
      units, kind: kind === 'solid_wall' ? 'partition' as const : 'glass' as const,
      name: kind === 'solid_wall' ? clusterName(units) : '玻璃隔断',
      center: avg(units.map(edgeMidpoint)),
    })),
  ).sort((a, b) => Math.min(...a.units) - Math.min(...b.units) || compareId(a.name, b.name))
  const count = new Map<string, number>()
  for (const wall of walls) count.set(wall.name, (count.get(wall.name) ?? 0) + 1)
  const seq = new Map<string, number>()
  walls.forEach((wall, i) => {
    const index = (seq.get(wall.name) ?? 0) + 1
    seq.set(wall.name, index)
    structures.push({ ...wall, id: `iw_${room.id}_${i + 1}`, name: count.get(wall.name)! > 1 ? `${wall.name}${index}` : wall.name })
  })
  const wallByEdge = new Map<number, WallNode>()
  const wallByVertex = new Map<number, Set<WallNode>>()
  const physical = new Set(outerKeys)
  for (const wall of structures) for (const key of wall.units) {
    wallByEdge.set(key, wall)
    physical.add(key)
    if (!scene.opaque[key]) continue
    for (const p of edgeEndpoints(key)) {
      const vertex = cellKey(p)
      if (!wallByVertex.has(vertex)) wallByVertex.set(vertex, new Set())
      wallByVertex.get(vertex)!.add(wall)
    }
  }
  const outerDistance = new Map<number, number>()
  const frontier = [...new Set(outerLoop.edges.map(edge => edgeSides(edge.key).find(cell => room.cellSet.has(cell))!))]
  for (const cell of frontier) outerDistance.set(cell, 0)
  for (const cell of frontier) for (const delta of DELTAS) {
    const next = cell + delta
    if (outerDistance.has(next) || !room.cellSet.has(next)) continue
    outerDistance.set(next, outerDistance.get(cell)! + 1)
    frontier.push(next)
  }
  return { outerLoop, outerKeys, structures, wallByEdge, wallByVertex, physical, outerDistance }
}

export type Topology = ReturnType<typeof buildTopology>

// First axis-aligned hit. Both unit edges at an integer corner count as contacts.
export function rayDistance(p: Point, facing: Direction, physical: ReadonlySet<number>, includeOrigin = false): number {
  const horizontal = facing === 'E' || facing === 'W'
  const forward = facing === 'E' || facing === 'S'
  const axis: 'h' | 'v' = horizontal ? 'v' : 'h'
  const pos = horizontal ? p.x : p.y, side = horizontal ? p.y : p.x
  const s = Math.floor(side)
  let next = forward ? Math.ceil(pos) : Math.floor(pos)
  if (!includeOrigin && next === pos) next += forward ? 1 : -1
  for (; next >= 0 && next <= 60; next += forward ? 1 : -1) {
    const edge = (v: number): { x: number; y: number; axis: typeof axis } => horizontal ? { x: next, y: v, axis } : { x: v, y: next, axis }
    const key = (v: number) => edgeKey(edge(v))
    if (physical.has(key(s)) || (side === s && physical.has(key(s - 1)))) return Math.abs(next - pos)
  }
  return Infinity
}

export function localWidth(p: Point, across: Direction, physical: ReadonlySet<number>): number {
  return rayDistance(p, across, physical) + rayDistance(p, OPPOSITE[across], physical)
}

export function probeEntrance(entry: Entry, topology: Topology) {
  const F = VECTOR[entry.facing], R = RIGHT[entry.facing]
  const hit = rayDistance(entry.point, entry.facing, topology.physical)
  const p0 = move(entry.point, F, Math.min(hit / 4, .5))
  const width0 = localWidth(p0, R, topology.physical)
  let prev = p0, width = width0
  for (let k = 1; k <= 4; k++) {
    if (rayDistance(prev, entry.facing, topology.physical) <= 1 + 1e-6) break
    const p = move(p0, F, k), nextWidth = localWidth(p, R, topology.physical)
    if (nextWidth < width) break
    if (nextWidth >= width0 + 2) return { point: p, enteredViaNeck: k >= 2 }
    prev = p
    width = nextWidth
  }
  return { point: p0, enteredViaNeck: false }
}

export function directionToward(delta: Point, parent: Direction): Direction {
  const order = [parent, LEFT[parent], RIGHT[parent], OPPOSITE[parent]]
  return order.reduce((best, d) => dot(delta, VECTOR[d]) > dot(delta, VECTOR[best]) ? d : best)
}

export const segmentAxis = (direction: Direction) => DIRECTIONS.indexOf(direction) % 2

export function perimeterCellDistance(cell: number, topology: Topology): number {
  return topology.outerDistance.get(cellKey(keyCell(cell))) ?? Infinity
}
