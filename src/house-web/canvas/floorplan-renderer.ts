import { getFurniture, HOUSE_CATALOG } from '../../house/catalog.ts'
import { floodFillRooms, type StructuralHole, type StructuralHoleKind } from '../../house/flood-fill.ts'
import { cellKey, entityWorldCells } from '../../house/geometry.ts'
import { DEFAULT_HOUSE_AGENT_NAME } from '../../house/house-text.ts'
import { resolveFloorModularGroups } from '../../house/modular-groups.ts'
import type { Floor, FlooringMaterial, Point, Rotation, RoomType, WallStyle } from '../../house/types.ts'
import type { EditorViewport } from '../core/editor-viewport.ts'
import type { CanvasThemeTokens } from '../design/theme-tokens.ts'
import { drawEdges, drawOpening, drawRooms, drawStructuralHoleLabels, drawStructuralHoles, toScreen } from './floorplan-structure.ts'
import type { Ctx, FloorplanScene } from './floorplan-structure.ts'
import { drawFurnitureLabel } from './furniture/types.ts'
import { renderFurnitureItem } from './furniture/registry.ts'

export type FloorplanMode = 'live' | 'edit' | 'mini' | 'l3-export'
export type AgentRingState = 'awake' | 'sleep' | 'dnd' | 'waking'

export interface FloorplanRoom {
  id: string; name: string; type: RoomType; cells: readonly Point[]
  wallStyle: WallStyle; wallOverrides?: Readonly<Record<string, WallStyle>>; flooring: FlooringMaterial | null
}
export interface FloorplanAgent {
  /** Cell coordinates of the avatar centre (fractional allowed). */
  at: Point; initial: string; name?: string; avatar?: CanvasImageSource | null; activity?: string | null; state: AgentRingState
}
export interface CornerSafeInset {
  top?: number
  left?: number
  right?: number
}
export interface RenderFloorplanParams {
  mode: FloorplanMode
  tokens: CanvasThemeTokens
  floor: Floor
  rooms: readonly FloorplanRoom[]
  structuralHoles?: readonly StructuralHole[]
  viewport: EditorViewport
  /** Canvas size in CSS px (context is expected to be pre-scaled for DPR). */
  width: number
  height: number
  selectedIds?: ReadonlySet<string>
  invalidIds?: ReadonlySet<string>
  previewEntityId?: string
  preview?: { cells: readonly Point[]; valid: boolean } | null
  agent?: FloorplanAgent | null
  /** Animation clock for the wake breathing ring. */
  timeMs?: number
  /** Draw the fixed north arrow + scale square (default true; swatch boards turn it off). */
  cornerMarks?: boolean
  /** Safe-area inset in CSS px for interactive corner marks (`live` / `edit`). */
  cornerInset?: CornerSafeInset
}

const FONT = '"PingFang SC", "Noto Sans SC", system-ui, sans-serif'
const ROT_BY_FACING = { S: 0, W: 90, N: 180, E: 270 } as const satisfies Record<string, Rotation>

/** Join a blueprint floor with baked/flood-filled room cells into renderable rooms. */
export function buildFloorplanRooms(
  floor: Floor,
  roomCells: Readonly<Record<string, readonly Point[]>>,
  structuralHoleByCell?: ReadonlyMap<string, StructuralHoleKind>,
): FloorplanRoom[] {
  const holeByCell = structuralHoleByCell ?? floodFillRooms(floor).structuralHoleByCell
  return floor.roomSeeds
    .filter(seed => !holeByCell.has(cellKey(seed.seedCell)))
    .map(seed => ({
      id: seed.id, name: seed.name, type: seed.type, cells: roomCells[seed.id] ?? [],
      wallStyle: seed.wallStyle ?? 'white', wallOverrides: seed.wallOverrides,
      flooring: floor.flooring.find(entry => entry.roomId === seed.id)?.material ?? null,
    }))
}

export function indexFloorplanRooms(rooms: readonly FloorplanRoom[]) {
  const roomByCell = new Map<string, FloorplanRoom>()
  for (const room of rooms) for (const cell of room.cells) roomByCell.set(cellKey(cell), room)
  return roomByCell
}

