import { HOUSE_CATALOG, getFurniture } from './catalog.js'
import { floodFillRooms } from './flood-fill.js'
import type { FloodFillResult } from './flood-fill.js'
import { adjacentCells, cellKey, HOUSE_MAX_GRIDS, mountedFacingCell, mountedSegment, segmentsOverlap, unitEdgeKey,
  unitEdges } from './geometry.js'
import type { Entity, Floor, Opening, Point, Segment, UnitEdge, ValidationIssue } from './types.js'

export function issue(code: string, message: string, targetType: ValidationIssue['targetType'] = 'house',
  targetId: string | null = null, focusCell: Point | null = null, severity: ValidationIssue['severity'] = 'blocking'): ValidationIssue {
  return { code, severity, message, targetType, targetId, focusCell: focusCell && { x: focusCell.x, y: focusCell.y } }
}

export function roomSides(unit: UnitEdge, topology: FloodFillResult): [string | undefined, string | undefined] {
  const [a, b] = adjacentCells(unit)
  return [topology.roomIdByCell.get(cellKey(a)), topology.roomIdByCell.get(cellKey(b))]
}

export function roomPairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

export function roomPair(unit: UnitEdge, topology: FloodFillResult): { key: string; rooms: [string, string] } | null {
  const [a, b] = roomSides(unit, topology)
  return a && b && a !== b ? { key: roomPairKey(a, b), rooms: [a, b] } : null
}

function validSegment(segment: Segment): boolean {
  return (segment.axis === 'h' || segment.axis === 'v') && Number.isSafeInteger(segment.x)
    && Number.isSafeInteger(segment.y) && Number.isSafeInteger(segment.span) && segment.span >= 1 && segment.span <= HOUSE_MAX_GRIDS
}

export function validateOpeningPlacement(floor: Floor, opening: Opening, topology = floodFillRooms(floor)): ValidationIssue[] {
  const problem = (code: string, message: string) => issue(code, message, 'opening', opening.id, opening)
  if (!Object.hasOwn(HOUSE_CATALOG.openings, opening.kind) || !validSegment(opening)) {
    return [problem('invalid_opening', '洞口类型、坐标或跨度无效')]
  }
  const rule = HOUSE_CATALOG.openings[opening.kind]
  const units = unitEdges(opening)
  const host = topology.edgeByUnit.get(unitEdgeKey(units[0]!))
  if (!host || units.some(unit => topology.edgeByUnit.get(unitEdgeKey(unit)) !== host)) {
    return [problem('opening_wall_span', '洞口必须完整落于同一墙段上')]
  }
  if (!rule.edgeKinds.includes(host.kind)) return [problem('opening_edge_kind', '该边类型不允许放置此洞口')]

  function regions(unit: UnitEdge): [number | undefined, number | undefined] {
    const [a, b] = adjacentCells(unit)
    return [topology.regionByCell.get(cellKey(a)), topology.regionByCell.get(cellKey(b))]
  }
  const [a, b] = regions(units[0]!)
  if (units.some(unit => {
    const [first, second] = regions(unit)
    return first !== a || second !== b
  })) return [problem('opening_crosses_rooms', '洞口不可跨越相邻房间的边界')]
  const [roomA, roomB] = roomSides(units[0]!, topology)
  const exterior = a === undefined || b === undefined
  const issues: ValidationIssue[] = []
  if ((!roomA && !roomB) || (exterior ? !rule.allowExterior : !rule.allowInterior)) {
    issues.push(opening.kind === 'main_entrance'
      ? problem('main_entrance_not_exterior', '入户大门必须连接一个房间与室外')
      : problem('opening_location', '该洞口不允许放在此处'))
  }
  const others = floor.openings.filter(other => other.id !== opening.id)
  if (opening.kind === 'main_entrance' && others.some(other => other.kind === 'main_entrance')) {
    issues.push(problem('main_entrance_count', '全屋仅可设置一个入户大门'))
  }
  if (others.some(other => segmentsOverlap(other, opening))) issues.push(problem('opening_overlap', '洞口不能重叠'))
  if (floor.entities.some(entity => {
    const mounted = mountedSegment(entity)
    return mounted && segmentsOverlap(mounted, opening)
  })) issues.push(problem('opening_wall_mount_overlap', '洞口不能与挂墙件重叠'))

  const pair = roomPair(units[0]!, topology)
  if (rule.passable && pair && (others.some(other => HOUSE_CATALOG.openings[other.kind]?.passable
    && roomPair(other, topology)?.key === pair.key)
    || floor.edges.some(edge => edge.kind === 'virtual_divider'
      && unitEdges(edge).some(unit => roomPair(unit, topology)?.key === pair.key)))) {
    issues.push(problem('multiple_room_channels', '相邻两房之间仅允许一处通道'))
  }
  return issues
}

export function validateWallPlacement(floor: Floor, entity: Entity, topology = floodFillRooms(floor)): ValidationIssue[] {
  const mount = entity.mountedEdge
  const problem = (code: string, message: string) => issue(code, message, 'entity', entity.id, mount)
  const segment = mountedSegment(entity)
  if (!mount || !segment || !validSegment(segment) || getFurniture(entity.catalogId)?.placement !== 'wall') {
    return [problem('invalid_wall_mount', '挂墙件必须有有效的安装边坐标')]
  }
  const units = unitEdges(segment)
  if (units.some(unit => {
    const support = topology.edgeByUnit.get(unitEdgeKey(unit))
    return !support || !HOUSE_CATALOG.edges[support.kind].allowWallMount
  })) return [problem('wall_mount_edge_kind', '挂墙件只能完整附着于实墙')]
  const issues: ValidationIssue[] = []
  if (units.some(unit => {
    const facingCell = mountedFacingCell({ ...unit, facing: mount.facing })
    return !facingCell || topology.roomIdByCell.get(cellKey(facingCell)) !== entity.parentId
  })) issues.push(problem('wall_mount_room', '安装面必须始终朝向其所属房间'))
  if (floor.openings.some(opening => segmentsOverlap(opening, segment))) {
    issues.push(problem('wall_mount_opening_overlap', '挂墙件不能与洞口重叠'))
  }
  return issues
}
