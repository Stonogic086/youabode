import { cellKey } from '../../house/geometry.ts'
import type { Blueprint, EdgeKind, Floor, FlooringMaterial, OpeningKind, Placement, Point, Rotation, Segment, WallStyle } from '../../house/types.ts'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { eraseEntity, previewEraseEntity, type EntityPlacementPreview } from '../core/editor-entities.ts'
import { applyOpening, eraseOpening, previewOpeningPlacement, type OpeningPlacementPreview } from '../core/editor-openings.ts'
import { updateRoom } from '../core/editor-rooms.ts'
import type { EditorAction, EditorSelection, EditorTool } from '../core/editor-state.ts'
import { addWall, distanceToWall, eraseWalls, previewEraseWalls, snapWallDrag, type WallSnap } from '../core/editor-walls.ts'
import { hitEntity } from './edit-scene.ts'
import type { RotateHandleDir } from '../canvas/rotate-handles.ts'
import { placeCatalogItem, previewCatalogItem, rotateEntitySelection } from './FurnitureCatalogDrawer.tsx'

export type PaintMaterial = { wallStyle: WallStyle } | { flooring: FlooringMaterial | null }
export interface ToolOpts { edge: EdgeKind; opening: OpeningKind; brush: PaintMaterial | null }
export interface CascadePlan { title: string; message: string; confirm: (cur: Blueprint) => EditorAction }
export interface ToolOutcome { actions?: EditorAction[]; clearBrush?: boolean; placedCatalog?: boolean; warn?: string; error?: string }

type PendingClick = { tool: EditorTool; world: Point; catalogId: string | null }
export type EditDragState =
  | { mode: 'pan'; ptrId: number; down: Point; last: Point; moved: boolean; pending?: PendingClick }
  | { mode: 'rotate'; ptrId: number; id: string; dir: RotateHandleDir }
  | { mode: 'wall'; ptrId: number; down: Point; moved: boolean; start: Point; end: Point }
  | { mode: 'erase'; ptrId: number }
  | { mode: 'move-entity'; ptrId: number; id: string; catalogId: string; placement: Placement; rotation: Rotation; grabOffset: Point; down: Point; moved: boolean }
  | { mode: 'move-opening'; ptrId: number; id: string; openingKind: OpeningKind; span: number; down: Point; moved: boolean }

export function closestSegment<T extends Segment>(items: readonly T[], pt: Point, maxDist = 0.45): T | null {
  let best: { item: T; d: number } | null = null
  for (const item of items) {
    const d = distanceToWall(pt, item)
    if (d <= maxDist && (!best || d < best.d)) best = { item, d }
  }
  return best?.item ?? null
}

export function hitTestEdit(floor: Floor, rooms: readonly FloorplanRoom[], pt: Point) {
  const top = hitEntity(floor, pt, ['surface', 'wall'])
  if (top) return { kind: 'entity' as const, ...top }
  const op = closestSegment(floor.openings, pt)
  if (op) return { kind: 'opening' as const, opening: op }
  const ent = hitEntity(floor, pt, ['floor'])
  if (ent) return { kind: 'entity' as const, ...ent }
  const edge = closestSegment(floor.edges, pt)
  if (edge) return { kind: 'edge' as const, edge }
  const room = roomAt(rooms, pt)
  return room ? { kind: 'room' as const, room } : null
}

function roomAt(rooms: readonly FloorplanRoom[], pt: Point) {
  const key = cellKey({ x: Math.floor(pt.x), y: Math.floor(pt.y) })
  return rooms.find(room => room.cells.some(cell => cellKey(cell) === key))
}

