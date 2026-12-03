import { DEFAULT_WALL_STYLE } from './catalog.js'
import { adjacentCells, cellKey, edgeBetween, HOUSE_MAX_GRIDS, mountedFacingCell, neighbors4, segmentBounds,
  unitEdgeKey, unitEdges } from './geometry.js'
import { sanitizePromptText } from './house-text.js'
import type { Edge, Floor, Point, RoomSeed } from './types.js'

export interface RoomRegion { cells: Point[]; seed: RoomSeed | null; seeds: RoomSeed[] }

export interface FloodFillResult {
  roomCells: Record<string, Point[]>
  roomIdByCell: Map<string, string>
  /** All bounded components, including unseeded interior holes. */
  regionByCell: Map<string, number>
  edgeByUnit: Map<string, Edge>
  danglingEdges: Edge[]
  regions: RoomRegion[]
}

function emptyFloodFill(): FloodFillResult {
  return {
    roomCells: Object.create(null) as Record<string, Point[]>, roomIdByCell: new Map(), regionByCell: new Map(),
    edgeByUnit: new Map(), danglingEdges: [], regions: [],
  }
}

/** The padded perimeter flood is outdoors. Every edge kind seals topology; openings do not. */
export function floodFillRooms(floor: Floor): FloodFillResult {
  const result = emptyFloodFill()
  const bounds = segmentBounds(floor.edges)
  if (!bounds || bounds.maxX - bounds.minX > HOUSE_MAX_GRIDS || bounds.maxY - bounds.minY > HOUSE_MAX_GRIDS) return result
  const { minX, minY, maxX, maxY } = bounds
  const width = maxX - minX + 2
  const height = maxY - minY + 2
  const size = width * height
  const left = minX - 1
  const top = minY - 1
  const barriers = new Uint8Array(size)
  for (const edge of floor.edges) {
    if (!Number.isSafeInteger(edge.span) || edge.span < 1 || edge.span > HOUSE_MAX_GRIDS) continue
    for (const unit of unitEdges(edge)) {
      result.edgeByUnit.set(unitEdgeKey(unit), edge)
      const cell = (unit.y - top) * width + unit.x - left
      barriers[cell]! |= unit.axis === 'h' ? 1 : 2
    }
  }

  const visited = new Uint8Array(size)
  const queue = new Int32Array(size)
  function fill(start: number): void {
    let end = 1
    queue[0] = start
    visited[start] = 1
    function push(i: number): void {
      if (visited[i]) return
      visited[i] = 1
      queue[end++] = i
    }
    for (let head = 0; head < end; head++) {
      const i = queue[head]!
      const x = i % width
      if (x > 0 && !(barriers[i]! & 2)) push(i - 1)
      if (x < width - 1 && !(barriers[i + 1]! & 2)) push(i + 1)
      if (i >= width && !(barriers[i]! & 1)) push(i - width)
      if (i + width < size && !(barriers[i + width]! & 1)) push(i + width)
    }
    if (start === 0) return
    const cells: Point[] = []
    const index = result.regions.length
    for (let i = 0; i < end; i++) {
      const offset = queue[i]!
      const p = { x: left + offset % width, y: top + Math.floor(offset / width) }
      cells.push(p)
      result.regionByCell.set(cellKey(p), index)
    }
    result.regions.push({ cells, seed: null, seeds: [] })
  }
  fill(0)
  for (let i = 1; i < size; i++) if (!visited[i]) fill(i)

  for (const seed of floor.roomSeeds) {
    const index = result.regionByCell.get(cellKey(seed.seedCell))
    if (index !== undefined) result.regions[index]!.seeds.push(seed)
  }
  for (const region of result.regions) {
    const seed = region.seeds[0]
    if (!seed) continue
    region.seed = seed
    result.roomCells[seed.id] = region.cells
    for (const p of region.cells) result.roomIdByCell.set(cellKey(p), seed.id)
  }
  const dangling = new Set<Edge>()
  for (const edge of floor.edges) {
    if (!Number.isSafeInteger(edge.span) || edge.span < 1 || edge.span > HOUSE_MAX_GRIDS) continue
    for (const unit of unitEdges(edge)) {
      const [a, b] = adjacentCells(unit)
      if (result.regionByCell.get(cellKey(a)) === result.regionByCell.get(cellKey(b))) {
        dangling.add(edge)
        break
      }
    }
  }
  result.danglingEdges = [...dangling]
  return result
}

/** An unseeded structure core surrounded by one named room is not another room. */
export function isStructuralHole(floor: Floor, topology: FloodFillResult, region: RoomRegion): boolean {
  if (region.seeds.length || !region.cells.length) return false
  const index = topology.regionByCell.get(cellKey(region.cells[0]!))
  let containingRoom: string | undefined
  const openingKeys = new Set(floor.openings.flatMap(opening => unitEdges(opening).map(unitEdgeKey)))
  for (const p of region.cells) {
    for (const neighbor of neighbors4(p)) {
      const neighborKey = cellKey(neighbor)
      if (topology.regionByCell.get(neighborKey) === index) continue
      const roomId = topology.roomIdByCell.get(neighborKey)
      const edgeKey = unitEdgeKey(edgeBetween(p, neighbor))
      if (!roomId || (containingRoom && roomId !== containingRoom)
          || topology.edgeByUnit.get(edgeKey)?.kind !== 'solid_wall' || openingKeys.has(edgeKey)) return false
      containingRoom = roomId
    }
  }
  return containingRoom !== undefined
}