/** One pure renderer for live / edit / mini / l3-export. */
export function renderFloorplan(ctx: Ctx, params: RenderFloorplanParams) {
  const roomByCell = indexFloorplanRooms(params.rooms)
  const structuralHoles = params.structuralHoles ?? floodFillRooms(params.floor).structuralHoles
  const sc: FloorplanScene = { p: params, t: params.tokens, s: params.viewport.scale, ox: params.viewport.offset.x, oy: params.viewport.offset.y, roomByCell }
  ctx.save()
  ctx.fillStyle = sc.t.canvasBg
  ctx.fillRect(0, 0, params.width, params.height)
  if (sc.t.showGrid && params.mode !== 'l3-export') drawGrid(ctx, sc)
  drawRooms(ctx, sc)
  drawStructuralHoles(ctx, sc, structuralHoles)
  drawEdges(ctx, sc)
  for (const opening of params.floor.openings) drawOpening(ctx, sc, opening)
  drawRoomLabels(ctx, sc)
  drawStructuralHoleLabels(ctx, sc, structuralHoles, FONT)
  const groups = drawFurniture(ctx, sc)
  drawOverlays(ctx, sc)
  drawCornerMarks(ctx, sc)
  ctx.restore()
  return groups
}

// ① Grid: 1m solid + 0.5m dashed ────────────────────────────
function drawGrid(ctx: Ctx, sc: FloorplanScene): void {
  const { width, height, mode } = sc.p
  const x0 = Math.floor(-sc.ox / sc.s); const x1 = Math.ceil((width - sc.ox) / sc.s)
  const y0 = Math.floor(-sc.oy / sc.s); const y1 = Math.ceil((height - sc.oy) / sc.s)
  for (const major of [false, true]) {
    if (!major && mode === 'mini') continue
    ctx.beginPath()
    for (let x = x0; x <= x1; x++) if ((x % 2 === 0) === major) { const X = Math.round(x * sc.s + sc.ox) + 0.5; ctx.moveTo(X, 0); ctx.lineTo(X, height) }
    for (let y = y0; y <= y1; y++) if ((y % 2 === 0) === major) { const Y = Math.round(y * sc.s + sc.oy) + 0.5; ctx.moveTo(0, Y); ctx.lineTo(width, Y) }
    ctx.setLineDash(major ? [] : [2, 3])
    ctx.lineWidth = 1
    ctx.strokeStyle = major ? sc.t.gridMajor : sc.t.gridMinor
    ctx.stroke()
  }
  ctx.setLineDash([])
}

function drawRoomLabels(ctx: Ctx, sc: FloorplanScene): void {
  if (sc.p.mode === 'mini') return
  const occupied = new Set<string>()
  for (const e of sc.p.floor.entities) if (getFurniture(e.catalogId)?.placement === 'floor') for (const c of entityWorldCells(e)) occupied.add(cellKey(c))
  const size = Math.round(Math.max(11, Math.min(15, sc.s * 0.42)))
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  for (const room of sc.p.rooms) {
    if (!room.cells.length) continue
    const cx = room.cells.reduce((t, c) => t + c.x, 0) / room.cells.length
    const cy = room.cells.reduce((t, c) => t + c.y, 0) / room.cells.length
    const score = (c: Point) => (occupied.has(cellKey(c)) ? 1e4 : 0) + (c.x - cx) ** 2 + (c.y - cy) ** 2
    const best = room.cells.reduce((b, c) => (score(c) < score(b) ? c : b))
    const p = toScreen(sc, { x: best.x + 0.5, y: best.y + 0.5 })
    const sub = sc.p.mode === 'l3-export' && room.wallStyle !== 'white' ? ` (${HOUSE_CATALOG.wallStyles[room.wallStyle].label})` : ''
    ctx.font = `600 ${size}px ${FONT}`
    ctx.lineWidth = 4; ctx.strokeStyle = sc.t.labelHalo; ctx.strokeText(room.name + sub, p.x, p.y)
    ctx.fillStyle = sc.t.roomLabel; ctx.fillText(room.name + sub, p.x, p.y)
  }
}

