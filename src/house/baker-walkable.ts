import type { BakedHouse } from './types.js'
import {
  avg, boxCenter, boxOf, centerOf, compareId, DELTAS, DIRECTIONS, dot, edgeFacing, edgeMidpoint, edgeSides,
  facingSide, GRID_SIZE, RIGHT, stepEdge, VECTOR, type Direction, type Point,
} from './baker-grid.js'
import type { Room, Scene } from './baker-scene.js'

export const ENTRY_WEIGHT = 85
export const DEFAULT_ENTRY = 'default'
export const viewKey = (entryId: string | null): string => `from_${entryId ?? DEFAULT_ENTRY}`

type Kind = 'door' | 'open_arch' | 'main_entrance' | 'virtual_divider'
export interface Entry {
  id: string
  kind: Kind
  roomId: string
  neighbor: string | null
  facing: Direction
  point: Point
  units: number[]
  viewUnits: number[]
  startCells: number[]
}
export interface Transition {
  roomA: string
  roomB: string
  id: string
  kind: Exclude<Kind, 'main_entrance'>
  units: number[]
  clearUnits: number[]
}

function viewRun(units: number[], facing: Direction): number[] {
  const runs: number[][] = []
  const stride = facing === 'E' || facing === 'W' ? DELTAS[1] * 2 : 2
  const keys = new Set(units)
  for (const unit of units) {
    if (keys.has(unit - stride)) continue
    const run = [unit]
    for (let next = unit + stride; keys.has(next); next += stride) run.push(next)
    runs.push(run)
  }
  const R = VECTOR[RIGHT[facing]], F = VECTOR[facing]
  const point = (run: number[]) => avg([edgeMidpoint(run[0]!), edgeMidpoint(run.at(-1)!)])
  return runs.sort((a, b) => b.length - a.length || dot(point(a), R) - dot(point(b), R) ||
    dot(point(a), F) - dot(point(b), F))[0]!
}

function makeEntry(
  id: string, kind: Kind, room: Room, neighbor: string | null, units: number[], stepUnits: number[], walkable: Uint8Array,
): Entry {
  const sides = edgeSides(units[0]!)
  const initial = edgeFacing(units[0]!, room.cellSet.has(sides[0]) ? sides[0] : sides[1])
  let facing = initial
  let viewUnits = units
  if (kind === 'virtual_divider') {
    const groups = DIRECTIONS.map(d => units.filter(key => {
      const cell = facingSide(key, d)
      return edgeFacing(key, cell) === d && room.cellSet.has(cell)
    }))
    const winner = groups.reduce((best, set, i) => set.length > groups[best]!.length ? i : best, 0)
    facing = DIRECTIONS[winner]!
    viewUnits = viewRun(groups[winner]!, facing)
  }
  return {
    id, kind, roomId: room.id, neighbor, facing, units, viewUnits, point: avg(viewUnits.map(edgeMidpoint)),
    startCells: [...new Set(stepUnits.map(key => edgeSides(key).find(cell => room.cellSet.has(cell))!)
      .filter(cell => walkable[cell]))],
  }
}

export interface Walkable<Main extends Entry | null = Entry | null> {
  walkable: Uint8Array
  entries: Map<string, Entry[]>
  transitions: Transition[]
  adjacent: Map<string, Transition[]>
  transitionByEdge: Map<number, Transition>
  main: Main
}
export type PublishedWalkable = Walkable<Entry>

