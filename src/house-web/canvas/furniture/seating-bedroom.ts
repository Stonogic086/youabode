import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

/**
 * Seating & bedroom renderers (5 items) — following `hero-exemplars.ts` conventions.
 * Front edge is always y = h; colours come strictly from `dc.tokens`.
 */

function drawCenteredCircle(
  dc: FurnitureDrawContext,
  radius: number,
  fill: string | null,
  stroke: string | null,
  lineWidth = dc.lineMain,
): void {
  const { ctx, w, h } = dc
  ctx.beginPath()
  ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2)
  fillStroke(dc, fill, stroke, lineWidth)
}

/** 1. bed_single (2×4): oak frame, warm bedding, single centred pillow, turned-down fold & duvet creases. */
const bedSingle: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = Math.min(w, h) * 0.06
  roundBox(dc, 0, 0, w, h, r)
  fillStroke(dc, t.furnWood, t.furnStroke)
  const head = h * 0.07
  line(dc, 0, head, w, head, t.furnStroke, dc.lineMain)
  const m = w * 0.08
  roundBox(dc, m, head + m * 0.45, w - m * 2, h - head - m * 1.15, r)
  fillStroke(dc, t.furnBedding, t.furnStrokeMuted, dc.lineDetail)
  const pw = w - m * 4.2
  const ph = h * 0.14
  const py = head + m * 1.1
  roundBox(dc, (w - pw) / 2, py, pw, ph, ph * 0.35)
  fillStroke(dc, t.furnPillow, t.furnStrokeMuted, dc.lineDetail)
  const fold = py + ph + m * 0.65
  roundBox(dc, m, fold, w - m * 2, h * 0.075, r * 0.5)
  fillStroke(dc, t.furnPillow, t.furnStrokeMuted, dc.lineDetail)
  const crease = fold + (h - fold) * 0.48
  line(dc, m * 1.6, crease, w * 0.58, crease + h * 0.05, t.furnStrokeMuted, dc.lineDetail * 0.75)
  line(dc, w - m * 1.6, crease + h * 0.08, w * 0.45, crease + h * 0.11, t.furnStrokeMuted, dc.lineDetail * 0.7)
}

/** 2. sofa_single (2×2, seat faces south): fabric U-shaped back & arms, single seat cushion. */
const sofaSingle: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const arm = w * 0.18
  const back = h * 0.28
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.14)
  fillStroke(dc, t.furnFabric, t.furnStroke)
  roundBox(dc, arm * 0.9, back, w - arm * 1.8, h - back - h * 0.06, h * 0.08)
  fillStroke(dc, t.furnFabric, t.furnStrokeMuted, dc.lineDetail)
  line(dc, arm, back, arm, h - h * 0.08, t.furnStroke, dc.lineDetail)
  line(dc, w - arm, back, w - arm, h - h * 0.08, t.furnStroke, dc.lineDetail)
  line(dc, arm, back, w - arm, back, t.furnStroke, dc.lineDetail)
}

/** 3. chair_dining (1×1, seat faces south): narrow wood backrest at north, square fabric cushion. */
const chairDining: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const mx = w * 0.1
  const backH = h * 0.17
  roundBox(dc, mx, h * 0.21, w - mx * 2, h * 0.71, w * 0.14)
  fillStroke(dc, t.furnFabric, t.furnStroke)
  roundBox(dc, mx * 0.85, h * 0.05, w - mx * 1.7, backH, backH * 0.4)
  fillStroke(dc, t.furnWood, t.furnStroke)
}

/** 4. stool (1×1): round timber seat with concentric inner detail ring. */
const stool: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = Math.min(w, h) * 0.38
  drawCenteredCircle(dc, r, t.furnWood, t.furnStroke)
  drawCenteredCircle(dc, r * 0.68, null, t.furnStrokeMuted, dc.lineDetail)
}

/** 5. coffee_table (4×2): rounded timber top with inset rectangular bevel line. */
const coffeeTable: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = Math.min(w, h) * 0.12
  roundBox(dc, 0, 0, w, h, r)
  fillStroke(dc, t.furnWood, t.furnStroke)
  const m = Math.min(w, h) * 0.12
  roundBox(dc, m, m, w - m * 2, h - m * 2, r * 0.6)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.85)
}

export const SEATING_BEDROOM_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  bed_single: bedSingle,
  sofa_single: sofaSingle,
  chair_dining: chairDining,
  stool,
  coffee_table: coffeeTable,
}
