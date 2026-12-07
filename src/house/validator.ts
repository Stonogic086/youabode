import { invalidShapeIssues, parseBlueprintShape } from './blueprint-shape.js'
import { getFurniture, HOUSE_CATALOG } from './catalog.js'
import { floodFillRooms } from './flood-fill.js'
import type { FloodFillResult } from './flood-fill.js'
import { adjacentCells, cellKey, entityWorldCells, getEntityBaseSize, segmentBounds, unitEdgeKey, unitEdges } from './geometry.js'
import { HOUSE_TEXT_LIMITS, houseTextLength, sanitizePromptText } from './house-text.js'
import type { Blueprint, Entity, Point, ValidationIssue, ValidationResult } from './types.js'
import { accessWarnings } from './validation-access.js'
import { entityFocus, floorGeometryIssues, overlapIssue, validateSurfacePlacement } from './validation-entities.js'
import { issue, validateOpeningPlacement, validateWallPlacement } from './validation-placements.js'

export { HOUSE_TEXT_LIMITS, houseTextLength, sanitizePromptText } from './house-text.js'
export { validateFloorPlacement, validateSurfacePlacement } from './validation-entities.js'
export { validateOpeningPlacement, validateWallPlacement } from './validation-placements.js'

function checkName(name: string, limit: number): boolean {
  const length = houseTextLength(sanitizePromptText(name))
  return length > 0 && length <= limit
}

function duplicateIds<T extends { id: string }>(items: T[], type: ValidationIssue['targetType'],
  focus: (item: T) => Point | null): ValidationIssue[] {
  const seen = new Set<string>()
  return items.flatMap(item => {
    if (seen.has(item.id)) return [issue('duplicate_id', '同一图层内 ID 必须唯一', type, item.id, focus(item))]
    seen.add(item.id)
    return []
  })
}

function validateEdges(blueprint: Blueprint, topology: FloodFillResult): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const seen = new Set<string>()
  for (const edge of blueprint.floors[0].edges) {
    let overlap = false
    let outside = false
    let exterior = false
    let isolatedVirtual = false
    for (const unit of unitEdges(edge)) {
      const key = unitEdgeKey(unit)
      if (seen.has(key)) overlap = true
      seen.add(key)
      const [a, b] = adjacentCells(unit).map(p => topology.regionByCell.get(cellKey(p)))
      if (a === undefined && b === undefined) outside = true
      if ((a === undefined) !== (b === undefined)) exterior = true
      if (a !== undefined && a === b) isolatedVirtual = true
    }
    const add = (code: string, message: string, severity?: ValidationIssue['severity']) =>
      issues.push(issue(code, message, 'edge', edge.id, edge, severity))
    if (overlap) add('overlapping_edges', '同一结构边格不可重复覆盖')
    if (outside) add('outdoor_dangling_edge', '室外悬挂边未围合房间，请清理')
    if (!HOUSE_CATALOG.edges[edge.kind].allowExterior && exterior) add('exterior_virtual_divider', '隐形分区不可作为外墙')
    if (edge.kind === 'virtual_divider' && isolatedVirtual) add('isolated_virtual_divider', '这段隐形分区没有分隔两个房间', 'warning')
  }
  return issues
}

function validateRooms(blueprint: Blueprint, topology: FloodFillResult): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const floor = blueprint.floors[0]
  const holeSeedIds = new Set(floor.roomSeeds.filter(room => topology.structuralHoleByCell.has(cellKey(room.seedCell))).map(room => room.id))
  const names = new Set<string>()
  for (const room of floor.roomSeeds) {
    if (topology.structuralHoleByCell.has(cellKey(room.seedCell))) continue
    const add = (code: string, message: string) => issues.push(issue(code, message, 'room', room.id, room.seedCell))
    if (!checkName(room.name, HOUSE_TEXT_LIMITS.roomName)) add('room_name_length', `房间名必须为 1–${HOUSE_TEXT_LIMITS.roomName} 字`)
    const name = sanitizePromptText(room.name)
    if (names.has(name)) add('duplicate_room_name', '房间名必须全屋唯一')
    names.add(name)
    if (room.note !== undefined && houseTextLength(room.note) > HOUSE_TEXT_LIMITS.note) {
      add('room_note_length', `房间备注不得超过 ${HOUSE_TEXT_LIMITS.note} 字`)
    }
    if (!topology.regionByCell.has(cellKey(room.seedCell))) add('room_seed_outdoors', '房间种子必须在闭合室内区域内')
    if (room.wallOverrides && Object.keys(room.wallOverrides).length) add('wall_overrides_reserved', '单面墙覆盖在 v1 中必须为空')
  }
  for (const [index, region] of topology.regions.entries()) {
    if (topology.structuralHoleByRegion.has(index)) continue
    if (!region.seed) {
      issues.push(issue('missing_room_seed', '闭合房间缺少所属房间信息', 'room', null, region.cells[0]))
    }
    for (const room of region.seeds.slice(1)) {
      issues.push(issue('multiple_room_seeds', '同一闭合区域只能包含一个房间种子', 'room', room.id, room.seedCell))
    }
  }
  const layers = new Set<string>()
  for (const layer of floor.flooring) {
    if ((!topology.roomCells[layer.roomId] && !holeSeedIds.has(layer.roomId)) || layers.has(layer.roomId)) {
      issues.push(issue('invalid_flooring_room', '铺装必须关联唯一的有效房间', 'room', layer.roomId))
    }
    layers.add(layer.roomId)
  }
  return issues
}