export function buildWalkable(scene: Scene, occupied: ReadonlySet<number>, options?: { allowMissingMain?: false }): PublishedWalkable
export function buildWalkable(scene: Scene, occupied: ReadonlySet<number>, options: { allowMissingMain?: boolean }): Walkable
export function buildWalkable(scene: Scene, occupied: ReadonlySet<number>, options: { allowMissingMain?: boolean } = {}): Walkable {
  const walkable = new Uint8Array(GRID_SIZE)
  for (const key of scene.cells.keys()) if (!occupied.has(key)) walkable[key] = 1
  const entries = new Map(scene.rooms.map(room => [room.id, [] as Entry[]]))
  const transitions: Transition[] = []
  const transitionByEdge = new Map<number, Transition>()
  const adjacent = new Map(scene.rooms.map(room => [room.id, [] as Transition[]]))
  let main: Entry | undefined
  const append = (link: Transition) => {
    transitions.push(link)
    adjacent.get(link.roomA)!.push(link)
    adjacent.get(link.roomB)!.push(link)
    for (const key of link.units) transitionByEdge.set(key, link)
    if (!link.clearUnits.length && link.kind === 'virtual_divider') return
    for (const [current, other] of [[link.roomA, link.roomB], [link.roomB, link.roomA]] as const) {
      const units = link.kind === 'virtual_divider' ? link.clearUnits : link.units
      entries.get(current)!.push(makeEntry(link.id, link.kind, scene.roomById.get(current)!, other, units, link.clearUnits, walkable))
    }
  }
  const visited = new Set<string>()
  for (const room of scene.rooms) {
    for (const opening of room.openings) {
      if (visited.has(opening.id)) continue
      visited.add(opening.id)
      const units = scene.edgeUnitsForOpening.get(opening.id)!
      const [a, b] = edgeSides(units[0]!).map(cell => scene.cells.get(cell))
      if (opening.kind === 'main_entrance') {
        main = makeEntry(opening.id, opening.kind, room, null, units, units, walkable)
        entries.get(room.id)!.push(main)
      } else if ((opening.kind === 'door' || opening.kind === 'open_arch') && a && b && a !== b) {
        append({ id: opening.id, kind: opening.kind, roomA: a.id, roomB: b.id, units,
          clearUnits: units.filter(key => edgeSides(key).every(cell => walkable[cell])) })
      }
    }
  }
  const virtual = new Map<string, Transition>()
  for (const [key, edge] of scene.edges) {
    if (edge.kind !== 'virtual_divider') continue
    const [a, b] = edgeSides(key).map(cell => scene.cells.get(cell))
    if (!a || !b || a === b) continue
    const [roomA, roomB] = [a.id, b.id].sort(compareId) as [string, string]
    const pair = JSON.stringify([roomA, roomB])
    let link = virtual.get(pair)
    if (!link) {
      link = { id: `vdiv_${roomA}_${roomB}`, roomA, roomB, kind: 'virtual_divider', units: [], clearUnits: [] }
      virtual.set(pair, link)
    }
    link.units.push(key)
    if (edgeSides(key).every(cell => walkable[cell])) link.clearUnits.push(key)
  }
  for (const link of virtual.values()) append(link)
  for (const list of entries.values()) list.sort((a, b) => compareId(a.id, b.id))
  transitions.sort((a, b) => compareId(a.id, b.id))
  if (!main && !options.allowMissingMain) throw new Error('房屋烘焙缺少入户大门')
  return { walkable, entries, transitions, adjacent, transitionByEdge, main: main ?? null }
}

export const otherRoom = (link: Transition, roomId: string) => roomId === link.roomA ? link.roomB : link.roomA

export function defaultCell(room: Room, walkable: Uint8Array): number {
  const centerX = boxCenter(boxOf(room.cells, true)).x
  let chosen = -1
  for (const cell of room.keys) {
    if (!walkable[cell]) continue
    const p = centerOf(cell), q = centerOf(chosen)
    if (chosen < 0 || p.y > q.y || (p.y === q.y && Math.abs(p.x - centerX) < Math.abs(q.x - centerX))) chosen = cell
  }
  if (chosen >= 0) return chosen
  const middle = avg(room.cells)
  let best = Infinity
  for (const cell of room.keys) {
    const p = centerOf(cell), ds = (p.x - .5 - middle.x) ** 2 + (p.y - .5 - middle.y) ** 2
    if (ds < best) {
      best = ds
      chosen = cell
    }
  }
  return chosen
}

type Arrival = { steps: number; id: string }
function recordArrival(found: Map<string, Arrival>, room: string, steps: number, id: string): void {
  const prior = found.get(room)
  if (!prior || steps < prior.steps || (steps === prior.steps && compareId(id, prior.id) < 0)) found.set(room, { steps, id })
}

