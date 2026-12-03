import { getEntityBaseSize, getFurniture } from './catalog.js'
import type { Blueprint, Entity, Facing, MountedEdge, Point, Rotation, Segment, UnitEdge } from './types.js'

export { getEntityBaseSize } from './catalog.js'

export const HOUSE_GRID_SIZE_METERS = 0.5
export const HOUSE_MAJOR_GRID_METERS = 1
export const HOUSE_MAX_GRIDS = 60

export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

export const CARDINAL_STEPS: ReadonlyArray<Readonly<Point>> = [
  { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 },
]

export function cellKey({ x, y }: Point): string {
  return `${x},${y}`
}

export function unitEdgeKey({ axis, x, y }: UnitEdge): string {
  return `${axis}:${x},${y}`
}

export function unitEdges({ axis, x, y, span }: Segment): UnitEdge[] {
  return Array.from({ length: span }, (_, offset) => ({
    axis, x: x + (axis === 'h' ? offset : 0), y: y + (axis === 'v' ? offset : 0),
  }))
}

/** Negative-axis side first (north/west), positive-axis side second (south/east). */
export function adjacentCells({ axis, x, y }: UnitEdge): [Point, Point] {
  return axis === 'h' ? [{ x, y: y - 1 }, { x, y }] : [{ x: x - 1, y }, { x, y }]
}

export function mountedFacingCell(mount: MountedEdge): Point | null {
  const [negative, positive] = adjacentCells(mount)
  if (mount.axis === 'h') return mount.facing === 'N' ? negative : mount.facing === 'S' ? positive : null
  return mount.facing === 'W' ? negative : mount.facing === 'E' ? positive : null
}

export function neighbors4({ x, y }: Point): Point[] {
  return CARDINAL_STEPS.map(step => ({ x: x + step.x, y: y + step.y }))
}

/** Call only for two orthogonally adjacent cells. */
export function edgeBetween(a: Point, b: Point): UnitEdge {
  return a.x === b.x ? { axis: 'h', x: a.x, y: Math.max(a.y, b.y) }
    : { axis: 'v', x: Math.max(a.x, b.x), y: a.y }
}

export function segmentEnd(segment: Segment): Point {
  return {
    x: segment.x + (segment.axis === 'h' ? segment.span : 0),
    y: segment.y + (segment.axis === 'v' ? segment.span : 0),
  }
}

function lineOffset(a: Segment, b: Segment): number | null {
  if (a.axis !== b.axis) return null
  if (a.axis === 'h') return a.y === b.y ? b.x - a.x : null
  return a.x === b.x ? b.y - a.y : null
}

export function segmentContains(outer: Segment, inner: Segment): boolean {
  const offset = lineOffset(outer, inner)
  return offset !== null && offset >= 0 && offset + inner.span <= outer.span
}

export function segmentsOverlap(a: Segment, b: Segment): boolean {
  const offset = lineOffset(a, b)
  return offset !== null && offset < a.span && offset + b.span > 0
}

export function getFootprint(baseW: number, baseH: number, rotation: Rotation): { w: number; h: number } {
  return rotation === 90 || rotation === 270 ? { w: baseH, h: baseW } : { w: baseW, h: baseH }
}

export function getVisualFootprint(entity: Entity): { w: number; h: number; offsetX: number; offsetY: number } {
  const base = getEntityBaseSize(entity)
  const entry = getFurniture(entity.catalogId)
  const physical = getFootprint(base.w, base.h, entity.rotation)
  const visual = getFootprint(entry?.visualW ?? base.w, entry?.visualH ?? base.h, entity.rotation)
  return { ...visual, offsetX: (physical.w - visual.w) / 2, offsetY: (physical.h - visual.h) / 2 }
}

export function isRotation(rotation: unknown): rotation is Rotation {
  return rotation === 0 || rotation === 90 || rotation === 180 || rotation === 270
}

export function rotationFacing(rotation: Rotation): Facing {
  switch (rotation) {
    case 0: return 'S'
    case 90: return 'W'
    case 180: return 'N'
    case 270: return 'E'
  }
}

function rotateRect(point: Point, w: number, h: number, parentW: number, parentH: number, rotation: Rotation): Point {
  const { x, y } = point
  switch (rotation) {
    case 0: return point
    case 90: return { x: parentH - y - h, y: x }
    case 180: return { x: parentW - x - w, y: parentH - y - h }
    case 270: return { x: y, y: parentW - x - w }
  }
}