export function resolveEraseTarget(draft: Blueprint, sel: NonNullable<EditorSelection>): { immediate?: EditorAction; cascade?: CascadePlan } {
  const floor = draft.floors[0]
  if (sel.type === 'opening') return { immediate: { type: 'editFloor', floor: eraseOpening(floor, sel.id) } }
  if (sel.type === 'entity') {
    const { entity, children } = previewEraseEntity(floor, sel.id)
    if (!entity) return {}
    return !children.length
      ? { immediate: { type: 'edit', blueprint: eraseEntity(draft, entity.id) } }
      : {
          cascade: {
            title: `确认删除「${entity.name}」？`,
            message: `桌面含 ${children.length} 件摆件（${children.map(c => c.name).join('、')}），删除将一并移除。`,
            confirm: cur => ({ type: 'edit', blueprint: eraseEntity(cur, entity.id, true) }),
          },
        }
  }
  if (sel.type === 'edge') {
    const plan = previewEraseWalls(floor, [sel.id])
    if (!plan.edges.length) return {}
    return !plan.openings.length && !plan.entities.length
      ? { immediate: { type: 'editFloor', floor: eraseWalls(floor, [sel.id]) } }
      : {
          cascade: {
            title: '确认删除墙段？',
            message: `墙段附着 ${plan.openings.length} 个门窗、${plan.entities.length} 件挂墙件，删除将一并移除。`,
            confirm: cur => ({ type: 'editFloor', floor: eraseWalls(cur.floors[0], [sel.id], true) }),
          },
        }
  }
  return {}
}

export function findEraseSelection(floor: Floor, pt: Point): EditorSelection {
  const op = closestSegment(floor.openings, pt)
  if (op) return { type: 'opening', id: op.id }
  const ent = hitEntity(floor, pt, ['surface', 'wall', 'floor'])
  if (ent) return { type: 'entity', id: ent.entity.id }
  const edge = closestSegment(floor.edges, pt)
  return edge ? { type: 'edge', id: edge.id } : null
}

export function computeEditPreviews(
  draft: Blueprint, tool: EditorTool, opts: ToolOpts, d: EditDragState | null, cursorWorld: Point | null,
  snap: WallSnap, space: boolean, activeCat: string | null, rot: Rotation,
): { entityPv: EntityPlacementPreview | null; openingPv: OpeningPlacementPreview | null } {
  if (!cursorWorld) return { entityPv: null, openingPv: null }
  const floor = draft.floors[0]
  const entityPv = d?.mode === 'move-entity' && d.moved
    ? previewCatalogItem(draft, d.catalogId, d.placement === 'floor' ? { x: cursorWorld.x - d.grabOffset.x, y: cursorWorld.y - d.grabOffset.y } : cursorWorld, d.rotation, d.id)
    : activeCat ? previewCatalogItem(draft, activeCat, cursorWorld, rot) : null
  const openingPv = d?.mode === 'move-opening' && d.moved
    ? previewOpeningPlacement(floor, d.openingKind, cursorWorld, { id: d.id, span: d.span, snap })
    : tool === 'opening' && !space && d?.mode !== 'move-entity' ? previewOpeningPlacement(floor, opts.opening, cursorWorld, { snap }) : null
  return { entityPv, openingPv }
}

function select(selection: EditorSelection): ToolOutcome {
  return { actions: [{ type: 'select', selection }] }
}

export function beginCanvasDown(
  draft: Blueprint, tool: EditorTool, rooms: readonly FloorplanRoom[], world: Point, down: Point,
  ptrId: number, catalogId: string | null, hasBrush = false,
): { drag: EditDragState; outcome?: ToolOutcome } {
  const canDragEntity = tool !== 'erase' && !(tool === 'furniture' && catalogId !== null) && !(tool === 'room' && hasBrush)
  if (canDragEntity) {
    const hit = hitTestEdit(draft.floors[0], rooms, world)
    if (hit?.kind === 'entity') {
      const { entity, placement } = hit
      const grabOffset = { x: world.x - (entity.x ?? 0), y: world.y - (entity.y ?? 0) }
      return {
        outcome: select({ type: 'entity', id: entity.id }),
        drag: { mode: 'move-entity', ptrId, id: entity.id, catalogId: entity.catalogId, placement, rotation: entity.rotation, grabOffset, down, moved: false },
      }
    }
    if (tool === 'select' && hit?.kind === 'opening') {
      const { id, kind, span } = hit.opening
      return { outcome: select({ type: 'opening', id }), drag: { mode: 'move-opening', ptrId, id, openingKind: kind, span, down, moved: false } }
    }
  }
  if (tool === 'wall') return { drag: { mode: 'wall', ptrId, start: world, end: world, down, moved: false } }
  return { drag: { mode: 'pan', ptrId, down, last: down, moved: false, pending: { tool, world, catalogId } } }
}

