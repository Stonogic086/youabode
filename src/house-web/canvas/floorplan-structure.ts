import { HOUSE_CATALOG } from '../../house/catalog.ts'
import type { StructuralHole } from '../../house/flood-fill.ts'
import { adjacentCells, cellKey, segmentEnd, unitEdgeKey, unitEdges } from '../../house/geometry.ts'
import type { FlooringMaterial, Opening, Point, Segment, WallStyle } from '../../house/types.ts'
import type { CanvasThemeTokens } from '../design/theme-tokens.ts'
import type { FloorplanRoom, RenderFloorplanParams } from './floorplan-renderer.ts'

export type Ctx = CanvasRenderingContext2D

export interface FloorplanScene {
  p: RenderFloorplanParams
  t: CanvasThemeTokens
  s: number
  ox: number
  oy: number
  roomByCell: Map<string, FloorplanRoom>
}

export const toScreen = (sc: FloorplanScene, p: Point): Point => ({ x: p.x * sc.s + sc.ox, y: p.y * sc.s + sc.oy })

function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

function openingUnitKeys(openings: readonly Opening[]): Set<string> {
  const keys = new Set<string>()
  for (const opening of openings) for (const unit of unitEdges(opening)) keys.add(unitEdgeKey(unit))
  return keys
}

// ② Rooms: floor wash + micro pattern + inner wall-style band ─
export function drawRooms(ctx: Ctx, sc: FloorplanScene): void {
  const solid = new Set<string>()
  for (const edge of sc.p.floor.edges) if (edge.kind === 'solid_wall') for (const unit of unitEdges(edge)) solid.add(unitEdgeKey(unit))
  for (const key of openingUnitKeys(sc.p.floor.openings)) solid.delete(key)
  for (const room of sc.p.rooms) {
    if (!room.cells.length) continue
    const path = new Path2D()
    for (const c of room.cells) path.rect(c.x * sc.s + sc.ox, c.y * sc.s + sc.oy, sc.s, sc.s)
    const swatch = room.flooring ? sc.t.flooring[room.flooring] : null
    ctx.fillStyle = swatch?.fill ?? sc.t.floorUnassigned
    ctx.fill(path)
    if (swatch && room.flooring && sc.p.mode !== 'mini') {
      ctx.save(); ctx.clip(path); drawFloorPattern(ctx, sc, room, room.flooring, swatch.pattern); ctx.restore()
    }
    drawWallBands(ctx, sc, room, solid)
  }
}

function drawFloorPattern(ctx: Ctx, sc: FloorplanScene, room: FloorplanRoom, material: FlooringMaterial, color: string): void {
  const s = sc.s
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 0.8
  ctx.beginPath()
  for (const c of room.cells) {
    const { x, y } = toScreen(sc, c)
    if (material === 'wood_oak' || material === 'wood_dark') {
      for (const f of [0.33, 0.66, 1]) { ctx.moveTo(x, y + s * f); ctx.lineTo(x + s, y + s * f) }
      const j = (c.y * 3 + c.x) % 2 ? 0.3 : 0.75
      ctx.moveTo(x + s * j, y); ctx.lineTo(x + s * j, y + s * 0.33)
    } else if (material === 'tile_white' || material === 'tile_gray') {
      ctx.rect(x + 1, y + 1, s - 2, s - 2)
    } else if (material === 'tatami') {
      const vertical = (Math.floor(c.x / 2) + Math.floor(c.y / 4)) % 2 === 0
      if (vertical ? c.x % 2 === 0 : c.y % 2 === 0) { ctx.moveTo(x, y); vertical ? ctx.lineTo(x, y + s) : ctx.lineTo(x + s, y) }
      if (vertical ? c.y % 4 === 0 : c.x % 4 === 0) { ctx.moveTo(x, y); vertical ? ctx.lineTo(x + s, y) : ctx.lineTo(x, y + s) }
      for (const f of [0.25, 0.5, 0.75]) { vertical ? (ctx.moveTo(x + s * f, y), ctx.lineTo(x + s * f, y + s)) : (ctx.moveTo(x, y + s * f), ctx.lineTo(x + s, y + s * f)) }
    } else if (material === 'carpet') {
      for (const fx of [0.25, 0.75]) for (const fy of [0.25, 0.75]) { ctx.moveTo(x + s * fx + 0.9, y + s * fy); ctx.arc(x + s * fx, y + s * fy, 0.9, 0, Math.PI * 2) }
    } else {
      for (let i = 0; i < 3; i++) { const dx = hash(c.x + i, c.y) * s; const dy = hash(c.x, c.y + i) * s; ctx.moveTo(x + dx + 0.7, y + dy); ctx.arc(x + dx, y + dy, 0.7, 0, Math.PI * 2) }
    }
  }
  material === 'carpet' || material === 'concrete_floor' ? ctx.fill() : ctx.stroke()
}

