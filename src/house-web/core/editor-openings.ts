import { HOUSE_CATALOG } from '../../house/catalog.ts'
import { migrateRoomSeeds } from '../../house/flood-fill.ts'
import { HOUSE_MAX_GRIDS } from '../../house/geometry.ts'
import type { Edge, Floor, Opening, OpeningKind, Point, ValidationIssue } from '../../house/types.ts'
import { validateOpeningPlacement } from '../../house/validator.ts'
import { allocateFloorId, retainFloorIds } from './editor-ids.ts'
import { boundsWithinCanvas, DEFAULT_WALL_SNAP, distanceToWall, snapGrid } from './editor-walls.ts'
import type { WallSnap } from './editor-walls.ts'

export interface OpeningPlacementOptions {
  id?: string
  span?: number
  snap?: WallSnap
  /** Maximum world-space distance to the wall, in 0.5m grid units. */
  tolerance?: number
}

export interface OpeningPlacementPreview {
  opening: Opening | null
  edge: Edge | null
  allowed: boolean
  issues: ValidationIssue[]
}

const legal = (issues: ValidationIssue[]) => !issues.some(issue => issue.severity === 'blocking')
const validSpan = (span: number) => Number.isSafeInteger(span) && span > 0 && span <= HOUSE_MAX_GRIDS

export function previewOpeningPlacement(
  floor: Floor, kind: OpeningKind, point: Point, options: OpeningPlacementOptions = {},
): OpeningPlacementPreview {
  const id = options.id ?? allocateFloorId(floor, 'opening').id
  const span = options.span ?? HOUSE_CATALOG.openings[kind].defaultSpan
  if (!validSpan(span)) {
    return {
      opening: null, edge: null, allowed: false,
      issues: [{ code: 'opening_span', severity: 'blocking', message: '洞口跨度须为有效整格长度',
        targetType: 'opening', targetId: id, focusCell: point }],
    }
  }
  const edges = floor.edges.map(edge => ({ edge, distance: distanceToWall(point, edge) }))
    .filter(item => item.distance <= (options.tolerance ?? 0.75))
    .sort((a, b) => a.distance - b.distance || (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : 0))
  let closest: OpeningPlacementPreview | undefined
  for (const { edge } of edges) {
    const horizontal = edge.axis === 'h'
    const start = horizontal ? edge.x : edge.y
    const center = horizontal ? point.x : point.y
    const position = Math.max(start, Math.min(start + edge.span - span, snapGrid(center - span / 2, options.snap ?? DEFAULT_WALL_SNAP)))
    const opening = { id, kind, span, axis: edge.axis, x: horizontal ? position : edge.x, y: horizontal ? edge.y : position }
    const issues = validateOpeningPlacement(floor, opening)
    const allowed = legal(issues)
    const preview = { opening, edge, allowed, issues }
    if (allowed) return preview
    closest ??= preview
  }
  return closest ?? {
    opening: null, edge: null, allowed: false,
    issues: [{ code: 'opening_no_wall', severity: 'blocking', message: '请将洞口贴在有效墙段上',
      targetType: 'opening', targetId: id, focusCell: point }],
  }
}

export function applyOpening(floor: Floor, opening: Opening): { floor: Floor; issues: ValidationIssue[] } {
  if (!validSpan(opening.span) || ![opening.x, opening.y].every(Number.isSafeInteger)) {
    return { floor, issues: [{ code: 'opening_geometry', severity: 'blocking', message: '洞口坐标和跨度须为有效整格',
      targetType: 'opening', targetId: opening.id, focusCell: opening }] }
  }
  const issues = validateOpeningPlacement(floor, opening)
  if (!legal(issues)) return { floor, issues }
  const current = floor.openings.find(item => item.id === opening.id)
  if (current && current.axis === opening.axis && current.kind === opening.kind
    && current.x === opening.x && current.y === opening.y && current.span === opening.span) return { floor, issues }
  const openings = current ? floor.openings.map(item => item === current ? opening : item) : [...floor.openings, opening]
  const next = retainFloorIds({ ...floor, openings }, floor)
  return { floor: boundsWithinCanvas(next.edges) ? migrateRoomSeeds(floor, next) : next, issues }
}

export function updateOpening(
  floor: Floor, id: string, update: Partial<Pick<Opening, 'kind' | 'span'>>,
): { floor: Floor; issues: ValidationIssue[] } {
  const opening = floor.openings.find(item => item.id === id)
  return opening ? applyOpening(floor, { ...opening, ...update }) : { floor, issues: [] }
}

export function eraseOpening(floor: Floor, id: string): Floor {
  const openings = floor.openings.filter(item => item.id !== id)
  if (openings.length === floor.openings.length) return floor
  const next = retainFloorIds({ ...floor, openings }, floor)
  return boundsWithinCanvas(next.edges) ? migrateRoomSeeds(floor, next) : next
}
