import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

/**
 * The 8 hero exemplars — the style textbook for every other furniture renderer.
 * Rules: top-down architectural strokes, `lineMain` for outlines, `lineDetail` for inner
 * details, rounded rects and arcs, colours only from `dc.tokens`. Front edge is y = h.
 */

/** 1. bed_double (4×4): oak frame, warm bedding with a turned-down fold, two rounded pillows. */
const bedDouble: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = Math.min(w, h) * 0.04
  roundBox(dc, 0, 0, w, h, r)
  fillStroke(dc, t.furnWood, t.furnStroke)
  const head = h * 0.07
  line(dc, 0, head, w, head, t.furnStroke, dc.lineMain)
  const m = w * 0.04
  roundBox(dc, m, head + m * 0.6, w - m * 2, h - head - m * 1.6, r)
  fillStroke(dc, t.furnBedding, t.furnStrokeMuted, dc.lineDetail)
  const pw = (w - m * 5) / 2
  const ph = h * 0.15
  for (const px of [m * 2, m * 3 + pw]) {
    roundBox(dc, px, head + m * 1.6, pw, ph, ph * 0.35)
    fillStroke(dc, t.furnPillow, t.furnStrokeMuted, dc.lineDetail)
  }
  const fold = head + m * 2.6 + ph
  roundBox(dc, m, fold, w - m * 2, h * 0.08, r * 0.5)
  fillStroke(dc, t.furnPillow, t.furnStrokeMuted, dc.lineDetail)
  const crease = fold + (h - fold) * 0.55
  line(dc, m * 2.5, crease, w * 0.32, crease + h * 0.03, t.furnStrokeMuted, dc.lineDetail * 0.7)
  line(dc, w - m * 2.5, crease + h * 0.05, w * 0.7, crease + h * 0.08, t.furnStrokeMuted, dc.lineDetail * 0.7)
}

/** 2. sofa_3seat (4×2, seat faces south): fabric back, two arms, three seat cushions. */
const sofa3Seat: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const arm = w * 0.1
  const back = h * 0.3
  roundBox(dc, 0, 0, w, h, h * 0.14)
  fillStroke(dc, t.furnFabric, t.furnStroke)
  roundBox(dc, arm * 0.9, back, w - arm * 1.8, h - back - h * 0.06, h * 0.08)
  fillStroke(dc, t.furnFabric, t.furnStrokeMuted, dc.lineDetail)
  line(dc, arm, back, arm, h - h * 0.08, t.furnStroke, dc.lineDetail)
  line(dc, w - arm, back, w - arm, h - h * 0.08, t.furnStroke, dc.lineDetail)
  line(dc, arm, back, w - arm, back, t.furnStroke, dc.lineDetail)
  const seatW = (w - arm * 2) / 3
  for (let i = 1; i < 3; i++) line(dc, arm + seatW * i, back + h * 0.08, arm + seatW * i, h - h * 0.14, t.furnStrokeMuted)
}

/** 3. chair_desk (2×1 footprint, drawn 1×1 centred): dashed five-star base, round seat, curved back. */
const chairDesk: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const cx = w / 2
  const cy = h / 2
  const reach = Math.min(w, h) * 0.5
  ctx.save()
  ctx.setLineDash([2, 2])
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5
    line(dc, cx, cy, cx + Math.cos(a) * reach, cy + Math.sin(a) * reach, t.furnStrokeMuted)
  }
  ctx.restore()
  const seat = Math.min(w, h) * 0.72
  roundBox(dc, cx - seat / 2, cy - seat / 2 + h * 0.05, seat, seat * 0.9, seat * 0.3)
  fillStroke(dc, t.furnFabric, t.furnStroke)
  ctx.beginPath()
  ctx.ellipse(cx, h * 0.14, seat * 0.5, h * 0.12, 0, Math.PI, 0)
  ctx.ellipse(cx, h * 0.14, seat * 0.5, h * 0.03, 0, 0, Math.PI)
  ctx.closePath()
  fillStroke(dc, t.furnFabric, t.furnStroke)
}