function drawWallBands(ctx: Ctx, sc: FloorplanScene, room: FloorplanRoom, solid: ReadonlySet<string>): void {
  const band = sc.p.mode === 'mini' ? 2 : Math.max(4, Math.min(6, sc.s * 0.15))
  const own = new Set(room.cells.map(cellKey))
  for (const c of room.cells) {
    const sides = [
      { key: unitEdgeKey({ axis: 'h', x: c.x, y: c.y }), n: { x: c.x, y: c.y - 1 }, r: [0, 0, sc.s, band] },
      { key: unitEdgeKey({ axis: 'h', x: c.x, y: c.y + 1 }), n: { x: c.x, y: c.y + 1 }, r: [0, sc.s - band, sc.s, band] },
      { key: unitEdgeKey({ axis: 'v', x: c.x, y: c.y }), n: { x: c.x - 1, y: c.y }, r: [0, 0, band, sc.s] },
      { key: unitEdgeKey({ axis: 'v', x: c.x + 1, y: c.y }), n: { x: c.x + 1, y: c.y }, r: [sc.s - band, 0, band, sc.s] },
    ] as const
    const o = toScreen(sc, c)
    for (const side of sides) {
      if (own.has(cellKey(side.n)) || !solid.has(side.key)) continue
      const style = room.wallOverrides?.[side.key] ?? room.wallStyle
      const [rx, ry, rw, rh] = side.r
      ctx.fillStyle = sc.t.wallStyle[style]
      ctx.fillRect(o.x + rx, o.y + ry, rw, rh)
      drawWallPattern(ctx, sc, style, o.x + rx, o.y + ry, rw, rh, hash(c.x, c.y))
    }
  }
}

function drawWallPattern(ctx: Ctx, sc: FloorplanScene, style: WallStyle, x: number, y: number, w: number, h: number, seed: number): void {
  const pattern = HOUSE_CATALOG.wallStyles[style].pattern
  if (!pattern || sc.p.mode === 'mini') return
  const along = w > h
  ctx.beginPath()
  if (pattern === 'concrete') {
    ctx.fillStyle = sc.t.wallConcreteDot
    for (let i = 0.15; i < 1; i += 0.3) { const fx = along ? i : 0.5; const fy = along ? 0.5 : i; ctx.moveTo(x + w * fx + 0.7, y + h * fy); ctx.arc(x + w * fx, y + h * fy, 0.7, 0, Math.PI * 2) }
    ctx.fill()
  } else if (pattern === 'metallic') {
    ctx.strokeStyle = sc.t.wallGoldHighlight; ctx.lineWidth = 0.8
    for (const f of [0.3, 0.7]) along ? (ctx.moveTo(x, y + h * f), ctx.lineTo(x + w, y + h * f)) : (ctx.moveTo(x + w * f, y), ctx.lineTo(x + w * f, y + h))
    ctx.stroke()
  } else {
    ctx.strokeStyle = sc.t.wallBrickMortar; ctx.lineWidth = 0.9
    along ? (ctx.moveTo(x, y + h / 2), ctx.lineTo(x + w * (0.4 + seed * 0.5), y + h / 2)) : (ctx.moveTo(x + w / 2, y), ctx.lineTo(x + w / 2, y + h * (0.4 + seed * 0.5)))
    const j = 0.2 + seed * 0.6
    along ? (ctx.moveTo(x + w * j, y), ctx.lineTo(x + w * j, y + h)) : (ctx.moveTo(x, y + h * j), ctx.lineTo(x + w, y + h * j))
    ctx.stroke()
  }
}

