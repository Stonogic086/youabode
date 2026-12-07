import { HOUSE_CATALOG } from '../../house/catalog.ts'
import { floodFillRooms, migrateRoomSeeds } from '../../house/flood-fill.ts'
import {
  adjacentCells, cellKey, HOUSE_GRID_SIZE_METERS, HOUSE_MAJOR_GRID_METERS, HOUSE_MAX_GRIDS, mountedSegment,
  segmentBounds, segmentEnd, segmentsOverlap, unitEdgeKey, unitEdges,
} from '../../house/geometry.ts'
import type { Edge, EdgeKind, Entity, Floor, Opening, Point, Segment, UnitEdge, ValidationIssue } from '../../house/types.ts'
import { validateOpeningPlacement, validateWallPlacement } from '../../house/validator.ts'
import { allocateFloorId, retainFloorIds } from './editor-ids.ts'

export type WallSnap = 0.5 | 1
export const COARSE_WALL_SNAP: WallSnap = HOUSE_MAJOR_GRID_METERS
export const FINE_WALL_SNAP: WallSnap = HOUSE_GRID_SIZE_METERS
export const DEFAULT_WALL_SNAP: WallSnap = FINE_WALL_SNAP

export function snapGrid(value: number, snap: WallSnap): number {
  const step = snap / HOUSE_GRID_SIZE_METERS
  const snapped = Math.round(value / step) * step
  return snapped === 0 ? 0 : snapped
}

export function snapWallDrag(start: Point, end: Point, snap: WallSnap = DEFAULT_WALL_SNAP): Segment | null {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null
  const dx = end.x - start.x
  const dy = end.y - start.y
  const x = snapGrid(start.x, snap)
  const y = snapGrid(start.y, snap)
  const axis = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v'
  const finish = snapGrid(axis === 'h' ? end.x : end.y, snap)
  const span = Math.abs(finish - (axis === 'h' ? x : y))
  if (!span) return null
  return axis === 'h' ? { axis, x: Math.min(x, finish), y, span } : { axis, x, y: Math.min(y, finish), span }
}

interface WallUnit extends UnitEdge { source: Edge }

const along = (edge: UnitEdge) => edge.axis === 'h' ? edge.x : edge.y
const across = (edge: UnitEdge) => edge.axis === 'h' ? edge.y : edge.x
const canEnumerate = (edge: Segment) => [edge.x, edge.y, edge.span].every(Number.isSafeInteger)
  && edge.span > 0 && edge.span <= HOUSE_MAX_GRIDS

function canonicalize(floor: Floor): Floor {
  if (floor.edges.some(edge => !canEnumerate(edge))) return floor
  const cells = new Map<string, WallUnit>()
  for (const source of floor.edges) {
    for (const unit of unitEdges(source)) {
      const key = unitEdgeKey(unit)
      // Keep the older ID on a same-material extension, even if the stroke covers the entire old edge.
      if (cells.get(key)?.source.kind !== source.kind) cells.set(key, { ...unit, source })
    }
  }
  const units = [...cells.values()].sort((a, b) => a.axis.localeCompare(b.axis) || across(a) - across(b) || along(a) - along(b))
  let numbered = retainFloorIds(floor)
  const sourceOrder = new Map(floor.edges.map((edge, i) => [edge.id, i]))
  const assigned = new Set<string>()
  const origins = new Map<string, string[]>()
  const edges: Edge[] = []
  let group: WallUnit[] = []

  function finish() {
    const first = group[0]
    if (!first) return
    const sourceIds = [...new Set(group.map(unit => unit.source.id))]
      .sort((a, b) => sourceOrder.get(a)! - sourceOrder.get(b)!)
    let id = sourceIds.find(sourceId => !assigned.has(sourceId))
    if (!id) {
      const reserved = allocateFloorId(numbered, 'edge')
      id = reserved.id
      numbered = reserved.floor
    }
    assigned.add(id)
    origins.set(id, sourceIds)
    const edge = { id, kind: first.source.kind, axis: first.axis, x: first.x, y: first.y, span: group.length }
    edges.push(edge)
    group = []
  }

  for (const unit of units) {
    const previous = group.at(-1)
    if (previous) {
      const otherAxis = unit.axis === 'h' ? 'v' : 'h'
      const opposite = unit.axis === 'h' ? { x: unit.x, y: unit.y - 1 } : { x: unit.x - 1, y: unit.y }
      const junction = cells.has(unitEdgeKey({ ...unit, axis: otherAxis }))
        || cells.has(unitEdgeKey({ ...opposite, axis: otherAxis }))
      if (junction || previous.source.kind !== unit.source.kind || previous.axis !== unit.axis
          || across(previous) !== across(unit) || along(previous) + 1 !== along(unit)) finish()
    }
    group.push(unit)
  }
  finish()
  const roomSeeds = floor.roomSeeds.map(room => {
    const overrides = room.wallOverrides
    if (!overrides || !Object.keys(overrides).length) return room
    const wallOverrides = Object.fromEntries(edges.flatMap(edge => {
      const source = origins.get(edge.id)?.find(id => Object.hasOwn(overrides, id))
      return source ? [[edge.id, overrides[source]!]] : []
    }))
    return { ...room, wallOverrides }
  })
  return { ...numbered, edges, roomSeeds }
}

