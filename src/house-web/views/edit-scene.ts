import { withPreviewEntity } from '../../house/modular-groups.ts'
import { getFurniture } from '../../house/catalog.ts'
import type { StructuralHole } from '../../house/flood-fill.ts'
import { entityWorldCells, HOUSE_GRID_SIZE_METERS, segmentEnd } from '../../house/geometry.ts'
import type { EdgeKind, Entity, Floor, Placement, Point, Segment, UnitEdge } from '../../house/types.ts'
import { renderFloorplan, type CornerSafeInset, type FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { prepareHiDpiCanvas } from '../canvas/furniture/registry.ts'
import { type EntityPlacementPreview } from '../core/editor-entities.ts'
import type { OpeningPlacementPreview } from '../core/editor-openings.ts'
import type { EditorState, EditorViewport } from '../core/editor-state.ts'
import { snapGrid, snapWallDrag, type WallSnap } from '../core/editor-walls.ts'
import { LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'
import { drawRotateHandles, type RotateHandleBox, type RotateHandleDir } from '../canvas/rotate-handles.ts'

const px = (vp: EditorViewport, x: number, y: number) => ({ x: x * vp.scale + vp.offset.x, y: y * vp.scale + vp.offset.y })

function cellsBox(cells: readonly Point[]) {
  const xs = cells.map(c => c.x), ys = cells.map(c => c.y)
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 }
}

export function hitEntity(floor: Floor, pt: Point, placements: readonly Placement[]): { entity: Entity; placement: Placement } | null {
  const byId = new Map(floor.entities.map(e => [e.id, e]))
  for (const pl of placements) {
    for (let i = floor.entities.length - 1; i >= 0; i--) {
      const e = floor.entities[i]!
      if (e.hidden || (getFurniture(e.catalogId)?.placement ?? 'floor') !== pl) continue
      const cells = entityWorldCells(e, pl === 'surface' ? byId.get(e.parentId) : undefined)
      if (!cells.length) continue
      const b = cellsBox(cells)
      if (pt.x >= b.x0 && pt.x <= b.x1 && pt.y >= b.y0 && pt.y <= b.y1) return { entity: e, placement: pl }
    }
  }
  return null
}

export function selectionHandleBox({ draft, selection, viewport }: EditorState): RotateHandleBox | null {
  if (selection?.type !== 'entity') return null
  const entities = draft.floors[0].entities
  const entity = entities.find(item => item.id === selection.id)
  if (!entity || entity.hidden || getFurniture(entity.catalogId)?.placement === 'wall') return null
  const cells = entityWorldCells(entity, entities.find(parent => parent.id === entity.parentId))
  if (!cells.length) return null
  const { x0, y0, x1, y1 } = cellsBox(cells)
  return { ...px(viewport, x0, y0), w: (x1 - x0) * viewport.scale, h: (y1 - y0) * viewport.scale }
}

function drawBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, stroke: string, fill?: string, dashed = false) {
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, 4)
  if (fill) { ctx.fillStyle = fill; ctx.fill() }
  if (dashed) ctx.setLineDash([4, 3])
  ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke(); ctx.restore()
}

function drawSegBox(ctx: CanvasRenderingContext2D, vp: EditorViewport, seg: Segment, stroke: string, fill?: string, dashed = false) {
  const end = segmentEnd(seg), p0 = px(vp, seg.x, seg.y), p1 = px(vp, end.x, end.y), pad = Math.max(4, vp.scale * 0.14)
  drawBox(ctx, Math.min(p0.x, p1.x) - pad, Math.min(p0.y, p1.y) - pad, Math.abs(p1.x - p0.x) + pad * 2, Math.abs(p1.y - p0.y) + pad * 2, stroke, fill, dashed)
}

function drawModularLinks(ctx: CanvasRenderingContext2D, groups: readonly { links: readonly UnitEdge[] }[], vp: EditorViewport) {
  if (!groups.length) return
  ctx.save(); ctx.beginPath()
  for (const group of groups) for (const edge of group.links) {
    const p = px(vp, edge.x, edge.y)
    if (edge.axis === 'h') {
      ctx.moveTo(p.x + 2, p.y); ctx.lineTo(p.x + vp.scale - 2, p.y)
    } else {
      ctx.moveTo(p.x, p.y + 2); ctx.lineTo(p.x, p.y + vp.scale - 2)
    }
  }
  ctx.setLineDash([4, 3]); ctx.lineWidth = 2.2; ctx.strokeStyle = LIGHT_PAPER_TOKENS.previewOk; ctx.stroke(); ctx.restore()
}

