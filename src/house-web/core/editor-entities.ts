import { effectiveTags, getFurniture } from '../../house/catalog.ts'
import { floodFillRooms } from '../../house/flood-fill.ts'
import {
  cellKey, getEntityBaseSize, getFootprint, mountedFacingCell, rotationFacing, surfaceWorldToLocal,
} from '../../house/geometry.ts'
import type { Blueprint, Entity, Facing, Floor, MountedEdge, Point, Rotation, ValidationIssue } from '../../house/types.ts'
import { validateBlueprint, validateFloorPlacement, validateSurfacePlacement, validateWallPlacement } from '../../house/validator.ts'
import { nextEntityId, replaceEditorFloor } from './editor-ids.ts'
import { distanceToWall, FINE_WALL_SNAP, snapGrid } from './editor-walls.ts'

export { nextEntityId } from './editor-ids.ts'

type CustomAttributes = Pick<Entity, 'customW' | 'customH' | 'customIcon' | 'customColor' | 'customTags'>

export interface EntityPlacementOptions {
  /** Existing entity id for a move. Allocated only when omitted. */
  entityId?: string
  rotation?: Rotation
  custom?: CustomAttributes
  surfaceParentId?: string
  wallTolerance?: number
}

export interface EntityPlacementPreview {
  entity: Entity | null
  /** False for invalid wall and tabletop placements. Red floor placements can still be applied. */
  allowed: boolean
  issues: ValidationIssue[]
  surfaceParentId: string | null
}

const rotations = [0, 90, 180, 270] as const

export function nextRotation(rotation: Rotation, dir: 1 | -1 = 1): Rotation {
  return rotations[(rotations.indexOf(rotation) + dir + rotations.length) % rotations.length]!
}

function problem(code: string, message: string, entity: Entity | null, focus: Point | null): ValidationIssue {
  return { code, severity: 'blocking', message, targetType: 'entity', targetId: entity?.id ?? null,
    focusCell: focus && { x: focus.x, y: focus.y } }
}

const blocked = (issues: ValidationIssue[]) => issues.some(issue => issue.severity === 'blocking')
const unavailable = (issue: ValidationIssue): EntityPlacementPreview => ({ entity: null, allowed: false, issues: [issue], surfaceParentId: null })

function previewSurface(floor: Floor, entity: Entity, point: Point, selected?: string): EntityPlacementPreview {
  const world = { x: Math.floor(point.x), y: Math.floor(point.y) }
  const parents = floor.entities.filter(parent => {
    if (parent.hidden || parent.x === undefined || parent.y === undefined || (selected && parent.id !== selected)) return false
    const entry = getFurniture(parent.catalogId)
    if (entry?.placement !== 'floor' || !effectiveTags(parent).includes('surface')) return false
    const base = getEntityBaseSize(parent)
    const size = getFootprint(base.w, base.h, parent.rotation)
    return world.x >= parent.x && world.x < parent.x + size.w && world.y >= parent.y && world.y < parent.y + size.h
  }).reverse()
  const base = getEntityBaseSize(entity)
  const size = getFootprint(base.w, base.h, entity.rotation)
  let nearest: EntityPlacementPreview | undefined
  for (const parent of parents) {
    const parentSize = getEntityBaseSize(parent)
    const raw = surfaceWorldToLocal(parent, world, size.w, size.h)
    const fits = size.w <= parentSize.w && size.h <= parentSize.h
    const local = fits ? {
      x: Math.max(0, Math.min(raw.x, parentSize.w - size.w)),
      y: Math.max(0, Math.min(raw.y, parentSize.h - size.h)),
    } : raw
    const candidate = { ...entity, parentId: parent.id, localX: local.x, localY: local.y }
    const issues = validateSurfacePlacement(floor, candidate)
    const result = { entity: candidate, allowed: !blocked(issues), issues, surfaceParentId: parent.id }
    if (result.allowed) return result
    nearest ??= result
  }
  return nearest ?? unavailable(problem('surface_parent_required', '请选择带桌面的落地家具', entity, world))
}

function previewMount(
  floor: Floor, entity: Entity, point: Point, options: EntityPlacementOptions,
): EntityPlacementPreview {
  const topology = floodFillRooms(floor)
  const candidates = floor.edges.map(edge => ({ edge, distance: distanceToWall(point, edge) }))
    .filter(item => item.distance <= (options.wallTolerance ?? 0.75))
    .sort((a, b) => a.distance - b.distance || (a.edge.id < b.edge.id ? -1 : a.edge.id > b.edge.id ? 1 : 0))
  let nearest: EntityPlacementPreview | undefined
  for (const { edge } of candidates) {
    const horizontal = edge.axis === 'h'
    const start = horizontal ? edge.x : edge.y
    const length = getEntityBaseSize(entity).w
    const center = horizontal ? point.x : point.y
    const position = Math.max(start, Math.min(start + edge.span - length, snapGrid(center - length / 2, FINE_WALL_SNAP)))
    const positive = horizontal ? point.y >= edge.y : point.x >= edge.x
    const sides: Facing[] = horizontal ? ['S', 'N'] : ['E', 'W']
    if (!positive) sides.reverse()
    for (const facing of sides) {
      const mountedEdge: MountedEdge = { axis: edge.axis, x: horizontal ? position : edge.x, y: horizontal ? edge.y : position, facing }
      const cell = mountedFacingCell(mountedEdge)
      const parentId = cell ? topology.roomIdByCell.get(cellKey(cell)) : undefined
      const rotation = rotations.find(value => rotationFacing(value) === facing)!
      const candidate = { ...entity, mountedEdge, parentId: parentId ?? 'r_unassigned', rotation }
      const issues = validateWallPlacement(floor, candidate, topology)
      const result = { entity: candidate, allowed: !blocked(issues), issues, surfaceParentId: null }
      if (result.allowed) return result
      nearest ??= result
    }
  }
  return nearest ?? unavailable(problem('wall_mount_required', '请选择室内实墙安装面', entity, point))
}