export function boundsWithinCanvas(edges: Edge[]): boolean {
  const bounds = segmentBounds(edges)
  return !bounds || (bounds.maxX - bounds.minX <= HOUSE_MAX_GRIDS && bounds.maxY - bounds.minY <= HOUSE_MAX_GRIDS)
}

/** Drawing replaces the material on overlapping units. A fully covered same-kind stroke is a no-op. */
export function addWall(floor: Floor, segment: Segment, kind: EdgeKind): Floor {
  if (!canEnumerate(segment) || floor.edges.some(edge => !canEnumerate(edge))) return floor
  const existingKindByUnit = new Map<string, EdgeKind>()
  for (const edge of floor.edges) {
    for (const unit of unitEdges(edge)) existingKindByUnit.set(unitEdgeKey(unit), edge.kind)
  }
  if (unitEdges(segment).every(unit => existingKindByUnit.get(unitEdgeKey(unit)) === kind)) return floor
  const numbered = allocateFloorId(floor, 'edge')
  const raw = [...floor.edges, { ...segment, kind, id: numbered.id }]
  if (!boundsWithinCanvas(raw)) return floor
  return migrateRoomSeeds(floor, canonicalize({ ...numbered.floor, edges: raw }))
}

export interface WallErasePlan {
  edges: Edge[]
  openings: Opening[]
  entities: Entity[]
}

export function previewEraseWalls(floor: Floor, edgeIds: readonly string[]): WallErasePlan {
  const requested = new Set(edgeIds)
  const edges = floor.edges.filter(edge => requested.has(edge.id))
  return {
    edges,
    openings: floor.openings.filter(opening => edges.some(edge => segmentsOverlap(edge, opening))),
    entities: floor.entities.filter(entity => {
      const segment = mountedSegment(entity)
      return segment !== null && edges.some(edge => segmentsOverlap(edge, segment))
    }),
  }
}

/** Recompute against the active floor so a stale confirmation cannot apply an obsolete deletion plan. */
export function eraseWalls(floor: Floor, edgeIds: readonly string[], confirmCascade = false): Floor {
  const plan = previewEraseWalls(floor, edgeIds)
  if (!plan.edges.length || (!confirmCascade && (plan.openings.length > 0 || plan.entities.length > 0))) return floor
  const removedEdges = new Set(plan.edges)
  const removedOpenings = new Set(plan.openings)
  const removedEntities = new Set(plan.entities)
  const next = canonicalize({
    ...retainFloorIds(floor),
    edges: floor.edges.filter(edge => !removedEdges.has(edge)),
    openings: floor.openings.filter(opening => !removedOpenings.has(opening)),
    entities: floor.entities.filter(entity => !removedEntities.has(entity)),
  })
  return boundsWithinCanvas(next.edges) ? migrateRoomSeeds(floor, next) : next
}

export function changeWallKind(floor: Floor, edgeId: string, kind: EdgeKind): { floor: Floor; issues: ValidationIssue[] } {
  const edge = floor.edges.find(candidate => candidate.id === edgeId)
  if (!edge || edge.kind === kind) return { floor, issues: [] }
  if (!HOUSE_CATALOG.edges[kind].allowExterior) {
    const { regionByCell } = floodFillRooms(floor)
    if (unitEdges(edge).some(unit => adjacentCells(unit).filter(cell => regionByCell.has(cellKey(cell))).length === 1)) {
      return {
        floor, issues: [{ code: 'exterior_wall_kind', severity: 'blocking', message: '外墙不支持该结构类型',
          targetType: 'edge', targetId: edge.id, focusCell: edge }],
      }
    }
  }
  const next = canonicalize({ ...floor, edges: floor.edges.map(item => item === edge ? { ...item, kind } : item) })
  const migrated = boundsWithinCanvas(next.edges) ? migrateRoomSeeds(floor, next) : next
  const { openings, entities } = previewEraseWalls({ ...migrated, edges: floor.edges }, [edgeId])
  const issues = [
    ...openings.flatMap(opening => validateOpeningPlacement(migrated, opening)),
    ...entities.flatMap(entity => validateWallPlacement(migrated, entity)),
  ]
  // A new virtual divider can conflict with a door on a different but adjacent wall segment.
  if (kind === 'virtual_divider') {
    for (const opening of floor.openings) {
      if (openings.includes(opening)) continue
      const existing = new Set(validateOpeningPlacement(floor, opening).map(issue => issue.code))
      issues.push(...validateOpeningPlacement(migrated, opening).filter(issue => !existing.has(issue.code)))
    }
  }
  return issues.some(issue => issue.severity === 'blocking') ? { floor, issues } : { floor: migrated, issues }
}

export function distanceToWall(point: Point, segment: Segment): number {
  const end = segmentEnd(segment)
  const x = Math.max(segment.x, Math.min(end.x, point.x))
  const y = Math.max(segment.y, Math.min(end.y, point.y))
  return Math.hypot(point.x - x, point.y - y)
}
