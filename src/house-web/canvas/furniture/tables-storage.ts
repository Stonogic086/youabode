import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

/**
 * Tables & storage renderers (7 items) — following `hero-exemplars.ts` conventions.
 * Front edge is always y = h; colours come strictly from `dc.tokens`.
 */

function drawWoodBox(dc: FurnitureDrawContext, radiusRatio = 0.07): number {
  const r = Math.min(dc.w, dc.h) * radiusRatio
  roundBox(dc, 0, 0, dc.w, dc.h, r)
  fillStroke(dc, dc.tokens.furnWood, dc.tokens.furnStroke)
  return r
}

/** 1. dining_table (2×4): vertical timber tabletop with four-sided fine inset frame. */
const diningTable: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = drawWoodBox(dc, 0.06)
  const m = Math.min(w, h) * 0.09
  roundBox(dc, m, m, w - m * 2, h - m * 2, r * 0.5)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.85)
}

/** 2. extensible_table (2×2): square timber top with faint dashed centre extension seam. */
const extensibleTable: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const r = drawWoodBox(dc, 0.06)
  const m = Math.min(w, h) * 0.09
  ctx.save()
  ctx.globalAlpha = 0.5
  roundBox(dc, m, m, w - m * 2, h - m * 2, r * 0.5)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.75)
  ctx.globalAlpha = 0.75
  ctx.setLineDash([3, 3])
  line(dc, w / 2, m, w / 2, h - m, t.furnStrokeMuted, dc.lineDetail * 0.9)
  ctx.restore()
}

function drawDoubleDoorFront(dc: FurnitureDrawContext, doorY: number, handleOffset: number): void {
  const { w, h, tokens: t } = dc
  line(dc, 0, doorY, w, doorY, t.furnStrokeMuted, dc.lineDetail * 0.9)
  line(dc, w / 2, doorY, w / 2, h, t.furnStroke, dc.lineDetail)
  for (const x of [w / 2 - handleOffset, w / 2 + handleOffset]) {
    line(dc, x, doorY + (h - doorY) * 0.3, x, h - (h - doorY) * 0.25, t.furnStroke, dc.lineDetail)
  }
}

/** 3. wardrobe (4×2): timber cabinet top, double-door front seam and dashed hanging rod inside. */
const wardrobe: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  drawWoodBox(dc, 0.06)
  drawDoubleDoorFront(dc, h * 0.82, w * 0.04)
  const mx = w * 0.08
  ctx.save()
  ctx.setLineDash([3, 3])
  line(dc, mx, h * 0.42, w - mx, h * 0.42, t.furnStrokeMuted, dc.lineDetail)
  ctx.restore()
}

/** 4. bookshelf (2×1): timber shelf body with inner rim and three short vertical book-spine dividers. */
const bookshelf: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = drawWoodBox(dc, 0.08)
  const m = Math.min(w, h) * 0.14
  roundBox(dc, m, m, w - m * 2, h - m * 2, r * 0.4)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.75)
  for (const fx of [0.27, 0.46, 0.71]) {
    line(dc, w * fx, h * 0.27, w * fx, h * 0.75, t.furnStrokeMuted, dc.lineDetail)
  }
}

/** 5. tv_stand (4×1): slim timber console with three-drawer front dividers and handle ticks. */
const tvStand: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = drawWoodBox(dc, 0.08)
  const m = h * 0.14
  const door = h * 0.74
  roundBox(dc, m, m, w - m * 2, door - m * 1.8, r * 0.4)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.75)
  line(dc, 0, door, w, door, t.furnStrokeMuted, dc.lineDetail * 0.85)
  for (const fx of [1 / 3, 2 / 3]) line(dc, w * fx, door, w * fx, h, t.furnStroke, dc.lineDetail)
  const pullW = w * 0.05
  const pullY = door + (h - door) * 0.55
  for (const fx of [1 / 6, 0.5, 5 / 6]) {
    line(dc, w * fx - pullW / 2, pullY, w * fx + pullW / 2, pullY, t.furnStrokeMuted, dc.lineDetail * 0.9)
  }
}

/** 6. shoe_cabinet (2×1): shallow timber cabinet with inset top border and double-door front seam. */
const shoeCabinet: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const r = drawWoodBox(dc, 0.08)
  const m = h * 0.14
  const door = h * 0.78
  roundBox(dc, m, m, w - m * 2, door - m * 1.8, r * 0.4)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail * 0.75)
  drawDoubleDoorFront(dc, door, w * 0.07)
}

/** 7. kitchen_counter (2×1, modular): ceramic worktop with continuous rear backsplash line. */
const kitchenCounter: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.05)
  fillStroke(dc, t.furnCeramic, t.furnStroke)
  line(dc, 0, h * 0.14, w, h * 0.14, t.furnStrokeMuted, dc.lineDetail)
  ctx.save()
  ctx.globalAlpha = 0.55
  line(dc, 0, h * 0.88, w, h * 0.88, t.furnStrokeMuted, dc.lineDetail * 0.75)
  ctx.restore()
}

export const TABLES_STORAGE_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  dining_table: diningTable,
  extensible_table: extensibleTable,
  wardrobe,
  bookshelf,
  tv_stand: tvStand,
  shoe_cabinet: shoeCabinet,
  kitchen_counter: kitchenCounter,
}
