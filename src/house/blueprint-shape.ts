import { z } from 'zod'
import { HOUSE_CATALOG } from './catalog.js'
import { HOUSE_GRID_SIZE_METERS, HOUSE_MAJOR_GRID_METERS, HOUSE_MAX_GRIDS, isRotation } from './geometry.js'
import { HOUSE_SCHEMA_VERSION } from './types.js'
import type { Blueprint, Entity, Rotation, ValidationIssue } from './types.js'

const id = z.string().regex(/^(?!constructor$|prototype$|__proto__$)[A-Za-z0-9][A-Za-z0-9_-]*$/u)
const integer = z.number().int()
const positive = integer.min(1)
const coordinate = integer.min(Number.MIN_SAFE_INTEGER + HOUSE_MAX_GRIDS + 2).max(Number.MAX_SAFE_INTEGER - HOUSE_MAX_GRIDS - 2)
const span = positive.max(HOUSE_MAX_GRIDS)
const point = z.object({ x: coordinate, y: coordinate })
const axis = z.enum(['h', 'v'])
const segment = { ...point.shape, axis, span }
const wallStyle = z.custom<keyof typeof HOUSE_CATALOG.wallStyles>(value =>
  typeof value === 'string' && Object.hasOwn(HOUSE_CATALOG.wallStyles, value))
const roomType = z.custom<keyof typeof HOUSE_CATALOG.roomTypes>(value =>
  typeof value === 'string' && Object.hasOwn(HOUSE_CATALOG.roomTypes, value))
const flooring = z.custom<keyof typeof HOUSE_CATALOG.flooringMaterials>(value =>
  typeof value === 'string' && Object.hasOwn(HOUSE_CATALOG.flooringMaterials, value))
const edgeKind = z.custom<keyof typeof HOUSE_CATALOG.edges>(value =>
  typeof value === 'string' && Object.hasOwn(HOUSE_CATALOG.edges, value))
const openingKind = z.custom<keyof typeof HOUSE_CATALOG.openings>(value =>
  typeof value === 'string' && Object.hasOwn(HOUSE_CATALOG.openings, value))

const roomSchema = z.object({
  id, seedCell: point, type: roomType, name: z.string(), note: z.string().optional(),
  wallStyle: wallStyle.optional(), wallOverrides: z.record(id, wallStyle).optional(),
})

const entitySchema = z.object({
  id, catalogId: id, name: z.string(), parentId: id, note: z.string().optional(), hidden: z.boolean().optional(),
  rotation: z.custom<Rotation>(isRotation), x: coordinate.optional(), y: coordinate.optional(),
  localX: coordinate.optional(), localY: coordinate.optional(),
  mountedEdge: z.object({ ...point.shape, axis, facing: z.enum(['N', 'S', 'E', 'W']) }).optional(),
  petVariant: z.enum(['cat', 'dog']).optional(),
  customW: integer.optional(), customH: integer.optional(),
  customIcon: z.string().optional(), customColor: z.string().optional(), customTags: z.array(z.string()).optional(),
}) satisfies z.ZodType<Entity>

const floorSchema = z.object({
  level: z.literal(1),
  edges: z.array(z.object({ id, ...segment, kind: edgeKind })),
  openings: z.array(z.object({ id, ...segment, kind: openingKind })),
  roomSeeds: z.array(roomSchema),
  flooring: z.array(z.object({ roomId: id, material: flooring })),
  entities: z.array(entitySchema),
  idHighWaterMarks: z.object({
    room: integer.min(0).optional(), edge: integer.min(0).optional(), opening: integer.min(0).optional(),
  }).optional(),
})

const blueprintSchema = z.object({
  schemaVersion: z.literal(HOUSE_SCHEMA_VERSION),
  blueprintId: id,
  revision: integer.min(0),
  meta: z.object({
    houseName: z.string(), gridSizeMeters: z.literal(HOUSE_GRID_SIZE_METERS),
    visualMajorGridMeters: z.literal(HOUSE_MAJOR_GRID_METERS),
    canvasMaxGrids: z.object({ w: span, h: span }), northDirection: z.literal('N'),
    updatedAt: z.iso.datetime({ offset: true }),
    entityIdHighWaterMarks: z.record(id, integer.min(0)).optional(),
  }),
  _reservedFloorsNote: z.string(),
  floors: z.tuple([floorSchema]),
}) satisfies z.ZodType<Blueprint>

export const RESERVED_FLOORS_NOTE = 'RESERVED: 预留多楼层扩展结构，v1仅使用floors[0]，严禁审查工具作为死代码重构或删除'

export function parseBlueprintShape(value: unknown) {
  return blueprintSchema.safeParse(value)
}

const layerTypes = {
  edges: 'edge', openings: 'opening', entities: 'entity', roomSeeds: 'room', flooring: 'room',
} as const

function readField(input: unknown, field: PropertyKey): unknown {
  return input !== null && typeof input === 'object' && Object.hasOwn(input, field)
    ? (input as Record<PropertyKey, unknown>)[field] : undefined
}

export function invalidShapeIssues(input: unknown, error: z.ZodError): ValidationIssue[] {
  return error.issues.map(({ path }) => {
    const layer = path[2] as keyof typeof layerTypes
    const entry = path[0] === 'floors' ? readField(readField(readField(readField(input, 'floors'), 0), layer), path[3] ?? '') : undefined
    const id = readField(entry, 'id') ?? readField(entry, 'roomId')
    const focus = readField(entry, 'seedCell') ?? readField(entry, 'mountedEdge') ?? entry
    const x = readField(focus, 'x')
    const y = readField(focus, 'y')
    return {
      code: 'invalid_blueprint_shape', severity: 'blocking', message: `图纸字段格式无效：${path.map(String).join('.') || 'blueprint'}`,
      targetType: Object.hasOwn(layerTypes, layer) ? layerTypes[layer] : 'house',
      targetId: typeof id === 'string' ? id : null,
      focusCell: typeof x === 'number' && typeof y === 'number' && Number.isSafeInteger(x) && Number.isSafeInteger(y) ? { x, y } : null,
    }
  })
}