export function drawStructuralHoles(ctx: Ctx, sc: FloorplanScene, holes: readonly StructuralHole[]): void {
  for (const hole of holes) {
    if (!hole.cells.length) continue
    const path = new Path2D()
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const c of hole.cells) {
      const x = c.x * sc.s + sc.ox, y = c.y * sc.s + sc.oy
      path.rect(x, y, sc.s, sc.s)
      minX = Math.min(minX, x); minY = Math.min(minY, y)
      maxX = Math.max(maxX, x + sc.s); maxY = Math.max(maxY, y + sc.s)
    }
    ctx.fillStyle = hole.kind === 'pillar' ? sc.t.pillarFill : sc.t.lightwellFill
    ctx.fill(path)
    if (sc.p.mode === 'mini') continue
    ctx.save()
    ctx.clip(path)
    ctx.beginPath()
    if (hole.kind === 'pillar') {
      const step = Math.max(5, Math.round(sc.s * 0.32)), h = maxY - minY
      for (let x = minX - h; x <= maxX; x += step) {
        ctx.moveTo(x, maxY); ctx.lineTo(x + h, minY)
      }
      ctx.lineWidth = 1; ctx.strokeStyle = sc.t.pillarHatch; ctx.stroke()
    } else {
      const inset = Math.max(2, Math.min(5, sc.s * 0.14))
      ctx.setLineDash([4, 3])
      ctx.moveTo(minX + inset, minY + inset); ctx.lineTo(maxX - inset, maxY - inset)
      ctx.moveTo(maxX - inset, minY + inset); ctx.lineTo(minX + inset, maxY - inset)
      if (maxX - minX > inset * 2.5 && maxY - minY > inset * 2.5) {
        ctx.rect(minX + inset, minY + inset, maxX - minX - inset * 2, maxY - minY - inset * 2)
      }
      ctx.lineWidth = 1; ctx.strokeStyle = sc.t.lightwellGrid; ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.restore()
  }
}

export function drawStructuralHoleLabels(ctx: Ctx, sc: FloorplanScene, holes: readonly StructuralHole[], font: string): void {
  if (sc.p.mode === 'mini' || sc.s < 14 || !holes.length) return
  const size = Math.round(Math.max(9, Math.min(12, sc.s * 0.34)))
  ctx.save()
  ctx.font = `500 ${size}px ${font}`
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  for (const hole of holes) {
    if (!hole.cells.length) continue
    const own = new Set(hole.cells.map(cellKey))
    const cx = hole.cells.reduce((sum, c) => sum + c.x, 0) / hole.cells.length
    const cy = hole.cells.reduce((sum, c) => sum + c.y, 0) / hole.cells.length
    const exactCell = { x: Math.floor(cx + 0.5), y: Math.floor(cy + 0.5) }
    const anchorCell = own.has(cellKey(exactCell))
      ? exactCell
      : hole.cells.reduce((b, c) => ((c.x - cx) ** 2 + (c.y - cy) ** 2 < (b.x - cx) ** 2 + (b.y - cy) ** 2 ? c : b))
    let runLeft = anchorCell.x, runRight = anchorCell.x
    while (own.has(cellKey({ x: runLeft - 1, y: anchorCell.y }))) runLeft--
    while (own.has(cellKey({ x: runRight + 1, y: anchorCell.y }))) runRight++
    const text = hole.kind === 'pillar' ? '立柱' : '天井'
    const textW = ctx.measureText(text).width
    if (textW + 6 > (runRight - runLeft + 1) * sc.s || size + 4 > sc.s) continue
    const target = own.has(cellKey(exactCell))
      ? { x: cx + 0.5, y: cy + 0.5 }
      : { x: (runLeft + runRight + 1) / 2, y: anchorCell.y + 0.5 }
    const p = toScreen(sc, target)
    const clip = new Path2D()
    for (const c of hole.cells) clip.rect(c.x * sc.s + sc.ox, c.y * sc.s + sc.oy, sc.s, sc.s)
    ctx.save()
    ctx.clip(clip)
    ctx.lineWidth = 3; ctx.strokeStyle = sc.t.labelHalo; ctx.strokeText(text, p.x, p.y)
    ctx.fillStyle = sc.t.structuralHoleLabel; ctx.fillText(text, p.x, p.y)
    ctx.restore()
  }
  ctx.restore()
}