// ④ Furniture: floor → wall → surface ────────────────────────
function drawFurniture(ctx: Ctx, sc: FloorplanScene) {
  const { floor, mode, selectedIds, invalidIds } = sc.p
  const { groups, groupByEntityId, absorbedSurfaceIds } = resolveFloorModularGroups(floor, sc.roomByCell)
  const byId = new Map(floor.entities.map(e => [e.id, e]))
  const showLabel = (mode === 'edit' || mode === 'l3-export') && sc.s >= 18
  for (const placement of ['floor', 'wall', 'surface'] as const) {
    for (const e of floor.entities) {
      const item = getFurniture(e.catalogId)
      if (e.hidden || (item?.placement ?? 'floor') !== placement) continue
      const parent = placement === 'surface' ? byId.get(e.parentId) : undefined
      const cells = entityWorldCells(e, parent)
      if (!cells.length) continue
      const rotation = placement === 'wall' && e.mountedEdge ? ROT_BY_FACING[e.mountedEdge.facing]
        : placement === 'surface' && parent ? (((e.rotation + parent.rotation) % 360) as Rotation) : e.rotation
      const tl = toScreen(sc, { x: Math.min(...cells.map(c => c.x)), y: Math.min(...cells.map(c => c.y)) })
      const selected = selectedIds?.has(e.id) ?? false
      const isPreview = e.id === sc.p.previewEntityId
      if (isPreview) { ctx.save(); ctx.globalAlpha = 0.72 }
      renderFurnitureItem(ctx, e, item, sc.t, {
        x: tl.x, y: tl.y, cellPx: sc.s, rotation, selected, invalid: invalidIds?.has(e.id),
        showFacing: mode === 'edit' && (isPreview || selected || placement !== 'surface'),
        showLabel: !groupByEntityId.has(e.id) && !absorbedSurfaceIds.has(e.id) && (showLabel || (selected && mode !== 'mini')),
      })
      if (isPreview) ctx.restore()
    }
    if (placement === 'floor' && mode !== 'mini') {
      for (const group of groups) {
        if (!showLabel && !group.memberIds.some(id => selectedIds?.has(id)) &&
            !group.absorbedSurfaceIds.some(id => selectedIds?.has(id))) continue
        const p = toScreen(sc, group.anchor), { left, right, top, bottom } = group.box
        drawFurnitureLabel(ctx, group.canvasLabel, p.x, p.y, sc.s, sc.t, {
          w: (right - left) * sc.s, h: (bottom - top) * sc.s,
        })
      }
    }
  }
  return groups
}

// ⑤ Overlays: placement preview + live agent ─────────────────
function drawOverlays(ctx: Ctx, sc: FloorplanScene): void {
  const { preview, agent, mode } = sc.p
  if (preview && mode === 'edit') {
    ctx.beginPath()
    for (const c of preview.cells) ctx.rect(c.x * sc.s + sc.ox + 0.5, c.y * sc.s + sc.oy + 0.5, sc.s - 1, sc.s - 1)
    ctx.fillStyle = preview.valid ? sc.t.previewOkFill : sc.t.previewBadFill; ctx.fill()
    ctx.lineWidth = 1.2; ctx.strokeStyle = preview.valid ? sc.t.previewOk : sc.t.previewBad; ctx.stroke()
  }
  if (agent && mode !== 'l3-export') drawAgent(ctx, sc, agent)
}

export function agentHitRadius(scale: number): number {
  return Math.max(10, Math.min(17, scale * 0.55))
}

const NAME_FONT = `600 11px ${FONT}`
const BUBBLE_FONT = `500 12px ${FONT}`
const nameOffset = 11, bubbleOffset = 34, bubbleHeight = 24, bubblePadding = 8
const bubbleText = (agent: FloorplanAgent) => agent.state === 'sleep' ? `${agent.activity ?? '睡觉'} · z z` : agent.activity

/** Label coordinates are CSS pixels relative to the marker, independent of zoom/DPR. */
export function hitAgentLabels(ctx: Ctx, agent: FloorplanAgent, r: number, dx: number, dy: number): boolean {
  const isName = Math.abs(dy - r - nameOffset) <= 7
  const isBubble = dy >= -r - bubbleOffset && dy <= -r - bubbleOffset + bubbleHeight
  const text = isName ? agent.name || DEFAULT_HOUSE_AGENT_NAME : isBubble ? bubbleText(agent) : null
  if (!text) return false
  ctx.save()
  ctx.font = isName ? NAME_FONT : BUBBLE_FONT
  const halfWidth = ctx.measureText(text).width / 2 + (isName ? 2 : bubblePadding)
  ctx.restore()
  return Math.abs(dx) <= halfWidth
}