export function renderEditScene(
  canvas: HTMLCanvasElement, size: { width: number; height: number }, state: EditorState, rooms: readonly FloorplanRoom[],
  cursorWorld: Point | null, entityPv: EntityPlacementPreview | null, openingPv: OpeningPlacementPreview | null,
  wallDrag: { start: Point; end: Point } | null, snap: WallSnap, edgeKind: EdgeKind,
  handles: RotateHandleBox | null, hovered: RotateHandleDir | null,
  cornerInset?: CornerSafeInset,
  structuralHoles?: readonly StructuralHole[],
) {
  const ctx = prepareHiDpiCanvas(canvas, size.width, size.height)
  if (!ctx) return
  const floor = state.draft.floors[0], t = LIGHT_PAPER_TOKENS, vp = state.viewport, g = entityPv?.entity
  const item = g ? getFurniture(g.catalogId) : undefined
  const parent = g && item?.placement === 'surface' ? floor.entities.find(x => x.id === g.parentId) : undefined
  const ghostCells = g ? entityWorldCells(g, parent) : []
  const preview = !entityPv ? null : ghostCells.length
    ? { cells: ghostCells, valid: entityPv.allowed && !entityPv.issues.some(i => i.severity === 'blocking') }
    : !g && cursorWorld ? { cells: [{ x: Math.floor(cursorWorld.x), y: Math.floor(cursorWorld.y) }], valid: false } : null
  const invalidIds = new Set(state.validation.blockingErrors.filter(i => i.targetType === 'entity' && i.targetId).map(i => i.targetId!))

  if (g) {
    invalidIds.delete(g.id)
    if (!preview?.valid) invalidIds.add(g.id)
  }
  const displayFloor = g ? { ...floor, entities: withPreviewEntity(floor.entities, g) } : floor
  const groups = renderFloorplan(ctx, {
    mode: 'edit', tokens: t, floor: displayFloor, previewEntityId: g?.id, rooms, structuralHoles, viewport: vp, width: size.width, height: size.height, cornerInset,
    selectedIds: state.selection?.type === 'entity' ? new Set([state.selection.id]) : undefined, invalidIds, preview,
  })
  const sel = state.selection
  if (sel?.type === 'edge' || sel?.type === 'opening') {
    const seg = sel.type === 'edge' ? floor.edges.find(e => e.id === sel.id) : floor.openings.find(o => o.id === sel.id)
    if (seg) drawSegBox(ctx, vp, seg, t.selection, t.selectionFill, true)
  } else if (sel?.type === 'room') {
    const room = rooms.find(r => r.id === sel.id)
    if (room?.cells.length) {
      ctx.save(); ctx.beginPath()
      for (const c of room.cells) { const p = px(vp, c.x, c.y); ctx.rect(p.x, p.y, vp.scale, vp.scale) }
      ctx.fillStyle = t.selectionFill; ctx.fill(); ctx.restore()
    }
  }
  drawModularLinks(ctx, groups, vp)
  if (entityPv?.allowed && entityPv.surfaceParentId) {
    const sp = floor.entities.find(e => e.id === entityPv.surfaceParentId), sc = sp ? entityWorldCells(sp) : []
    if (sc.length) {
      const b = cellsBox(sc), p = px(vp, b.x0, b.y0)
      drawBox(ctx, p.x, p.y, (b.x1 - b.x0) * vp.scale, (b.y1 - b.y0) * vp.scale, t.previewOk, t.previewOkFill)
    }
  }
  if (openingPv?.opening) drawSegBox(ctx, vp, openingPv.opening, openingPv.allowed ? t.previewOk : t.previewBad, openingPv.allowed ? t.previewOkFill : t.previewBadFill)
  if (handles) drawRotateHandles(ctx, handles, t, hovered)
  if (!wallDrag) return
  const seg = snapWallDrag(wallDrag.start, wallDrag.end, snap)
  if (!seg) {
    const p = px(vp, snapGrid(wallDrag.start.x, snap), snapGrid(wallDrag.start.y, snap))
    ctx.save(); ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fillStyle = t.selection; ctx.fill(); ctx.restore(); return
  }
  const end = segmentEnd(seg), p0 = px(vp, seg.x, seg.y), p1 = px(vp, end.x, end.y)
  ctx.save(); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y)
  ctx.setLineDash(edgeKind === 'virtual_divider' || edgeKind === 'railing' ? [6, 4] : [])
  ctx.lineWidth = edgeKind === 'solid_wall' ? Math.max(4, vp.scale * 0.2) : 2.5
  ctx.strokeStyle = t.selection; ctx.stroke(); ctx.setLineDash([])
  const lbl = `${(seg.span * HOUSE_GRID_SIZE_METERS).toFixed(1)}m`, mx = (p0.x + p1.x) / 2, my = (p0.y + p1.y) / 2 - 14
  ctx.font = '600 12px sans-serif'
  const w = ctx.measureText(lbl).width + 14
  drawBox(ctx, mx - w / 2, my - 11, w, 22, t.bubbleStroke, t.bubbleFill)
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = t.bubbleInk; ctx.fillText(lbl, mx, my); ctx.restore()
}