/** 4. desk_wood (2×1): pale oak top, subtle grain lines, inset edge. */
const deskWood: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.08)
  fillStroke(dc, t.furnWood, t.furnStroke)
  const m = Math.min(w, h) * 0.1
  roundBox(dc, m, m, w - m * 2, h - m * 2, m * 0.5)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.8)
  ctx.save()
  ctx.globalAlpha = 0.55
  for (const [fy, x0, x1] of [[0.38, 0.16, 0.62], [0.55, 0.3, 0.86], [0.7, 0.12, 0.48]] as const) {
    line(dc, w * x0, h * fy, w * x1, h * fy, t.furnStrokeMuted, dc.lineDetail * 0.7)
  }
  ctx.restore()
}

/** 5. toilet (1×2, seat faces south): rectangular ceramic tank at the back, oval double-ring seat. */
const toilet: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const tank = h * 0.26
  roundBox(dc, 0, 0, w, tank, w * 0.12)
  fillStroke(dc, t.furnCeramic, t.furnStroke)
  const cx = w / 2
  const cy = tank + (h - tank) * 0.5
  const rx = w * 0.44
  const ry = (h - tank) * 0.48
  ctx.beginPath()
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
  fillStroke(dc, t.furnCeramic, t.furnStroke)
  ctx.beginPath()
  ctx.ellipse(cx, cy + ry * 0.08, rx * 0.62, ry * 0.66, 0, 0, Math.PI * 2)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail)
  line(dc, w * 0.3, tank * 0.5, w * 0.7, tank * 0.5, t.furnStrokeMuted)
}

/** 6. big_fridge (2×1): silver-grey shell, centre seam, slim handles either side of the seam. */
const bigFridge: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.1)
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  const door = h * 0.78
  line(dc, 0, door, w, door, t.furnStrokeMuted)
  line(dc, w / 2, h * 0.08, w / 2, h, t.furnStroke, dc.lineDetail)
  const gap = w * 0.06
  for (const x of [w / 2 - gap, w / 2 + gap]) line(dc, x, door + (h - door) * 0.25, x, h - (h - door) * 0.25, t.furnStroke, dc.lineDetail * 1.2)
  for (const x of [w / 2 - gap, w / 2 + gap]) line(dc, x, h * 0.3, x, h * 0.6, t.furnStrokeMuted, dc.lineDetail * 0.8)
}

/** 7. pot_plant (1×1): warm terracotta round pot with 6 staggered grey-green radial leaves. */
const potPlant: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const cx = w / 2
  const cy = h / 2
  const r = Math.min(w, h) / 2
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2)
  fillStroke(dc, t.furnPlantPot, t.furnStroke)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.8)
  const leaves = [1, 0.82, 0.95, 0.78, 0.92, 0.85]
  leaves.forEach((len, i) => {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / leaves.length + (i % 2 ? 0.18 : 0)
    const lr = r * 0.52 * len
    ctx.beginPath()
    ctx.ellipse(cx + Math.cos(a) * lr * 0.95, cy + Math.sin(a) * lr * 0.95, lr * 0.9, lr * 0.34, a, 0, Math.PI * 2)
    fillStroke(dc, t.furnPlantLeaf, t.furnStroke, dc.lineDetail)
    line(dc, cx, cy, cx + Math.cos(a) * lr * 1.6, cy + Math.sin(a) * lr * 1.6, t.furnStrokeMuted, dc.lineDetail * 0.6)
  })
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.08, 0, Math.PI * 2)
  fillStroke(dc, t.furnPlantPot, null)
}

/** 8. custom_object (customW × customH): rounded block, muted user colour, fixed-size upright icon. */
const customObject: FurnitureRendererFn = dc => {
  const { ctx, w, h, cellPx, tokens: t, entity } = dc
  const r = Math.min(w, h) * 0.14
  roundBox(dc, 0, 0, w, h, r)
  fillStroke(dc, t.furnFallbackFill, null)
  if (entity.customColor) {
    ctx.save()
    ctx.globalAlpha = 0.42
    roundBox(dc, 0, 0, w, h, r)
    fillStroke(dc, entity.customColor, null)
    ctx.restore()
  }
  roundBox(dc, 0, 0, w, h, r)
  fillStroke(dc, null, t.furnStroke)
  const size = Math.min(cellPx * 0.72, w * 0.8, h * 0.8)
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate((-dc.rotation * Math.PI) / 180)
  ctx.scale(size / 20, size / 20)
  drawCustomIcon(dc, entity.customIcon ?? 'default')
  ctx.restore()
}