function drawAgent(ctx: Ctx, sc: FloorplanScene, agent: FloorplanAgent): void {
  const c = toScreen(sc, agent.at)
  const r = sc.p.mode === 'mini' ? 5 : agentHitRadius(sc.s)
  const ring = agent.state === 'sleep' ? sc.t.ringSleep : agent.state === 'dnd' ? sc.t.ringDnd : agent.state === 'waking' ? sc.t.ringWake : null
  if (ring) {
    const breathe = agent.state === 'waking' ? Math.sin((sc.p.timeMs ?? 0) / 420) * 1.5 : 0
    ctx.beginPath(); ctx.arc(c.x, c.y, r + 4 + breathe, 0, Math.PI * 2)
    ctx.setLineDash(agent.state === 'waking' ? [3, 3] : []); ctx.lineWidth = 2; ctx.strokeStyle = ring; ctx.stroke(); ctx.setLineDash([])
  }
  ctx.save()
  ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2)
  ctx.fillStyle = sc.t.avatarFill; ctx.fill()
  if (agent.avatar) { ctx.clip(); ctx.drawImage(agent.avatar, c.x - r, c.y - r, r * 2, r * 2) }
  else if (sc.p.mode !== 'mini') {
    ctx.font = `600 ${Math.round(r * 0.95)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillStyle = sc.t.avatarInk; ctx.fillText(Array.from(agent.initial || agent.name || DEFAULT_HOUSE_AGENT_NAME)[0]!, c.x, c.y + 0.5)
  }
  ctx.restore()
  ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = sc.t.avatarRing; ctx.stroke()
  if (sc.p.mode === 'mini') return
  const name = agent.name || DEFAULT_HOUSE_AGENT_NAME, nameY = c.y + r + nameOffset
  ctx.font = NAME_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  ctx.lineWidth = 3; ctx.strokeStyle = sc.t.labelHalo; ctx.strokeText(name, c.x, nameY)
  ctx.fillStyle = sc.t.roomLabel; ctx.fillText(name, c.x, nameY)
  const text = bubbleText(agent)
  if (!text) return
  ctx.font = BUBBLE_FONT
  const tw = ctx.measureText(text).width + bubblePadding * 2
  const bx = c.x - tw / 2; const by = c.y - r - bubbleOffset
  ctx.beginPath(); ctx.roundRect(bx, by, tw, bubbleHeight, bubbleHeight / 2)
  ctx.moveTo(c.x - 5, by + bubbleHeight); ctx.lineTo(c.x, by + bubbleHeight + 6); ctx.lineTo(c.x + 5, by + bubbleHeight)
  ctx.fillStyle = sc.t.bubbleFill; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = sc.t.bubbleStroke; ctx.stroke()
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = sc.t.bubbleInk; ctx.fillText(text, c.x, by + 12.5)
}

// ⑥ Corner marks: north arrow + scale (1m×1m square for l3-export, compact 22px strip for live/edit)
function drawCornerMarks(ctx: Ctx, sc: FloorplanScene): void {
  if (sc.p.mode === 'mini' || sc.p.cornerMarks === false) return
  if (sc.p.mode === 'l3-export') drawL3CornerMarks(ctx, sc)
  else drawCompactCornerMarks(ctx, sc)
}

function drawL3CornerMarks(ctx: Ctx, sc: FloorplanScene): void {
  const pad = 16
  const scalePx = sc.s * 2
  const sx = sc.p.width - pad - scalePx; const sy = pad + 14
  ctx.beginPath(); ctx.rect(sx + 0.5, sy + 0.5, scalePx, scalePx)
  ctx.fillStyle = sc.t.scaleFill; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = sc.t.scaleInk; ctx.stroke()
  ctx.font = `500 11px ${FONT}`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = sc.t.scaleInk
  ctx.fillText('1m', sx + scalePx, sy - 2)
  const nx = sx - 22; const ny = sy + scalePx / 2
  ctx.beginPath(); ctx.moveTo(nx, ny - 14); ctx.lineTo(nx + 5, ny - 4); ctx.lineTo(nx - 5, ny - 4); ctx.closePath()
  ctx.fillStyle = sc.t.compassInk; ctx.fill()
  ctx.beginPath(); ctx.moveTo(nx, ny - 4); ctx.lineTo(nx, ny + 4); ctx.lineWidth = 1.4; ctx.strokeStyle = sc.t.compassInk; ctx.stroke()
  ctx.font = `600 12px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText('北', nx, ny + 6)
}

