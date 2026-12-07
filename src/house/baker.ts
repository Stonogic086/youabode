import { floodFillRooms } from './flood-fill.js'
import { normalizeBlueprintCoords } from './geometry.js'
import { DEFAULT_WALL_STYLE } from './catalog.js'
import { HOUSE_SCHEMA_VERSION, type BakedHouse, type Blueprint, type ValidationResult } from './types.js'
import { invalidShapeIssues, parseBlueprintShape } from './blueprint-shape.js'
import { sanitizePromptText, validateParsedBlueprint } from './validator.js'
import { formatLocalIso } from './house-time.js'
import { cellKey, compareId, DELTAS, stepEdge } from './baker-grid.js'
import { buildDiffFingerprint } from './baker-diff.js'
import { bakeFurnitureViews } from './baker-furniture-views.js'
import { bakeL1 } from './baker-l1.js'
import { roomFeatures } from './baker-l2-items.js'
import { bakeRoomView, outlineMetrics } from './baker-l2-render.js'
import { buildTopology } from './baker-l2-topology.js'
import { roomOpaque } from './baker-l2-visibility.js'
import { buildEntityIndex, buildItems } from './baker-prepass.js'
import { createScene } from './baker-scene.js'
import { bakePaths, buildWalkable, DEFAULT_ENTRY, defaultCell, otherRoom, searchGrid, viewKey } from './baker-walkable.js'

export { computeHouseDiff } from './baker-diff.js'

/** Reports the blueprint validation issues that prevented baking. */
export class HouseBakeError extends Error {
  constructor(public readonly validation: ValidationResult) {
    super(validation.blockingErrors.map(issue => issue.message).join('；'))
    this.name = 'HouseBakeError'
  }
}

/** Compile once at publish time. The normalized input is never mutated. */
export function bakeHouse(blueprint: Blueprint, bakedAt = formatLocalIso(Date.now())): BakedHouse {
  const shape = parseBlueprintShape(blueprint)
  if (!shape.success) throw new HouseBakeError({ ok: false, blockingErrors: invalidShapeIssues(blueprint, shape.error), warnings: [] })
  const normalized = normalizeBlueprintCoords(shape.data), floor = normalized.floors[0]
  const topology = floodFillRooms(floor), validation = validateParsedBlueprint(normalized, topology)
  if (!validation.ok) throw new HouseBakeError(validation)
  const scene = createScene(normalized, topology.roomCells)
  const items = buildItems(floor.entities, scene), walk = buildWalkable(scene, items.occupied)
  const geometries = new Map(scene.rooms.map(room => [room.id, buildTopology(scene, room)]))
  const opaque = new Map(scene.rooms.map(room => [room.id, roomOpaque(scene, geometries.get(room.id)!)]))
  const { anchorsByRoom, entryItems, ...index } = buildEntityIndex(scene, walk, items, opaque)
  const paths = bakePaths(scene, walk)
  const roomViews: BakedHouse['roomViews'] = Object.create(null)
  const blockedAnchors: BakedHouse['blockedAnchors'] = Object.create(null)
  const rooms: BakedHouse['rooms'] = Object.create(null)
  const furnitureViews: BakedHouse['furnitureViews'] = Object.create(null)
  for (const room of scene.rooms) {
    rooms[room.id] = { name: room.name, type: room.type,
      adjacentRoomIds: [...new Set(walk.adjacent.get(room.id)!.map(link => otherRoom(link, room.id)))].sort(compareId) }
    const entries = walk.entries.get(room.id)!, anchors = anchorsByRoom.get(room.id)!
    const geometry = geometries.get(room.id)!, obstruction = opaque.get(room.id)!, metrics = outlineMetrics(geometry)
    const features = roomFeatures(scene, room, walk)
    const views = roomViews[room.id] = Object.create(null) as Record<string, string>
    const blocked = blockedAnchors[room.id] = Object.create(null) as Record<string, string[]>
    for (const entry of entries.length ? entries : [null]) {
      const starts = entry?.startCells ?? [defaultCell(room, walk.walkable)]
      const reach = anchors.length ? searchGrid(scene, walk, starts, room).distance : null
      blocked[entry?.id ?? DEFAULT_ENTRY] = anchors.filter(item => !item.keys.some(key => DELTAS.some((delta, direction) =>
        (reach![key + delta] ?? -1) >= 0 && !scene.partition[stepEdge(key, direction)]))).map(item => item.id)
      views[viewKey(entry?.id ?? null)] = bakeRoomView(scene, room, walk, geometry, obstruction, items,
        { ...index, anchorsByRoom, entryItems }, features, entry, metrics)
    }
    Object.assign(furnitureViews, bakeFurnitureViews(room, anchors, items.visible.get(room.id)!, features, geometry, obstruction))
  }
  const houseName = sanitizePromptText(normalized.meta.houseName)
  const indoor = new Set(topology.regions.flatMap(region => region.cells.map(cellKey)))
  const lightwellCells = new Set(
    topology.structuralHoles.filter(hole => hole.kind === 'lightwell').flatMap(hole => hole.cells.map(cellKey)),
  )
  const l1StaticPrompt = bakeL1(houseName, scene, walk, items,
    { ...index, anchorsByRoom, entryItems }, paths.shortestPathEntryMatrix, indoor, lightwellCells)
  const diffFingerprint = buildDiffFingerprint(houseName, scene, walk, { ...index, ...paths, blockedAnchors })
  return { schemaVersion: HOUSE_SCHEMA_VERSION, sourceBlueprintId: normalized.blueprintId, sourceRevision: normalized.revision, bakedAt,
    mainEntranceRoomId: walk.main.roomId, l1StaticPrompt, rooms, roomCells: topology.roomCells,
    ...paths, blockedAnchors, ...index, roomViews, furnitureViews, diffFingerprint }
}