/** Keep the maximum excursion even if the pointer returns to its origin before release. */
export function trackDrag(drag: EditDragState, screen: Point) {
  if (!('down' in drag) || drag.moved) return
  const threshold = drag.mode === 'move-entity' || drag.mode === 'move-opening' ? 4 : 5
  drag.moved = Math.hypot(screen.x - drag.down.x, screen.y - drag.down.y) > threshold
}

export function paintRoom(draft: Blueprint, id: string, material: PaintMaterial): ToolOutcome {
  const { blueprint } = updateRoom(draft, id, material)
  return { actions: [{ type: 'edit', blueprint }, { type: 'select', selection: { type: 'room', id } }], clearBrush: true }
}

function finishClick(draft: Blueprint, rooms: readonly FloorplanRoom[], { tool, world, catalogId }: PendingClick, opts: ToolOpts, snap: WallSnap, rotation: Rotation): ToolOutcome {
  const floor = draft.floors[0]
  if (tool === 'furniture' && catalogId) {
    const result = placeCatalogItem(draft, catalogId, world, rotation)
    return { ...result, placedCatalog: !result.error }
  }
  if (tool === 'room' && opts.brush) {
    const room = roomAt(rooms, world)
    if (room) return paintRoom(draft, room.id, opts.brush)
  }
  const hit = hitTestEdit(floor, rooms, world)
  if (tool === 'opening') {
    const pv = previewOpeningPlacement(floor, opts.opening, world, { snap })
    if (pv.allowed && pv.opening) {
      const result = applyOpening(floor, pv.opening)
      return { actions: [{ type: 'editFloor', floor: result.floor }, { type: 'select', selection: { type: 'opening', id: pv.opening.id } }] }
    }
    if (hit?.kind === 'edge' || hit?.kind === 'opening') return { error: pv.issues[0]?.message }
  }
  if (hit?.kind === 'entity') return select({ type: 'entity', id: hit.entity.id })
  if (hit?.kind === 'room') return select({ type: 'room', id: hit.room.id })
  if (tool === 'select' && hit?.kind === 'edge') return select({ type: 'edge', id: hit.edge.id })
  return tool === 'select' || tool === 'furniture' || tool === 'room' ? select(null) : {}
}

export function commitDragFinish(draft: Blueprint, d: EditDragState, world: Point, rooms: readonly FloorplanRoom[], opts: ToolOpts, snap: WallSnap, rotation: Rotation): ToolOutcome {
  if (d.mode === 'rotate') {
    const result = rotateEntitySelection(draft, d.id, d.dir === 'cw' ? 1 : -1)
    return { actions: result.action ? [result.action] : [], error: result.error }
  }
  if (d.mode === 'pan' && !d.moved && d.pending) return finishClick(draft, rooms, d.pending, opts, snap, rotation)
  if (d.mode === 'wall') {
    if (!d.moved) return finishClick(draft, rooms, { tool: 'wall', world: d.start, catalogId: null }, opts, snap, rotation)
    const seg = snapWallDrag(d.start, world, snap)
    return seg ? { actions: [{ type: 'editFloor', floor: addWall(draft.floors[0], seg, opts.edge) }] } : {}
  }
  if (d.mode === 'move-entity' && d.moved) {
    const point = d.placement === 'floor' ? { x: world.x - d.grabOffset.x, y: world.y - d.grabOffset.y } : world
    return placeCatalogItem(draft, d.catalogId, point, d.rotation, d.id)
  }
  if (d.mode === 'move-opening' && d.moved) {
    const pv = previewOpeningPlacement(draft.floors[0], d.openingKind, world, { id: d.id, span: d.span, snap })
    return pv.allowed && pv.opening ? { actions: [{ type: 'editFloor', floor: applyOpening(draft.floors[0], pv.opening).floor }] }
      : { error: pv.issues[0]?.message ?? '无法移动门窗至此位置' }
  }
  return {}
}