// ③ Structure edges & openings ───────────────────────────────
function wallWidth(sc: FloorplanScene): number {
  return (sc.p.mode === 'mini' ? Math.max(1.5, sc.s * 0.22) : Math.max(2.5, Math.min(8, sc.s * 0.2))) * sc.t.wallWidthScale
}

export function drawEdges(ctx: Ctx, sc: FloorplanScene): void {
  const cut = openingUnitKeys(sc.p.floor.openings)
  const ww = wallWidth(sc)
  for (const edge of sc.p.floor.edges) {
    const runs: Segment[] = []
    for (const u of unitEdges(edge)) {
      if (cut.has(unitEdgeKey(u))) continue
      const last = runs.at(-1)
      if (last && (edge.axis === 'h' ? last.x + last.span === u.x : last.y + last.span === u.y)) last.span++
      else runs.push({ ...u, span: 1 })
    }
    for (const run of runs) {
      const a = toScreen(sc, run)
      const end = segmentEnd(run)
      const b = toScreen(sc, end)
      const nx = run.axis === 'v' ? 1 : 0; const ny = run.axis === 'h' ? 1 : 0
      ctx.beginPath(); ctx.setLineDash([]); ctx.lineCap = 'butt'
      if (edge.kind === 'solid_wall') {
        const along = run.axis === 'h' ? 'x' : 'y'
        const before = { ...run, [along]: run[along] - 1 }
        // Extend free ends to close square corners, but stop flush against opening jambs.
        if (!cut.has(unitEdgeKey(before))) a[along] -= ww / 2
        if (!cut.has(unitEdgeKey({ ...end, axis: run.axis }))) b[along] += ww / 2
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineWidth = ww; ctx.strokeStyle = sc.t.wallSolid
      } else if (edge.kind === 'glass_partition') {
        for (const k of [-0.22, 0.22]) { ctx.moveTo(a.x + nx * ww * k, a.y + ny * ww * k); ctx.lineTo(b.x + nx * ww * k, b.y + ny * ww * k) }
        ctx.lineWidth = 1; ctx.strokeStyle = sc.t.wallGlass
      } else if (edge.kind === 'railing') {
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
        const n = run.span * 4
        for (let i = 0; i <= n; i++) { const x = a.x + ((b.x - a.x) * i) / n; const y = a.y + ((b.y - a.y) * i) / n; ctx.moveTo(x - nx * ww * 0.5, y - ny * ww * 0.5); ctx.lineTo(x + nx * ww * 0.5, y + ny * ww * 0.5) }
        ctx.lineWidth = 1.1; ctx.strokeStyle = sc.t.wallRailing
      } else {
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.setLineDash([4, 4]); ctx.lineWidth = 1; ctx.strokeStyle = sc.t.wallVirtual
      }
      ctx.stroke()
    }
  }
  ctx.setLineDash([]); ctx.lineCap = 'butt'
}