export function surfaceWorldToLocal(parent: Entity, worldTopLeft: Point, childW = 1, childH = 1): Point {
  const parentSize = getEntityBaseSize(parent)
  const parentWorld = getFootprint(parentSize.w, parentSize.h, parent.rotation)
  const childWorld = getFootprint(childW, childH, parent.rotation)
  const inverse = ((360 - parent.rotation) % 360) as Rotation
  return rotateRect({ x: worldTopLeft.x - (parent.x ?? 0), y: worldTopLeft.y - (parent.y ?? 0) },
    childWorld.w, childWorld.h, parentWorld.w, parentWorld.h, inverse)
}

function rectangleCells(x: number, y: number, w: number, h: number): Point[] {
  if (![x, y, w, h].every(Number.isSafeInteger) || w <= 0 || h <= 0 || w > HOUSE_MAX_GRIDS || h > HOUSE_MAX_GRIDS) return []
  const cells: Point[] = []
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) cells.push({ x: x + dx, y: y + dy })
  }
  return cells
}

export function mountedSegment(entity: Entity): Segment | null {
  return entity.mountedEdge ? { ...entity.mountedEdge, span: getEntityBaseSize(entity).w } : null
}

export function entityWorldCells(entity: Entity, parent?: Entity): Point[] {
  const placement = getFurniture(entity.catalogId)?.placement
  if (!placement || !isRotation(entity.rotation)) return []
  if (placement === 'wall') {
    const segment = mountedSegment(entity)
    if (!entity.mountedEdge || !segment) return []
    const facing = entity.mountedEdge.facing
    return unitEdges(segment).flatMap(edge => mountedFacingCell({ ...edge, facing }) ?? [])
  }
  const base = getEntityBaseSize(entity)
  const { w, h } = getFootprint(base.w, base.h, entity.rotation)
  if (placement === 'floor') {
    return entity.x !== undefined && entity.y !== undefined ? rectangleCells(entity.x, entity.y, w, h) : []
  }
  if (entity.localX === undefined || entity.localY === undefined || parent?.x === undefined
      || parent.y === undefined || !isRotation(parent.rotation)) return []
  const parentSize = getEntityBaseSize(parent)
  const local = rotateRect({ x: entity.localX, y: entity.localY }, w, h, parentSize.w, parentSize.h, parent.rotation)
  const rotated = getFootprint(w, h, parent.rotation)
  return rectangleCells(parent.x + local.x, parent.y + local.y, rotated.w, rotated.h)
}

function boundsOf(points: Iterable<Point>): Bounds | null {
  let bounds: Bounds | null = null
  for (const { x, y } of points) {
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) continue
    if (!bounds) bounds = { minX: x, minY: y, maxX: x, maxY: y }
    else {
      bounds.minX = Math.min(bounds.minX, x)
      bounds.minY = Math.min(bounds.minY, y)
      bounds.maxX = Math.max(bounds.maxX, x)
      bounds.maxY = Math.max(bounds.maxY, y)
    }
  }
  return bounds
}

export function segmentBounds(segments: readonly Segment[]): Bounds | null {
  return boundsOf(segments.flatMap(segment => [segment, segmentEnd(segment)]))
}

export function blueprintBounds(blueprint: Blueprint): Bounds | null {
  const floor = blueprint.floors[0]
  return segmentBounds(floor.edges) ?? boundsOf([
    ...floor.openings.flatMap(opening => [opening, segmentEnd(opening)]),
    ...floor.roomSeeds.map(seed => seed.seedCell),
    ...floor.entities.flatMap(entity => {
      if (entity.mountedEdge) return [entity.mountedEdge]
      return entity.x !== undefined && entity.y !== undefined ? [{ x: entity.x, y: entity.y }] : []
    }),
  ])
}

export function normalizeBlueprintCoords(blueprint: Blueprint): Blueprint {
  const box = blueprintBounds(blueprint)
  if (!box || (box.minX === 0 && box.minY === 0)) return blueprint
  function translate<T extends Point>(point: T): T {
    return { ...point, x: point.x - box!.minX, y: point.y - box!.minY }
  }
  const floor = blueprint.floors[0]
  return { ...blueprint, floors: [{
    ...floor,
    edges: floor.edges.map(translate),
    openings: floor.openings.map(translate),
    roomSeeds: floor.roomSeeds.map(seed => ({ ...seed, seedCell: translate(seed.seedCell) })),
    entities: floor.entities.map(entity => ({
      ...entity,
      ...(entity.x !== undefined && entity.y !== undefined ? translate({ x: entity.x, y: entity.y }) : {}),
      ...(entity.mountedEdge ? { mountedEdge: translate(entity.mountedEdge) } : {}),
    })),
  }] }
}
