import { effectiveTags, getFurniture } from './catalog.js'
import { floodFillRooms } from './flood-fill.js'
import type { FloodFillResult } from './flood-fill.js'
import { cellKey, edgeBetween, entityWorldCells, getEntityBaseSize, getFootprint, unitEdgeKey } from './geometry.js'
import type { Entity, Floor, Point, ValidationIssue } from './types.js'
import { issue } from './validation-placements.js'

export function entityFocus(entity: Entity): Point | null {
  return entity.mountedEdge ?? (entity.x !== undefined && entity.y !== undefined ? { x: entity.x, y: entity.y } : null)
}

export function validateSurfacePlacement(floor: Floor, entity: Entity,
  byId: ReadonlyMap<string, Entity> = new Map(floor.entities.map(item => [item.id, item]))): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const parent = byId.get(entity.parentId)
  const parentPoint = parent ? entityFocus(parent) : null
  if (entity.x !== undefined || entity.y !== undefined || entity.mountedEdge) {
    issues.push(issue('invalid_surface_coordinates', '桌面件只允许保存父家具局部坐标', 'entity', entity.id, parentPoint))
  }
  if (!parent || getFurniture(parent.catalogId)?.placement !== 'floor' || !effectiveTags(parent).includes('surface')) {
    issues.push(issue('invalid_surface_parent', '桌面件必须放在带桌面标签的落地家具上，最多嵌套一层', 'entity', entity.id, parentPoint))
    return issues
  }
  const { w, h } = getEntityBaseSize(entity)
  const size = getFootprint(w, h, entity.rotation)
  const parentSize = getEntityBaseSize(parent)
  if (entity.localX === undefined || entity.localY === undefined || entity.localX < 0 || entity.localY < 0
      || entity.localX + size.w > parentSize.w || entity.localY + size.h > parentSize.h) {
    issues.push(issue('surface_out_of_bounds', '桌面件超出了父家具的桌面范围', 'entity', entity.id,
      entityWorldCells(entity, parent)[0] ?? parentPoint))
  }
  return issues
}

export function floorGeometryIssues(entity: Entity, cells: Point[], topology: FloodFillResult): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const focus = entityFocus(entity)
  const add = (code: string, message: string) => issues.push(issue(code, message, 'entity', entity.id, focus))
  if (entity.localX !== undefined || entity.localY !== undefined || entity.mountedEdge) {
    add('invalid_floor_coordinates', '落地家具只允许保存全局网格坐标')
  }
  if (!cells.length) {
    add('invalid_floor_footprint', '落地家具须有有效坐标与占地')
    return issues
  }
  if (cells.some(p => !topology.roomIdByCell.has(cellKey(p)))) {
    const trulyOutdoors = cells.some(p => !topology.regionByCell.has(cellKey(p)))
    add('floor_entity_outdoors', trulyOutdoors ? '落地家具不可超出室内范围' : '落地家具不可放在立柱或天井内')
  }
  else if (cells.some(p => topology.roomIdByCell.get(cellKey(p)) !== entity.parentId)) {
    add('floor_entity_wrong_room', '落地家具须完全位于其所属房间')
  }
  const footprint = new Set(cells.map(cellKey))
  const crossesWall = cells.some(p => [{ x: p.x + 1, y: p.y }, { x: p.x, y: p.y + 1 }].some(neighbor =>
    footprint.has(cellKey(neighbor)) && topology.edgeByUnit.has(unitEdgeKey(edgeBetween(p, neighbor)))))
  if (crossesWall) add('floor_entity_crosses_wall', '落地家具不可骑跨结构边')
  return issues
}

export function overlapIssue(entity: Entity, focus?: Point): ValidationIssue {
  return issue('floor_entity_overlap', '落地家具占地相互重叠', 'entity', entity.id, focus)
}

export function validateFloorPlacement(floor: Floor, entity: Entity, topology = floodFillRooms(floor)): ValidationIssue[] {
  const cells = entityWorldCells(entity)
  const issues = floorGeometryIssues(entity, cells, topology)
  const keys = new Set(cells.map(cellKey))
  if (floor.entities.some(other => entity.id !== other.id && getFurniture(other.catalogId)?.placement === 'floor'
      && entityWorldCells(other).some(point => keys.has(cellKey(point))))) {
    issues.push(overlapIssue(entity, cells[0]))
  }
  return issues
}