export function nextDefaultRoomName(names: Iterable<string>): string {
  const used = new Set(Array.from(names, sanitizePromptText))
  for (let n = 1; ; n++) {
    const name = n === 1 ? '新房间' : `新房间${n}`
    if (!used.has(name)) return name
  }
}

function largestPreviousRoom(cells: Point[], roomIdByCell: Map<string, string>): string | undefined {
  const counts = new Map<string, number>()
  let largest: string | undefined
  let maxCount = 0
  for (const cell of cells) {
    const id = roomIdByCell.get(cellKey(cell))
    if (id === undefined) continue
    const count = (counts.get(id) ?? 0) + 1
    counts.set(id, count)
    if (count > maxCount || (count === maxCount && largest !== undefined && id < largest)) {
      largest = id
      maxCount = count
    }
  }
  return largest
}

export function migrateRoomSeeds(previous: Floor, next: Floor): Floor {
  const before = floodFillRooms(previous)
  const after = floodFillRooms(next)
  const previousSeedById = new Map(previous.roomSeeds.map(seed => [seed.id, seed]))
  const previousFlooringByRoomId = new Map(previous.flooring.map(layer => [layer.roomId, layer.material]))
  const inheritedFlooring: Floor['flooring'] = []
  const winners = after.regions.map(region => [...region.seeds].sort((a, b) => {
    const byArea = (before.roomCells[b.id]?.length ?? 0) - (before.roomCells[a.id]?.length ?? 0)
    return byArea || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  })[0])
  const seenIds = new Set([...previous.roomSeeds, ...next.roomSeeds].map(seed => seed.id))
  const seenNames = new Set(winners.flatMap(seed => seed ? [seed.name] : []))
  let counter = Math.max(previous.idHighWaterMarks?.room ?? 0, next.idHighWaterMarks?.room ?? 0)
  for (const id of seenIds) {
    const number = /^r_(\d+)$/.exec(id)?.[1]
    if (number && Number.isSafeInteger(Number(number))) counter = Math.max(counter, Number(number))
  }
  const previousHoles = new Set<number>()
  for (const [index, region] of before.regions.entries()) {
    if (isStructuralHole(previous, before, region)) previousHoles.add(index)
  }
  const seedsByRegion = new Map<number, RoomSeed>()
  for (const [index, region] of after.regions.entries()) {
    const retained = winners[index]
    if (retained) {
      seedsByRegion.set(index, retained)
      continue
    }
    const anchor = region.cells[0]!
    const previousIndex = before.regionByCell.get(cellKey(anchor))
    if (previousIndex !== undefined && previousHoles.has(previousIndex)
        && region.cells.length === before.regions[previousIndex]!.cells.length
        && region.cells.every(p => before.regionByCell.get(cellKey(p)) === previousIndex)
        && isStructuralHole(next, after, region)) continue
    if (counter >= Number.MAX_SAFE_INTEGER) throw new Error('房间编号已达上限')
    const id = `r_${++counter}`
    const name = nextDefaultRoomName(seenNames)
    seenNames.add(name)
    const sourceRoomId = largestPreviousRoom(region.cells, before.roomIdByCell)
    const source = sourceRoomId === undefined ? undefined : previousSeedById.get(sourceRoomId)
    const wallStyle = source?.wallStyle ?? DEFAULT_WALL_STYLE
    if (source) {
      const material = previousFlooringByRoomId.get(source.id)
      if (material !== undefined) inheritedFlooring.push({ roomId: id, material })
    }
    seedsByRegion.set(index, { id, name, seedCell: anchor, type: 'other', wallStyle, wallOverrides: {} })
  }
  const roomSeeds = [...seedsByRegion.values()]
  const activeRooms = new Set(roomSeeds.map(seed => seed.id))
  const flooring = next.flooring.filter(layer => activeRooms.has(layer.roomId))
  const existingFlooringIds = new Set(flooring.map(layer => layer.roomId))
  flooring.push(...inheritedFlooring.filter(layer => !existingFlooringIds.has(layer.roomId)))
  const entities = next.entities.map(entity => {
    const anchor = entity.mountedEdge ? mountedFacingCell(entity.mountedEdge)
      : entity.x !== undefined && entity.y !== undefined ? { x: entity.x, y: entity.y } : null
    if (!anchor) return entity
    const index = after.regionByCell.get(cellKey(anchor))
    const parentId = index !== undefined ? seedsByRegion.get(index)?.id : undefined
    return parentId && parentId !== entity.parentId ? { ...entity, parentId } : entity
  })
  return {
    ...next, roomSeeds, entities, flooring,
    idHighWaterMarks: {
      ...previous.idHighWaterMarks,
      ...next.idHighWaterMarks,
      room: counter,
    },
  }
}