export function drawOpening(ctx: Ctx, sc: FloorplanScene, o: Opening): void {
  const a = toScreen(sc, o)
  const L = o.span * sc.s
  const d = o.axis === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 }
  const [neg, pos] = adjacentCells(o)
  const posIn = sc.roomByCell.has(cellKey(pos)); const negIn = sc.roomByCell.has(cellKey(neg))
  const side = posIn || !negIn ? 1 : -1
  const n = { x: d.y * side, y: d.x * side }
  const ww = wallWidth(sc)
  const at = (u: number, v: number): Point => ({ x: a.x + d.x * u + n.x * v, y: a.y + d.y * u + n.y * v })
  const line = (u1: number, v1: number, u2: number, v2: number) => {
    const p = at(u1, v1); const q = at(u2, v2)
    ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y)
  }
  const jamb = (u: number) => line(u, -ww / 2, u, ww / 2)
  if (o.kind === 'open_arch') {
    const start = at(0, -ww / 2); const end = at(L, ww / 2)
    ctx.fillStyle = sc.t.furnGlass
    ctx.fillRect(start.x, start.y, end.x - start.x, end.y - start.y)
  }
  ctx.beginPath(); jamb(0); jamb(L); ctx.lineWidth = 1.2; ctx.strokeStyle = sc.t.wallSolid; ctx.stroke()
  const swing = (hinge: number, len: number, dir: 1 | -1, width: number) => {
    const h = at(hinge, 0); const tip = at(hinge, len)
    ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(tip.x, tip.y); ctx.lineWidth = width; ctx.strokeStyle = sc.t.openingDoor; ctx.stroke()
    const start = Math.atan2(n.y, n.x); const end = Math.atan2(d.y * dir, d.x * dir)
    ctx.beginPath(); ctx.setLineDash([3, 2]); ctx.arc(h.x, h.y, len, start, end, ((end - start + 3 * Math.PI) % (2 * Math.PI)) - Math.PI < 0)
    ctx.lineWidth = 0.9; ctx.stroke(); ctx.setLineDash([])
  }
  if (o.kind === 'door') swing(0, L, 1, 1.5)
  else if (o.kind === 'main_entrance') {
    swing(0, L / 2, 1, 2.2); swing(L, L / 2, -1, 2.2)
    const tip = at(L / 2, -ww * 0.9); const tail = at(L / 2, -ww * 0.9 - sc.s * 0.7)
    ctx.beginPath(); ctx.moveTo(tail.x, tail.y); ctx.lineTo(tip.x, tip.y)
    const w1 = at(L / 2 - sc.s * 0.18, -ww * 0.9 - sc.s * 0.22); const w2 = at(L / 2 + sc.s * 0.18, -ww * 0.9 - sc.s * 0.22)
    ctx.moveTo(w1.x, w1.y); ctx.lineTo(tip.x, tip.y); ctx.lineTo(w2.x, w2.y)
    ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.strokeStyle = sc.t.openingDoor; ctx.stroke(); ctx.lineCap = 'butt'
  } else if (o.kind === 'open_arch') {
    ctx.beginPath()
    for (const v of [-ww / 2, ww / 2]) line(0, v, L, v)
    ctx.lineWidth = 1.3; ctx.strokeStyle = sc.t.wallSolid; ctx.stroke()
    ctx.beginPath()
    line(0, -ww * 0.18, L * 0.55, -ww * 0.18)
    line(L * 0.45, ww * 0.18, L, ww * 0.18)
    ctx.lineWidth = 1.8; ctx.strokeStyle = sc.t.openingWindow; ctx.stroke()
    ctx.beginPath()
    line(L * 0.55, -ww * 0.42, L * 0.55, 0)
    line(L * 0.45, 0, L * 0.45, ww * 0.42)
    ctx.lineWidth = 1; ctx.strokeStyle = sc.t.wallSolid; ctx.stroke()
  } else if (o.kind === 'window' || o.kind === 'floor_window') {
    const full = o.kind === 'floor_window'
    ctx.beginPath()
    for (const v of [-ww / 2, ww / 2]) line(0, v, L, v)
    ctx.lineWidth = full ? 1.2 : 0.9; ctx.strokeStyle = sc.t.wallSolid; ctx.stroke()
    ctx.beginPath()
    for (const v of [-ww * 0.14, ww * 0.14]) line(0, v, L, v)
    if (full) for (let u = 2; u < o.span; u += 2) jamb(u * sc.s)
    ctx.lineWidth = full ? 1.3 : 1; ctx.strokeStyle = sc.t.openingWindow; ctx.stroke()
  }
}
