import { unitEdges } from './geometry.js'
import { sanitizePromptText } from './validator.js'
import type { Blueprint, Edge, Floor, Opening, RoomSeed } from './types.js'
import { cellKey, compareId, edgeKey, edgeSides, GRID_SIZE, type Point } from './baker-grid.js'

export interface Room {
  id: string
  name: string
  type: RoomSeed['type']
  wallStyle: NonNullable<RoomSeed['wallStyle']>
  flooring: Floor['flooring'][number]['material'] | null
  cells: Point[]
  keys: number[]
  cellSet: Set<number>
  edgeKeys: number[]
  openings: Opening[]
}

export function createScene(blueprint: Blueprint, roomCells: Record<string, Point[]>) {
  const floor = blueprint.floors[0]!
  const seeds = new Map(floor.roomSeeds.map(seed => [seed.id, seed]))
  const floors = new Map(floor.flooring.map(entry => [entry.roomId, entry.material]))
  const cells = new Map<number, Room>()
  const rooms = Object.entries(roomCells).sort(([a], [b]) => compareId(a, b)).map(([id, points]): Room => {
    const seed = seeds.get(id)
    const keys = points.map(cellKey).sort((a, b) => a - b)
    const room: Room = {
      id, name: sanitizePromptText(seed?.name ?? '新房间'), type: seed?.type ?? 'other',
      wallStyle: seed?.wallStyle ?? 'white', flooring: floors.get(id) ?? null,
      cells: points, keys, cellSet: new Set(keys), edgeKeys: [], openings: [],
    }
    for (const cell of keys) cells.set(cell, room)
    return room
  })
  const roomById = new Map(rooms.map(room => [room.id, room]))
  const edges = new Map<number, Edge>()
  const openings = new Map<number, Opening>()
  const edgeUnitsForOpening = new Map<string, number[]>()
  const opaque = new Uint8Array(GRID_SIZE * 2)
  const partition = new Uint8Array(GRID_SIZE * 2)
  for (const edge of floor.edges) {
    for (const unit of unitEdges(edge)) {
      const key = edgeKey(unit)
      edges.set(key, edge)
      if (edge.kind !== 'virtual_divider') partition[key] = 1
      if (edge.kind === 'solid_wall') opaque[key] = 1
      const [a, b] = edgeSides(key).map(cell => cells.get(cell))
      a?.edgeKeys.push(key)
      if (a !== b) b?.edgeKeys.push(key)
    }
  }
  for (const opening of floor.openings) {
    const roomsForOpening = new Set<Room>()
    const units = unitEdges(opening).map(edgeKey)
    for (const key of units) {
      opaque[key] = 0
      openings.set(key, opening)
      if (opening.kind === 'door' || opening.kind === 'main_entrance' || opening.kind === 'open_arch') partition[key] = 0
      for (const cell of edgeSides(key)) {
        const room = cells.get(cell)
        if (room) roomsForOpening.add(room)
      }
    }
    edgeUnitsForOpening.set(opening.id, units)
    for (const room of roomsForOpening) room.openings.push(opening)
  }
  return { rooms, roomById, cells, edges, openings, opaque, partition, edgeUnitsForOpening }
}

export type Scene = ReturnType<typeof createScene>