/** Icons are authored on a 20×20 box centred at the origin; stroke widths are pre-compensated. */
function drawCustomIcon(dc: FurnitureDrawContext, icon: string): void {
  const { ctx, tokens: t } = dc
  ctx.lineWidth = 1.5
  ctx.strokeStyle = t.furnStroke
  ctx.fillStyle = t.furnPillow
  ctx.beginPath()
  switch (icon) {
    case 'cat':
      ctx.moveTo(-7, -2); ctx.lineTo(-6, -9); ctx.lineTo(-2, -5); ctx.lineTo(2, -5); ctx.lineTo(6, -9); ctx.lineTo(7, -2)
      ctx.arc(0, 1, 7.2, -0.28, Math.PI + 0.28); ctx.closePath(); ctx.fill(); ctx.stroke()
      ctx.beginPath(); ctx.arc(-2.6, 0, 0.9, 0, Math.PI * 2); ctx.arc(2.6, 0, 0.9, 0, Math.PI * 2)
      ctx.fillStyle = t.furnStroke; ctx.fill()
      return
    case 'box':
      ctx.moveTo(0, -8); ctx.lineTo(8, -4); ctx.lineTo(8, 5); ctx.lineTo(0, 9); ctx.lineTo(-8, 5); ctx.lineTo(-8, -4); ctx.closePath()
      ctx.fill(); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(-8, -4); ctx.lineTo(0, 0); ctx.lineTo(8, -4); ctx.moveTo(0, 0); ctx.lineTo(0, 9); ctx.stroke()
      return
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5
        const rr = i % 2 ? 3.8 : 8.6
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr)
      }
      ctx.closePath(); ctx.fill(); ctx.stroke()
      return
    case 'music':
      ctx.moveTo(-2, 5); ctx.lineTo(-2, -7); ctx.lineTo(6, -9); ctx.lineTo(6, 3); ctx.stroke()
      ctx.beginPath(); ctx.ellipse(-4.6, 5.5, 2.8, 2.2, -0.3, 0, Math.PI * 2); ctx.ellipse(3.4, 3.5, 2.8, 2.2, -0.3, 0, Math.PI * 2)
      ctx.fillStyle = t.furnStroke; ctx.fill()
      return
    case 'game':
      ctx.roundRect(-9, -5, 18, 11, 5); ctx.fill(); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(-5.5, -1.5); ctx.lineTo(-5.5, 2.5); ctx.moveTo(-7.5, 0.5); ctx.lineTo(-3.5, 0.5); ctx.stroke()
      ctx.beginPath(); ctx.arc(4, -0.8, 1.1, 0, Math.PI * 2); ctx.arc(6.2, 1.8, 1.1, 0, Math.PI * 2)
      ctx.fillStyle = t.furnStroke; ctx.fill()
      return
    default:
      ctx.moveTo(0, -8); ctx.lineTo(8, 0); ctx.lineTo(0, 8); ctx.lineTo(-8, 0); ctx.closePath(); ctx.fill(); ctx.stroke()
      ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fillStyle = t.furnStroke; ctx.fill()
  }
}

export const CUSTOM_OBJECT_ICONS = ['cat', 'box', 'star', 'music', 'game', 'default'] as const

export const HERO_EXEMPLARS: Readonly<Record<string, FurnitureRendererFn>> = {
  bed_double: bedDouble,
  sofa_3seat: sofa3Seat,
  chair_desk: chairDesk,
  desk_wood: deskWood,
  toilet,
  big_fridge: bigFridge,
  pot_plant: potPlant,
  custom_object: customObject,
}
