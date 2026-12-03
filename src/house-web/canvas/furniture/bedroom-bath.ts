import { HERO_EXEMPLARS } from './hero-exemplars.ts'
import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

// Drawer fronts, rails and bedding sit inside the same physical frame as the thumbnail.
function panel(dc: FurnitureDrawContext, x: number, y: number, width: number, height: number,
  radius: number, fill: string, detail = false): void {
  roundBox(dc, x * dc.w, y * dc.h, width * dc.w, height * dc.h, radius * Math.min(dc.w, dc.h))
  fillStroke(dc, fill, detail ? dc.tokens.furnStrokeMuted : dc.tokens.furnStroke, detail ? dc.lineDetail : dc.lineMain)
}

const bedQueen: FurnitureRendererFn = dc => {
  // Use the same headboard, two pillows and duvet as the wider double bed.
  HERO_EXEMPLARS.bed_double!(dc)
  const { ctx, w, h, tokens: t } = dc
  const foldY = h * 0.22 + w * 0.104
  ctx.beginPath()
  ctx.moveTo(w * 0.96, foldY)
  ctx.lineTo(w * 0.96, foldY + h * 0.15)
  ctx.quadraticCurveTo(w * 0.87, foldY + h * 0.08, w * 0.74, foldY + h * 0.075)
  ctx.closePath()
  fillStroke(dc, t.furnPillow, t.furnStrokeMuted, dc.lineDetail)
  line(dc, w * 0.77, foldY + h * 0.077, w * 0.94, foldY + h * 0.135, t.furnBedding)
}

const tatamiBed: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 1, 0.035, t.furnWood)
  panel(dc, 0.045, 0.045, 0.815, 0.91, 0.015, t.flooring.tatami.fill, true)
  // Alternating mat orientation: two short mats across the foot and one long mat along the side.
  line(dc, w * 0.05, h * 0.65, w * 0.86, h * 0.65, t.furnStrokeMuted)
  line(dc, w * 0.45, h * 0.65, w * 0.45, h * 0.95, t.furnStrokeMuted)
  for (let i = 1; i < 7; i++) {
    const y = h * (0.65 + i * 0.04)
    line(dc, w * 0.065, y, w * 0.43, y, t.flooring.tatami.pattern)
    const x = w * (0.45 + i * 0.055)
    line(dc, x, h * 0.67, x, h * 0.94, t.flooring.tatami.pattern)
  }
  for (const y of [0.08, 0.52]) {
    panel(dc, 0.875, y, 0.10, 0.40, 0.012, t.furnWood, true)
    line(dc, w * 0.928, h * (y + 0.14), w * 0.928, h * (y + 0.26), t.furnStroke)
  }
  panel(dc, 0.17, 0.10, 0.54, 0.12, 0.05, t.furnPillow, true)
  panel(dc, 0.12, 0.25, 0.65, 0.34, 0.04, t.furnBedding, true)
  line(dc, w * 0.13, h * 0.31, w * 0.76, h * 0.31, t.furnStrokeMuted)
}

const bunkBed: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.025, 0.015, 0.86, 0.97, 0.04, t.furnWood)
  panel(dc, 0.09, 0.055, 0.73, 0.89, 0.055, t.furnBedding, true)
  panel(dc, 0.16, 0.09, 0.59, 0.155, 0.055, t.furnPillow, true)
  panel(dc, 0.12, 0.31, 0.68, 0.56, 0.04, t.furnFabric, true)
  line(dc, w * 0.14, h * 0.39, w * 0.79, h * 0.39, t.furnStrokeMuted)
  // The opening in the right guard rail leads straight onto the ladder.
  panel(dc, 0.025, 0.08, 0.06, 0.84, 0.02, t.furnWood, true)
  panel(dc, 0.82, 0.08, 0.06, 0.48, 0.02, t.furnWood, true)
  for (const x of [0.0, 0.795]) {
    for (const y of [0.0, 0.92]) panel(dc, x, y, 0.115, 0.08, 0.014, t.furnPlantPot)
  }
  for (const x of [0.84, 0.985]) line(dc, w * x, h * 0.59, w * x, h * 0.9, t.furnStroke, dc.lineMain)
  for (const y of [0.62, 0.70, 0.78, 0.86]) line(dc, w * 0.84, h * y, w * 0.985, h * y, t.furnStroke)
}

const nightstand: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.02, 0.02, 0.96, 0.96, 0.09, t.furnWood)
  panel(dc, 0.08, 0.09, 0.84, 0.60, 0.05, t.furnWood, true)
  line(dc, w * 0.045, h * 0.74, w * 0.955, h * 0.74, t.furnStrokeMuted)
  panel(dc, 0.35, 0.80, 0.30, 0.075, 0.03, t.furnAppliance, true)
}

