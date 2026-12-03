import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureRendererFn } from './types.ts'

/**
 * Appliances & decor renderers (9 items) — following `hero-exemplars.ts` conventions.
 * Front edge is always y = h; wall-mounted items anchor toward y = 0; colours from `dc.tokens`.
 */

/** 1. fridge (1×1): single-door silver-grey shell with right-side slim handle ticks. */
const fridge: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.1)
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  const door = h * 0.78
  line(dc, 0, door, w, door, t.furnStrokeMuted)
  const hx = w * 0.78
  line(dc, hx, door + (h - door) * 0.25, hx, h - (h - door) * 0.25, t.furnStroke, dc.lineDetail * 1.2)
  line(dc, hx, h * 0.3, hx, h * 0.6, t.furnStrokeMuted, dc.lineDetail * 0.8)
}

/** 2. shower (2×2): ceramic tray, tinted glass enclosure, faint drain slopes, round drain, angled glass door. */
const shower: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const r = Math.min(w, h) * 0.08
  roundBox(dc, 0, 0, w, h, r)
  fillStroke(dc, t.furnCeramic, t.furnStroke)
  const m = Math.min(w, h) * 0.09
  roundBox(dc, m, m, w - m * 2, h - m * 2, r * 0.5)
  fillStroke(dc, t.furnGlass, t.furnStrokeMuted, dc.lineDetail * 0.8)

  const dx = w * 0.5
  const dy = h * 0.48
  const dr = Math.min(w, h) * 0.085
  ctx.save()
  ctx.globalAlpha = 0.45
  for (const [cx, cy] of [[m, m], [w - m, m], [m, h - m], [w - m, h - m]] as const) {
    const a = Math.atan2(cy - dy, cx - dx)
    line(dc, dx + Math.cos(a) * dr * 1.35, dy + Math.sin(a) * dr * 1.35, cx, cy, t.furnStrokeMuted, dc.lineDetail * 0.75)
  }
  ctx.restore()

  ctx.beginPath()
  ctx.arc(dx, dy, dr, 0, Math.PI * 2)
  fillStroke(dc, t.furnCeramic, t.furnStrokeMuted, dc.lineDetail)
  ctx.beginPath()
  ctx.arc(dx, dy, dr * 0.36, 0, Math.PI * 2)
  fillStroke(dc, t.furnStrokeMuted, null)

  // Angled glass door leaf on front-left edge with subtle swing arc
  const hingeX = w * 0.18
  const hingeY = h - m * 0.4
  const leafLen = w * 0.48
  const swing = -0.45
  line(dc, hingeX, hingeY, hingeX + Math.cos(swing) * leafLen, hingeY + Math.sin(swing) * leafLen, t.furnStroke, dc.lineMain)
  ctx.beginPath()
  ctx.arc(hingeX, hingeY, leafLen, swing, 0)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.7)
}

/** 3. sink (2×1): ceramic vanity top, oval basin and north faucet dot. */
const sink: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.1)
  fillStroke(dc, t.furnCeramic, t.furnStroke)
  const cx = w / 2
  const cy = h * 0.56
  ctx.beginPath()
  ctx.ellipse(cx, cy, w * 0.34, h * 0.32, 0, 0, Math.PI * 2)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail)
  ctx.beginPath()
  ctx.arc(cx, h * 0.16, Math.min(w, h) * 0.075, 0, Math.PI * 2)
  fillStroke(dc, t.furnStroke, null)
  line(dc, cx, h * 0.16, cx, h * 0.34, t.furnStroke, dc.lineDetail)
}

/** 4. floor_lamp (1×1): round shade with inner ring and solid warm centre bulb core. */
const floorLamp: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const cx = w / 2
  const cy = h / 2
  const r = Math.min(w, h) * 0.38
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.75)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2)
  fillStroke(dc, t.furnFacingIndicator, null)
}

