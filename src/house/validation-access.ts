import { HOUSE_CATALOG } from './catalog.js'
import type { FloodFillResult } from './flood-fill.js'
import { adjacentCells, cellKey, edgeBetween, neighbors4, unitEdgeKey, unitEdges } from './geometry.js'
import type { Entity, Floor, Point, UnitEdge, ValidationIssue } from './types.js'
import { issue, roomPair, roomSides } from './validation-placements.js'

export function accessWarnings(floor: Floor, topology: FloodFillResult, occupied: ReadonlySet<string>,
  floorCells: ReadonlyMap<Entity, Point[]>, invalidOpenings: ReadonlySet<string>): ValidationIssue[] {
  const warnings: ValidationIssue[] = []
  const entrances = floor.openings.filter(opening => opening.kind === 'main_entrance' && !invalidOpenings.has(opening.id))
  const main = entrances.length === 1 ? entrances[0] : undefined
  const free = (p: Point) => topology.roomIdByCell.has(cellKey(p)) && !occupied.has(cellKey(p))
  const hasPassage = (unit: UnitEdge) => adjacentCells(unit).every(free)
  const openUnits = new Set<string>()
  for (const opening of floor.openings) {
    if (!HOUSE_CATALOG.openings[opening.kind].passable || invalidOpenings.has(opening.id)) continue
    const units = unitEdges(opening)
    const exterior = roomSides(units[0]!, topology).includes(undefined)
    if (exterior && opening !== main) continue
    const usable = opening === main ? units.some(unit => adjacentCells(unit).some(free)) : units.some(hasPassage)
    if (!usable) warnings.push(issue('blocked_door', '门前的通道被家具挡住了', 'opening', opening.id, opening, 'warning'))
    if (!exterior) for (const unit of units) openUnits.add(unitEdgeKey(unit))
  }

  const dividerPairs = new Map<string, { passable: boolean; edgeId: string; focus: Point }>()
  for (const edge of floor.edges) {
    if (edge.kind !== 'virtual_divider') continue
    for (const unit of unitEdges(edge)) {
      const pair = roomPair(unit, topology)
      if (!pair) continue
      const previous = dividerPairs.get(pair.key)
      const passable = hasPassage(unit)
      if (!previous) dividerPairs.set(pair.key, { passable, edgeId: edge.id, focus: unit })
      else if (passable) previous.passable = true
    }
  }
  for (const divider of dividerPairs.values()) {
    if (!divider.passable) warnings.push(issue('blocked_virtual_divider', '隐形分区通道已被家具全部挡住',
      'edge', divider.edgeId, divider.focus, 'warning'))
  }
  if (!main) return warnings

  const queue: Point[] = []
  const visited = new Set<string>()
  const reachableRooms = new Set<string>()
  function push(p: Point): void {
    const key = cellKey(p)
    const roomId = topology.roomIdByCell.get(key)
    if (!roomId || occupied.has(key) || visited.has(key)) return
    queue.push(p)
    visited.add(key)
    reachableRooms.add(roomId)
  }
  for (const unit of unitEdges(main)) for (const p of adjacentCells(unit)) push(p)
  for (let index = 0; index < queue.length; index++) {
    const p = queue[index]!
    for (const neighbor of neighbors4(p)) {
      const key = unitEdgeKey(edgeBetween(p, neighbor))
      const edge = topology.edgeByUnit.get(key)
      if (edge && HOUSE_CATALOG.edges[edge.kind].blocksWalking && !openUnits.has(key)) continue
      push(neighbor)
    }
  }
  const mainRoom = roomSides(main, topology).find(Boolean)
  for (const room of floor.roomSeeds) {
    if (!topology.roomCells[room.id] || room.id === mainRoom || reachableRooms.has(room.id)) continue
    warnings.push(issue('unreachable_room', '无法从入户大门到达这个房间', 'room', room.id, room.seedCell, 'warning'))
  }
  for (const [entity, cells] of floorCells) {
    if (!reachableRooms.has(entity.parentId) || entity.hidden || !cells.length) continue
    const reachable = cells.some(p => neighbors4(p).some(neighbor => {
      if (!visited.has(cellKey(neighbor))) return false
      const key = unitEdgeKey(edgeBetween(p, neighbor))
      const edge = topology.edgeByUnit.get(key)
      return !edge || !HOUSE_CATALOG.edges[edge.kind].blocksWalking || openUnits.has(key)
    }))
    if (!reachable) warnings.push(issue('unreachable_entity', '这个家具周围没有可到达的落脚格', 'entity', entity.id, cells[0], 'warning'))
  }
  return warnings
}