const vanityTable: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0.045, 1, 0.94, 0.075, t.furnWood)
  panel(dc, 0.13, 0, 0.74, 0.23, 0.10, t.furnGlass)
  line(dc, w * 0.25, h * 0.18, w * 0.25 + h * 0.11, h * 0.07, t.furnPillow)
  for (const x of [0.035, 0.515]) {
    panel(dc, x, 0.73, 0.45, 0.21, 0.04, t.furnWood, true)
    line(dc, w * (x + 0.17), h * 0.82, w * (x + 0.28), h * 0.82, t.furnStroke)
  }
  panel(dc, 0.12, 0.36, 0.21, 0.20, 0.04, t.furnFabric, true)
  line(dc, w * 0.145, h * 0.455, w * 0.30, h * 0.455, t.furnStrokeMuted)
  ctx.beginPath()
  ctx.arc(w * 0.82, h * 0.38, h * 0.085, 0, Math.PI * 2)
  fillStroke(dc, t.furnPlantPot, t.furnStrokeMuted, dc.lineDetail)
}

const bathtub: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 1, 0.14, t.furnCeramic)
  panel(dc, 0.067, 0.10, 0.87, 0.80, 0.4, t.furnGlass, true)
  ctx.beginPath()
  ctx.arc(w * 0.19, h * 0.50, h * 0.047, 0, Math.PI * 2)
  fillStroke(dc, t.furnAppliance, t.furnStrokeMuted, dc.lineDetail)
  for (const y of [0.34, 0.66]) {
    ctx.beginPath()
    ctx.arc(w * 0.055, h * y, h * 0.047, 0, Math.PI * 2)
    fillStroke(dc, t.furnAppliance, t.furnStroke, dc.lineDetail)
    line(dc, w * 0.055, h * y, w * 0.055 + h * 0.035, h * y, t.furnStrokeMuted)
  }
  panel(dc, 0.025, 0.46, 0.10, 0.075, 0.033, t.furnAppliance, true)
}

const laundryBasket: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  for (const x of [0.005, 0.805]) panel(dc, x, 0.38, 0.19, 0.24, 0.06, t.furnWood, true)
  panel(dc, 0.09, 0.06, 0.82, 0.88, 0.2, t.furnWood)
  panel(dc, 0.15, 0.12, 0.70, 0.72, 0.15, t.furnBedding, true)
  ctx.save()
  ctx.clip()
  for (let i = -5; i <= 5; i++) {
    const x = w * (0.5 + i * 0.18)
    line(dc, x - w * 0.3, h * 0.1, x + w * 0.3, h * 0.86, t.furnStrokeMuted, dc.lineDetail * 0.7)
    line(dc, x + w * 0.3, h * 0.1, x - w * 0.3, h * 0.86, t.furnStrokeMuted, dc.lineDetail * 0.7)
  }
  ctx.restore()
  ctx.beginPath()
  ctx.moveTo(w * 0.22, h * 0.18)
  ctx.quadraticCurveTo(w * 0.38, h * 0.09, w * 0.65, h * 0.19)
  ctx.lineTo(w * 0.55, h * 0.49)
  ctx.lineTo(w * 0.39, h * 0.41)
  ctx.lineTo(w * 0.25, h * 0.46)
  ctx.closePath()
  fillStroke(dc, t.furnFabric, t.furnStrokeMuted, dc.lineDetail)
}

const mopSink: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 1, 0.14, t.furnCeramic)
  panel(dc, 0.12, 0.20, 0.76, 0.67, 0.12, t.furnGlass, true)
  panel(dc, 0.445, 0.025, 0.11, 0.28, 0.05, t.furnAppliance, true)
  ctx.beginPath()
  ctx.arc(w * 0.5, h * 0.56, w * 0.105, 0, Math.PI * 2)
  fillStroke(dc, t.furnAppliance, t.furnStrokeMuted, dc.lineDetail)
  for (const x of [0.47, 0.53]) line(dc, w * x, h * 0.50, w * x, h * 0.62, t.furnStrokeMuted)
}

const waterHeater: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 0.4, 0.06, t.furnAppliance)
  ctx.beginPath()
  ctx.ellipse(w * 0.24, h * 0.12, w * 0.095, h * 0.075, 0, 0, Math.PI * 2)
  fillStroke(dc, t.furnCeramic, t.furnStrokeMuted, dc.lineDetail)
  for (const x of [0.70, 0.77, 0.84]) {
    line(dc, w * x, h * 0.065, w * x, h * 0.155, t.furnStrokeMuted)
  }
  panel(dc, 0.40, 0.22, 0.31, 0.09, 0.025, t.furnGlass, true)
  line(dc, w * 0.47, h * 0.265, w * 0.60, h * 0.265, t.furnStrokeMuted)
}

export const BEDROOM_BATH_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  bed_queen: bedQueen,
  tatami_bed: tatamiBed,
  bunk_bed: bunkBed,
  nightstand,
  vanity_table: vanityTable,
  bathtub,
  laundry_basket: laundryBasket,
  mop_sink: mopSink,
  water_heater: waterHeater,
}