/** 5. vase_flower (1×1, surface): small ceramic base with four mini staggered petals/leaves. */
const vaseFlower: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const cx = w / 2
  const cy = h / 2
  const r = Math.min(w, h) / 2
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.48, 0, Math.PI * 2)
  fillStroke(dc, t.furnCeramic, t.furnStroke)
  const leaves = [
    [-Math.PI * 0.68, 0.92],
    [-Math.PI * 0.16, 1.0],
    [Math.PI * 0.34, 0.86],
    [Math.PI * 0.86, 0.95],
  ] as const
  for (const [a, len] of leaves) {
    const lr = r * 0.34 * len
    ctx.beginPath()
    ctx.ellipse(cx + Math.cos(a) * lr * 0.95, cy + Math.sin(a) * lr * 0.95, lr * 0.84, lr * 0.42, a, 0, Math.PI * 2)
    fillStroke(dc, t.furnPlantLeaf, t.furnStroke, dc.lineDetail * 0.9)
  }
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.13, 0, Math.PI * 2)
  fillStroke(dc, t.furnCeramic, t.furnStrokeMuted, dc.lineDetail * 0.8)
}

/** 6. coffee_machine (1×1, surface): slim appliance body with front circular cup tray. */
const coffeeMachine: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const bw = w * 0.56
  const bx = (w - bw) / 2
  roundBox(dc, bx, h * 0.08, bw, h * 0.82, bw * 0.16)
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  line(dc, bx, h * 0.32, bx + bw, h * 0.32, t.furnStrokeMuted, dc.lineDetail * 0.8)
  line(dc, bx + bw * 0.15, h * 0.52, bx + bw * 0.85, h * 0.52, t.furnStrokeMuted, dc.lineDetail * 0.8)
  ctx.beginPath()
  ctx.arc(w / 2, h * 0.72, bw * 0.28, 0, Math.PI * 2)
  fillStroke(dc, null, t.furnStroke, dc.lineDetail)
  ctx.beginPath()
  ctx.arc(w / 2, h * 0.72, bw * 0.11, 0, Math.PI * 2)
  fillStroke(dc, t.furnStrokeMuted, null)
}

/** 7. wall_ac (2×1, wall): slim wall-hugging unit at y = 0 with front horizontal louver lines. */
const wallAc: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const ah = h * 0.46
  roundBox(dc, 0, 0, w, ah, Math.min(w, h) * 0.08)
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  const mx = w * 0.08
  line(dc, mx, ah * 0.64, w - mx, ah * 0.64, t.furnStrokeMuted, dc.lineDetail * 0.85)
  line(dc, mx, ah * 0.82, w - mx, ah * 0.82, t.furnStrokeMuted, dc.lineDetail * 0.85)
}

/** Wall-mounted widescreen, with two short arms between the wall and the panel. */
const wallTv: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  for (const x of [0.32, 0.64]) {
    roundBox(dc, w * x, 0, w * 0.04, h * 0.25, h * 0.03)
    fillStroke(dc, t.furnAppliance, t.furnStrokeMuted, dc.lineDetail)
  }
  roundBox(dc, w * 0.02, h * 0.2, w * 0.96, h * 0.24, h * 0.06)
  fillStroke(dc, t.furnStroke, t.furnStroke)
  line(dc, w * 0.08, h * 0.28, w * 0.39, h * 0.28, t.furnStrokeMuted, dc.lineDetail)
  ctx.beginPath()
  ctx.arc(w * 0.5, h * 0.4, Math.max(dc.lineDetail * 0.65, h * 0.02), 0, Math.PI * 2)
  fillStroke(dc, t.furnPillow, null)
}

/** 9. wall_art (2×1, wall): slim wood frame bar against wall with centred light canvas strip. */
const wallArt: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const fh = h * 0.28
  const fx = w * 0.06
  const fw = w - fx * 2
  roundBox(dc, fx, 0, fw, fh, fh * 0.22)
  fillStroke(dc, t.furnWood, t.furnStroke)
  roundBox(dc, w * 0.16, fh * 0.22, w * 0.68, fh * 0.56, fh * 0.12)
  fillStroke(dc, t.furnBedding, null)
  line(dc, w * 0.3, fh * 0.5, w * 0.7, fh * 0.5, t.furnStrokeMuted, dc.lineDetail * 0.75)
}

export const APPLIANCES_DECOR_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  fridge,
  shower,
  sink,
  floor_lamp: floorLamp,
  vase_flower: vaseFlower,
  coffee_machine: coffeeMachine,
  wall_ac: wallAc,
  wall_tv: wallTv,
  wall_art: wallArt,
}