function validateEntities(blueprint: Blueprint, topology: FloodFillResult, issues: ValidationIssue[]) {
  const floor = blueprint.floors[0]
  const byId = new Map(floor.entities.map(entity => [entity.id, entity]))
  const floorCells = new Map<Entity, Point[]>()
  const occupied = new Map<string, Entity>()
  const blocked = new Set<string>()
  const overlaps = new Set<Entity>()
  for (const entity of floor.entities) {
    const focus = entityFocus(entity)
    const add = (code: string, message: string) => issues.push(issue(code, message, 'entity', entity.id, focus))
    const entry = getFurniture(entity.catalogId)
    if (entity.name !== entry?.defaultName && !checkName(entity.name, HOUSE_TEXT_LIMITS.furnitureName)) {
      add('entity_name_length', `自定义家具名必须为 1–${HOUSE_TEXT_LIMITS.furnitureName} 字`)
    }
    if (entity.note !== undefined && houseTextLength(entity.note) > HOUSE_TEXT_LIMITS.note) {
      add('entity_note_length', `家具备注不得超过 ${HOUSE_TEXT_LIMITS.note} 字`)
    }

    if (!entry) {
      add('unknown_catalog_entity', '家具类型不在图鉴中')
      continue
    }
    const { placement } = entry
    if (entry.allowResize) {
      const { w, h } = getEntityBaseSize(entity)
      if (entry.minGrids === undefined || entry.maxGrids === undefined
          || [w, h].some(size => size < entry.minGrids! || size > entry.maxGrids!)) {
        add('entity_custom_size', '自定义家具尺寸超出图鉴允许范围')
      }
      if (entity.customColor !== undefined && !/^#[\da-f]{6}$/iu.test(entity.customColor)) add('entity_custom_color', '自定义底色必须是 #RRGGBB')
      if (entity.customTags !== undefined && (entity.customTags.length < 1 || entity.customTags.length > 3
        || new Set(entity.customTags).size !== entity.customTags.length
        || entity.customTags.some(tag => !HOUSE_CATALOG.presetTags.includes(tag)))) {
        add('entity_custom_tags', '自定义家具只可选择 1–3 个不重复的图鉴标签')
      }
    } else if ([entity.customW, entity.customH, entity.customColor, entity.customIcon, entity.customTags].some(value => value !== undefined)) {
      add('unexpected_custom_fields', '只有自定义家具可以设置自定义属性')
    }

    const hasWorld = entity.x !== undefined || entity.y !== undefined
    if (placement === 'wall') {
      if (hasWorld || entity.localX !== undefined || entity.localY !== undefined) {
        add('invalid_wall_coordinates', '挂墙件只允许保存安装边坐标')
      }
      issues.push(...validateWallPlacement(floor, entity, topology))
      continue
    }
    if (placement === 'surface') {
      issues.push(...validateSurfacePlacement(floor, entity, byId))
      continue
    }
    const cells = entityWorldCells(entity)
    issues.push(...floorGeometryIssues(entity, cells, topology))
    if (!cells.length) continue
    floorCells.set(entity, cells)
    for (const p of cells) {
      const key = cellKey(p)
      const previous = occupied.get(key)
      if (previous) {
        overlaps.add(previous)
        overlaps.add(entity)
      } else occupied.set(key, entity)
      if (!entity.hidden) blocked.add(key)
    }
  }
  for (const entity of overlaps) issues.push(overlapIssue(entity, floorCells.get(entity)?.[0]))
  return { blocked, floorCells }
}

export function validateBlueprint(blueprint: unknown, topology?: FloodFillResult): ValidationResult {
  const shape = parseBlueprintShape(blueprint)
  if (!shape.success) return { ok: false, blockingErrors: invalidShapeIssues(blueprint, shape.error), warnings: [] }
  return validateParsedBlueprint(shape.data, topology)
}

/** Validate geometry and publish rules after the caller has checked the blueprint shape. */
export function validateParsedBlueprint(parsed: Blueprint, topology?: FloodFillResult): ValidationResult {
  const floor = parsed.floors[0]
  const bounds = segmentBounds(floor.edges)
  if (bounds && (bounds.maxX - bounds.minX > parsed.meta.canvasMaxGrids.w || bounds.maxY - bounds.minY > parsed.meta.canvasMaxGrids.h)) {
    return { ok: false, blockingErrors: [issue('blueprint_bounds', '图纸超出了画布网格上限')], warnings: [] }
  }
  const rooms = topology ?? floodFillRooms(floor)
  const issues = [
    ...duplicateIds(floor.edges, 'edge', entry => entry),
    ...duplicateIds(floor.openings, 'opening', entry => entry),
    ...duplicateIds(floor.entities, 'entity', entity => entity.mountedEdge ?? null),
    ...duplicateIds(floor.roomSeeds, 'room', room => room.seedCell),
    ...validateEdges(parsed, rooms),
    ...validateRooms(parsed, rooms),
  ]
  const mainDoors = floor.openings.filter(opening => opening.kind === 'main_entrance')
  if (!mainDoors.length) issues.push(issue('main_entrance_count', '全屋必须有一个入户大门'))
  if (!checkName(parsed.meta.houseName, HOUSE_TEXT_LIMITS.houseName)) {
    issues.push(issue('house_name_length', `房屋名必须为 1–${HOUSE_TEXT_LIMITS.houseName} 字`))
  }
  const invalidOpenings = new Set<string>()
  for (const opening of floor.openings) {
    const problems = validateOpeningPlacement(floor, opening, rooms)
    if (problems.length) invalidOpenings.add(opening.id)
    issues.push(...problems)
  }
  const { blocked, floorCells } = validateEntities(parsed, rooms, issues)
  issues.push(...accessWarnings(floor, rooms, blocked, floorCells, invalidOpenings))
  const blockingErrors = issues.filter(item => item.severity === 'blocking')
  return { ok: !blockingErrors.length, blockingErrors, warnings: issues.filter(item => item.severity === 'warning') }
}