export function searchGrid(scene: Scene, walk: Walkable, starts: readonly number[], inRoom?: Room) {
  const distance = new Int16Array(GRID_SIZE).fill(-1)
  const queue = new Int16Array(GRID_SIZE)
  let size = 0
  const found = new Map<string, Arrival>()
  for (const cell of starts) {
    if (!walk.walkable[cell] || distance[cell] !== -1) continue
    queue[size++] = cell
    distance[cell] = 0
  }
  for (let h = 0; h < size; h++) {
    const cell = queue[h]!, nextDist = distance[cell]! + 1
    for (let d = 0; d < DELTAS.length; d++) {
      const next = cell + DELTAS[d]!, key = stepEdge(cell, d)
      if (!walk.walkable[next] || scene.partition[key] || (inRoom && !inRoom.cellSet.has(next))) continue
      const link = !inRoom && walk.transitionByEdge.get(key)
      if (link) recordArrival(found, scene.cells.get(next)!.id, nextDist, link.id)
      if (distance[next] !== -1) continue
      distance[next] = nextDist
      queue[size++] = next
    }
  }
  return { distance, found }
}

export function searchTopology(walk: Walkable, origin: string, blocked = true) {
  const found = new Map<string, Arrival>()
  const queue = [origin]
  const seen = new Set(queue)
  for (const room of queue) {
    const depth = found.get(room)?.steps ?? 0
    for (const link of walk.adjacent.get(room)!) {
      if (!blocked && !link.clearUnits.length) continue
      const next = otherRoom(link, room)
      if (next === origin) continue
      recordArrival(found, next, depth + 1, link.id)
      if (seen.has(next)) continue
      queue.push(next)
      seen.add(next)
    }
  }
  return found
}

export function blockedReason(room: Room): string {
  return `通往${room.name}的通道被家具挡住了`
}

export function defaultEntries(scene: Scene, walk: Walkable) {
  const topology = walk.main ? searchTopology(walk, walk.main.roomId) : new Map<string, Arrival>()
  const initial = walk.main ? searchGrid(scene, walk, walk.main.startCells).found : new Map<string, Arrival>()
  const defaultEntryDoor: BakedHouse['defaultEntryDoor'] = Object.create(null)
  for (const room of scene.rooms) {
    const list = walk.entries.get(room.id)!
    const has = (id: string | undefined) => id && list.some(entry => entry.id === id) ? id : undefined
    defaultEntryDoor[room.id] = room.id === walk.main?.roomId ? walk.main.id :
      has(initial.get(room.id)?.id) ?? has(topology.get(room.id)?.id) ?? list[0]?.id ?? null
  }
  return { topology, initial, defaultEntryDoor }
}

export function bakePaths(scene: Scene, walk: PublishedWalkable) {
  const { topology, initial, defaultEntryDoor } = defaultEntries(scene, walk)
  const shortestPathEntryMatrix: BakedHouse['shortestPathEntryMatrix'] = Object.create(null)
  for (const room of scene.rooms) {
    const entryId = defaultEntryDoor[room.id]
    const starts = entryId ? walk.entries.get(room.id)!.find(entry => entry.id === entryId)!.startCells : [defaultCell(room, walk.walkable)]
    const found = room.id === walk.main.roomId ? initial : searchGrid(scene, walk, starts).found
    const topological = room.id === walk.main.roomId ? topology : searchTopology(walk, room.id)
    shortestPathEntryMatrix[room.id] = Object.fromEntries(scene.rooms.map(target => {
      const hit = found.get(target.id)
      if (room === target) return [target.id, { reachable: true, steps: 0, finalEntryDoorId: entryId, blockedReason: null }]
      return [target.id, hit ? { reachable: true, steps: hit.steps, finalEntryDoorId: hit.id, blockedReason: null } : {
        reachable: false, steps: null, finalEntryDoorId: null,
        blockedReason: topological.has(target.id) ? blockedReason(target) : `没有通往${target.name}的通道`,
      }]
    }))
  }
  return { defaultEntryDoor, shortestPathEntryMatrix }
}
