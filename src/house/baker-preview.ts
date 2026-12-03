import { bakeFurnitureViews } from './baker-furniture-views.js'
import { roomFeatures } from './baker-l2-items.js'
import { bakeRoomView, outlineMetrics } from './baker-l2-render.js'
import { buildTopology } from './baker-l2-topology.js'
import { roomOpaque } from './baker-l2-visibility.js'
import { buildEntityIndex, buildItems } from './baker-prepass.js'
import { createScene } from './baker-scene.js'
import { buildWalkable, defaultEntries, type Entry } from './baker-walkable.js'
import { getFurniture } from './catalog.js'
import { floodFillRooms } from './flood-fill.js'
import { cellKey, entityWorldCells, normalizeBlueprintCoords } from './geometry.js'
import type { Blueprint } from './types.js'

function prepareRoom(draft: Blueprint, roomId: string) {
  const normalized = normalizeBlueprintCoords(draft), floor = normalized.floors[0]
  const flood = floodFillRooms(floor)
  if (!flood.roomCells[roomId]?.length) return null
  const scene = createScene(normalized, flood.roomCells), room = scene.roomById.get(roomId)!
  const entities = new Map(floor.entities.map(entity => [entity.id, entity]))
  // A draft can retain the last parent ID while a piece is dragged or a room is opened up.
  const indoor = floor.entities.filter(entity => {
    const parent = getFurniture(entity.catalogId)?.placement === 'surface' ? entities.get(entity.parentId) : undefined
    const cells = entityWorldCells(entity, parent)
    return cells.length && cells.every(cell => flood.roomIdByCell.get(cellKey(cell)) === (parent?.parentId ?? entity.parentId))
  })
  const items = buildItems(indoor, scene), walk = buildWalkable(scene, items.occupied, { allowMissingMain: true })
  const geometry = buildTopology(scene, room), opaque = roomOpaque(scene, geometry)
  const index = buildEntityIndex({ rooms: [room] }, walk, items, new Map([[roomId, opaque]]))
  const features = roomFeatures(scene, room, walk)
  return { scene, room, walk, geometry, opaque, items, index, features }
}

type RoomContext = NonNullable<ReturnType<typeof prepareRoom>>
function entryText(ctx: RoomContext, entry: Entry | null, metrics = outlineMetrics(ctx.geometry)) {
  const { scene, room, walk, geometry, opaque, items, index, features } = ctx
  return bakeRoomView(scene, room, walk, geometry, opaque, items, index, features, entry, metrics)
}

export function bakeDraftRoomPreview(draft: Blueprint, roomId: string) {
  const ctx = prepareRoom(draft, roomId)
  if (!ctx) return null
  const { scene, walk, features } = ctx
  const entries = walk.entries.get(roomId)!, metrics = outlineMetrics(ctx.geometry)
  return {
    kind: 'room' as const,
    defaultEntryDoor: defaultEntries(scene, walk).defaultEntryDoor[roomId] ?? null,
    views: (entries.length ? entries : [null]).map(entry => ({
      id: entry?.id ?? null,
      label: features.find(feature => feature.id === entry?.id)?.name ?? '默认视角',
      text: entryText(ctx, entry, metrics),
    })),
  }
}

export function bakeDraftEntityPreview(draft: Blueprint, entityId: string) {
  const entities = draft.floors[0].entities, entity = entities.find(item => item.id === entityId)
  if (!entity || entity.hidden) return null
  const roomId = getFurniture(entity.catalogId)?.placement === 'surface'
    ? entities.find(parent => parent.id === entity.parentId)?.parentId : entity.parentId
  const ctx = roomId && prepareRoom(draft, roomId)
  if (!ctx) return null
  const { room, scene, walk, index, items, features, geometry, opaque } = ctx
  const target = index.entityIndex[entityId]
  if (!target) return null
  const { targetAnchorId, displayName, role } = target
  const anchor = targetAnchorId && index.anchorNames[targetAnchorId]
  let text: string, owner: string | null = null
  if (targetAnchorId && anchor) {
    text = bakeFurnitureViews(room, index.anchorsByRoom.get(room.id)!, items.visible.get(room.id)!,
      features, geometry, opaque, targetAnchorId)[targetAnchorId]!
    if (role !== 'anchor' && role !== 'group_member') owner = anchor
  } else {
    const id = defaultEntries(scene, walk).defaultEntryDoor[room.id]
    text = entryText(ctx, walk.entries.get(room.id)!.find(entry => entry.id === id) ?? null)
    owner = room.name
  }
  const named = role === 'group_member' && targetAnchorId ? index.entityIndex[targetAnchorId]! : target
  return { kind: 'entity' as const, roomName: room.name, disambiguatedName: displayName === named.rawName ? null : displayName, targetAnchorId, owner, text }
}
