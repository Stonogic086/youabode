import { getFurniture } from '../src/house/catalog.js'
import { cellKey, adjacentCells, edgeBetween, neighbors4, unitEdgeKey } from '../src/house/geometry.js'
import { createEmptyBlueprint } from '../src/house/templates.js'
import type { Blueprint, Edge, EdgeAxis, Entity, Opening, Point, RoomSeed, Rotation } from '../src/house/types.js'

export const TEST_TIME = '2026-12-01T00:00:00.000Z'
export const room = (id: string, name: string, x: number, y: number, type: RoomSeed['type'] = 'other',
  wallStyle: RoomSeed['wallStyle'] = 'white'): RoomSeed => ({ id, name, seedCell: { x, y }, type, wallStyle })
export const main = (axis: EdgeAxis, x: number, y: number, span = 1): Opening => opening('op_main', 'main_entrance', axis, x, y, span)
export const opening = (id: string, kind: Opening['kind'], axis: EdgeAxis, x: number, y: number, span = 1): Opening =>
  ({ id, kind, axis, x, y, span })
export const wall = (id: string, axis: EdgeAxis, x: number, y: number, span: number, kind: Edge['kind'] = 'solid_wall'): Edge =>
  ({ id, axis, x, y, span, kind })
export const floorItem = (id: string, catalogId: string, parentId: string, x: number, y: number, rotation: Rotation = 0,
  extra: Partial<Entity> = {}): Entity => ({ id, catalogId, parentId, x, y, rotation, name: getFurniture(catalogId)!.defaultName, ...extra })
export const custom = (id: string, parentId: string, x: number, y: number, w: number, h: number, name: string,
  extra: Partial<Entity> = {}): Entity => floorItem(id, 'custom_object', parentId, x, y, 0, { name, customW: w, customH: h, ...extra })

export function rectangle(w: number, h: number, x = 0, y = 0): Point[] {
  return Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }))
}

export interface Region { seed?: RoomSeed; cells: Point[] }
export function fixture(regions: Region[], openings: Opening[], entities: Entity[] = [], extra: Edge[] = [],
  edgeType: (a: string | undefined, b: string | undefined) => Edge['kind'] = () => 'solid_wall'): Blueprint {
  const byCell = new Map(regions.flatMap((region, i) => region.cells.map(p => [cellKey(p), { i, id: region.seed?.id }] as const)))
  const units = new Map<string, Edge>()
  for (const [i, region] of regions.entries()) for (const cell of region.cells) for (const neighbor of neighbors4(cell)) {
    const other = byCell.get(cellKey(neighbor))
    if (other?.i === i) continue
    const edge = edgeBetween(cell, neighbor), key = unitEdgeKey(edge)
    if (units.has(key)) continue
    const [a, b] = adjacentCells(edge).map(p => byCell.get(cellKey(p))?.id)
    units.set(key, { ...edge, id: `e_${units.size}`, span: 1, kind: edgeType(a, b) })
  }
  const unitList = [...units.values()].sort((a, b) => (a.axis < b.axis ? -1 : a.axis === b.axis ? 0 : 1) ||
    (a.axis === 'h' ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y))
  const edges: Edge[] = []
  for (const edge of unitList) {
    const last = edges.at(-1)
    if (last?.axis === edge.axis && last.kind === edge.kind && (edge.axis === 'h' ?
      last.y === edge.y && last.x + last.span === edge.x : last.x === edge.x && last.y + last.span === edge.y)) last.span++
    else edges.push(edge)
  }
  const blueprint = createEmptyBlueprint(TEST_TIME)
  blueprint.floors[0] = { level: 1, edges: [...edges, ...extra], openings, entities, flooring: [], roomSeeds: regions.flatMap(r => r.seed ?? []) }
  return blueprint
}