/** The point is the floor item's world top-left, tabletop hover cell, or wall item's mounting center. */
export function previewEntityPlacement(
  blueprint: Blueprint, catalogId: string, point: Point, options: EntityPlacementOptions = {},
): EntityPlacementPreview {
  const floor = blueprint.floors[0]
  const current = options.entityId === undefined ? undefined : floor.entities.find(entity => entity.id === options.entityId)
  const entry = getFurniture(catalogId)
  if (!entry || (options.entityId !== undefined && current?.catalogId !== catalogId)) {
    return unavailable(problem('invalid_entity_type', '家具或图鉴类型不存在', current ?? null, point))
  }
  const x = snapGrid(point.x, FINE_WALL_SNAP)
  const y = snapGrid(point.y, FINE_WALL_SNAP)
  if (![x, y].every(Number.isSafeInteger)) return unavailable(problem('invalid_entity_position', '家具位置无效', current ?? null, null))
  const entity: Entity = {
    id: current?.id ?? nextEntityId(blueprint, catalogId), catalogId, name: current?.name ?? entry.defaultName,
    parentId: current?.parentId ?? 'r_unassigned', rotation: options.rotation ?? current?.rotation ?? 0,
    note: current?.note, hidden: current?.hidden,
    ...(current?.petVariant && { petVariant: current.petVariant }),
    customW: current?.customW, customH: current?.customH, customIcon: current?.customIcon,
    customColor: current?.customColor, customTags: current?.customTags,
    ...(entry.allowResize ? options.custom : {}),
  }
  if (entry.placement === 'surface') return previewSurface(floor, entity, point, options.surfaceParentId)
  if (entry.placement === 'wall') return previewMount(floor, entity, point, options)
  const topology = floodFillRooms(floor)
  const parentId = topology.roomIdByCell.get(cellKey({ x, y })) ?? 'r_unassigned'
  const candidate = { ...entity, x, y, parentId }
  return { entity: candidate, allowed: true, issues: validateFloorPlacement(floor, candidate, topology), surfaceParentId: null }
}

function writeEntity(blueprint: Blueprint, candidate: Entity): Blueprint {
  const floor = blueprint.floors[0]
  const prior = floor.entities.find(entity => entity.id === candidate.id)
  if (prior && JSON.stringify(prior) === JSON.stringify(candidate)) return blueprint
  const entities = prior ? floor.entities.map(entity => entity === prior ? candidate : entity) : [...floor.entities, candidate]
  return replaceEditorFloor(blueprint, { ...floor, entities })
}

export function applyEntityPlacement(
  blueprint: Blueprint, catalogId: string, point: Point, options?: EntityPlacementOptions,
): EntityPlacementPreview & { blueprint: Blueprint } {
  const preview = previewEntityPlacement(blueprint, catalogId, point, options)
  return { ...preview, blueprint: preview.allowed && preview.entity ? writeEntity(blueprint, preview.entity) : blueprint }
}

export type EntityAttributes = Partial<Pick<Entity, 'name' | 'note' | 'petVariant'>> & CustomAttributes

export function updateEntityAttributes(
  blueprint: Blueprint, id: string, attributes: EntityAttributes,
): { blueprint: Blueprint; issues: ValidationIssue[] } {
  const current = blueprint.floors[0].entities.find(entity => entity.id === id)
  if (!current) return { blueprint, issues: [] }
  const updated = { ...current, ...attributes }
  if (updated.petVariant === undefined) delete updated.petVariant
  const candidate = writeEntity(blueprint, updated)
  const related = new Set([id, ...previewEraseEntity(candidate.floors[0], id).children.map(child => child.id)])
  const { blockingErrors } = validateBlueprint(candidate)
  return { blueprint: candidate, issues: blockingErrors.filter(issue => issue.targetType === 'entity' && related.has(issue.targetId ?? '')) }
}

export function rotateEntity(blueprint: Blueprint, id: string, dir: 1 | -1 = 1): { blueprint: Blueprint; issues: ValidationIssue[] } {
  const floor = blueprint.floors[0]
  const current = floor.entities.find(entity => entity.id === id)
  const placement = current && getFurniture(current.catalogId)?.placement
  if (!current || !placement) return { blueprint, issues: [] }
  const candidate = { ...current, rotation: nextRotation(current.rotation, dir) }
  const issues = placement === 'surface' ? validateSurfacePlacement(floor, candidate)
    : placement === 'wall' ? validateWallPlacement(floor, candidate) : validateFloorPlacement(floor, candidate)
  return { blueprint: placement !== 'floor' && blocked(issues) ? blueprint : writeEntity(blueprint, candidate), issues }
}

export function previewEraseEntity(floor: Floor, id: string): { entity: Entity | null; children: Entity[] } {
  const entity = floor.entities.find(item => item.id === id) ?? null
  const children = entity && getFurniture(entity.catalogId)?.placement === 'floor'
    ? floor.entities.filter(item => item.parentId === id && getFurniture(item.catalogId)?.placement === 'surface') : []
  return { entity, children }
}

export function eraseEntity(blueprint: Blueprint, id: string, confirmCascade = false): Blueprint {
  const floor = blueprint.floors[0]
  const { entity, children } = previewEraseEntity(floor, id)
  if (!entity || (children.length > 0 && !confirmCascade)) return blueprint
  const removed = new Set([entity, ...children])
  return replaceEditorFloor(blueprint, { ...floor, entities: floor.entities.filter(item => !removed.has(item)) })
}