function drawCompactCornerMarks(ctx: Ctx, sc: FloorplanScene): void {
  const x0 = sc.p.cornerInset?.left ?? 20
  const y0 = sc.p.cornerInset?.top ?? 60
  const availW = sc.p.width - (sc.p.cornerInset?.right ?? 20) - x0
  if (availW < 60) return

  ctx.save()
  ctx.font = `600 12px ${FONT}`
  const northW = Math.max(12, Math.ceil(ctx.measureText('北').width))
  const compassW = 14 + northW + 10
  const tiers = [
    { meters: '0.5m', px: sc.s },
    { meters: '1m', px: sc.s * 2 },
    { meters: '2m', px: sc.s * 4 },
  ] as const
  let tierIdx = sc.s * 2 > 140 ? 0 : sc.s * 2 < 36 ? 2 : 1
  const barWidth = (px: number) => Math.max(1, Math.round(px))
  while (tierIdx > 0 && compassW + barWidth(tiers[tierIdx]!.px) > availW) tierIdx--
  const tier = tiers[tierIdx]!
  const barW = barWidth(tier.px)
  if (compassW + barW > availW) {
    ctx.restore()
    return
  }

  // Left: compact north arrow + 北 with halo for legibility over panned walls
  const ax = x0 + 5
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(ax, y0 + 3); ctx.lineTo(ax + 4, y0 + 9.5); ctx.lineTo(ax - 4, y0 + 9.5); ctx.closePath()
  ctx.lineWidth = 3; ctx.strokeStyle = sc.t.labelHalo; ctx.stroke()
  ctx.fillStyle = sc.t.compassInk; ctx.fill()

  ctx.beginPath()
  ctx.moveTo(ax, y0 + 9.5); ctx.lineTo(ax, y0 + 18)
  ctx.lineWidth = 3.6; ctx.strokeStyle = sc.t.labelHalo; ctx.stroke()
  ctx.lineWidth = 1.4; ctx.strokeStyle = sc.t.compassInk; ctx.stroke()

  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  ctx.lineWidth = 3; ctx.strokeStyle = sc.t.labelHalo; ctx.strokeText('北', x0 + 14, y0 + 11)
  ctx.fillStyle = sc.t.compassInk; ctx.fillText('北', x0 + 14, y0 + 11)

  // Right: grid-aligned horizontal U-scale bar + centred meter label
  const bx0 = Math.round(x0 + compassW) + 0.5
  const bx1 = bx0 + barW
  const barTop = Math.round(y0 + 14) + 0.5
  const barBot = barTop + 5
  const traceBar = () => {
    ctx.beginPath()
    ctx.moveTo(bx0, barTop); ctx.lineTo(bx0, barBot); ctx.lineTo(bx1, barBot); ctx.lineTo(bx1, barTop)
  }

  ctx.font = `500 11px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'
  ctx.lineWidth = 3; ctx.strokeStyle = sc.t.labelHalo; ctx.strokeText(tier.meters, bx0 + barW / 2, y0 + 12.5)
  ctx.fillStyle = sc.t.scaleInk; ctx.fillText(tier.meters, bx0 + barW / 2, y0 + 12.5)

  traceBar(); ctx.lineWidth = 3; ctx.strokeStyle = sc.t.labelHalo; ctx.stroke()
  ctx.fillStyle = sc.t.scaleFill; ctx.fillRect(bx0, barTop, barW, 5)
  traceBar(); ctx.lineWidth = 1.2; ctx.strokeStyle = sc.t.scaleInk; ctx.stroke()
  ctx.restore()
}
