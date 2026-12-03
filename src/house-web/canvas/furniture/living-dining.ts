import { SEATING_BEDROOM_RENDERERS } from './seating-bedroom.ts'
import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

function cushion(dc: FurnitureDrawContext, x: number, y: number, w: number, h: number, fill: string, stroke = dc.tokens.furnStrokeMuted): void {
  roundBox(dc, x, y, w, h, Math.min(w, h) * 0.24)
  fillStroke(dc, fill, stroke, dc.lineDetail)
}

const sofaTwoSeat: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, h * 0.1)
  fillStroke(dc, t.furnFabric, t.furnStroke)
  cushion(dc, w * 0.025, h * 0.035, w * 0.95, h * 0.22, t.furnFabric)
  // Both cushions reach the open right end; only the left end has an arm.
  for (const x of [0.13, 0.56]) cushion(dc, w * x, h * 0.27, w * 0.425, h * 0.68, t.furnFabric)
  cushion(dc, w * 0.014, h * 0.25, w * 0.105, h * 0.68, t.furnBedding)
}

const sofaChaise: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, w * 0.13)
  fillStroke(dc, t.furnFabric, t.furnStroke)
  cushion(dc, w * 0.025, h * 0.025, w * 0.95, h * 0.17, t.furnFabric)
  cushion(dc, w * 0.015, h * 0.20, w * 0.81, h * 0.76, t.furnFabric)
  cushion(dc, w * 0.84, h * 0.15, w * 0.14, h * 0.5, t.furnBedding)
  ctx.save()
  ctx.translate(w * 0.61, h * 0.26)
  ctx.rotate(0.19)
  cushion(dc, -w * 0.18, -h * 0.09, w * 0.36, h * 0.18, t.furnPillow)
  ctx.restore()
}

const standingAc: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  roundBox(dc, w * 0.1, 0, w * 0.8, h, w * 0.25)
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.25, w * 0.27, h * 0.16, 0, 0, 2 * Math.PI)
  fillStroke(dc, t.furnCeramic, t.furnStrokeMuted, dc.lineDetail)
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.25, w * 0.17, h * 0.085, 0, 0, 2 * Math.PI)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail)
  roundBox(dc, w * 0.24, h * 0.49, w * 0.52, h * 0.38, h * 0.07)
  fillStroke(dc, t.furnGlass, t.furnStrokeMuted, dc.lineDetail)
  for (const x of [0.34, 0.45, 0.56, 0.67]) line(dc, w * x, h * 0.54, w * x, h * 0.82, t.furnStrokeMuted)
}

function keyboard(dc: FurnitureDrawContext, x: number, y: number, w: number, h: number): void {
  const { ctx, tokens: t } = dc
  roundBox(dc, x, y, w, h, h * 0.09)
  // The blueprint theme's pillow tint is translucent: back the keys so the black case doesn't show through.
  fillStroke(dc, t.furnStroke, null)
  fillStroke(dc, t.furnPillow, t.furnStroke, dc.lineDetail)
  // Keep the two/three black-key pattern legible even at catalog thumbnail size.
  const whiteKeys = w >= 72 ? 21 : 14
  const keyWidth = w / whiteKeys
  for (let i = 1; i < whiteKeys; i++) {
    const left = x + i * keyWidth
    line(dc, left, y, left, y + h, t.furnStrokeMuted, Math.min(dc.lineDetail, keyWidth * 0.22))
    if (i % 7 !== 0 && i % 7 !== 3) {
      ctx.fillStyle = t.furnPianoBody
      ctx.fillRect(left - keyWidth * 0.28, y, keyWidth * 0.56, h * 0.58)
    }
  }
}

function pianoBench(dc: FurnitureDrawContext, width: number, y: number, height: number): void {
  const { w, tokens: t } = dc
  const x = (w - width) / 2
  roundBox(dc, x, y, width, height, height * 0.18)
  fillStroke(dc, t.furnPianoBody, t.furnStroke)
  const inset = height * 0.11
  cushion(dc, x + inset, y + inset, width - 2 * inset, height - 2 * inset, t.furnPianoLid, t.furnPianoDetail)
  for (const fx of [0.33, 0.66]) {
    const cx = x + width * fx, cy = y + height / 2
    line(dc, cx - inset, cy, cx + inset, cy, t.furnPianoDetail)
  }
}

const uprightPiano: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h * 0.5, h * 0.045)
  fillStroke(dc, t.furnPianoBody, t.furnStroke)
  line(dc, w * 0.045, h * 0.1, w * 0.955, h * 0.1, t.furnPianoDetail)
  keyboard(dc, w * 0.05, h * 0.32, w * 0.90, h * 0.155)
  pianoBench(dc, w * 1.3 / 1.5, h * 0.55, h * 0.4)
}

const grandPiano: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  // The left rim is straight. Two opposing curves form the tail and the concave waist.
  ctx.beginPath()
  ctx.moveTo(0, h * 0.78)
  ctx.lineTo(0, h * 0.17)
  ctx.bezierCurveTo(0, h * 0.02, w * 0.15, 0, w * 0.31, 0)
  ctx.bezierCurveTo(w * 0.59, 0, w * 0.65, h * 0.10, w * 0.61, h * 0.27)
  ctx.bezierCurveTo(w * 0.57, h * 0.45, w * 0.80, h * 0.41, w * 0.95, h * 0.53)
  ctx.quadraticCurveTo(w, h * 0.56, w, h * 0.64)
  ctx.lineTo(w, h * 0.78)
  ctx.quadraticCurveTo(w, h * 0.8, w * 0.97, h * 0.8)
  ctx.lineTo(w * 0.03, h * 0.8)
  ctx.quadraticCurveTo(0, h * 0.8, 0, h * 0.78)
  ctx.closePath()
  fillStroke(dc, t.furnPianoBody, t.furnStroke)

  // Raised lid, curved lip and hinge leave the string bed exposed on the right.
  ctx.beginPath()
  ctx.moveTo(w * 0.045, h * 0.55)
  ctx.lineTo(w * 0.045, h * 0.17)
  ctx.bezierCurveTo(w * 0.055, h * 0.02, w * 0.31, h * 0.008, w * 0.45, h * 0.055)
  ctx.bezierCurveTo(w * 0.54, h * 0.10, w * 0.40, h * 0.29, w * 0.46, h * 0.38)
  ctx.lineTo(w * 0.60, h * 0.55)
  ctx.closePath()
  fillStroke(dc, t.furnPianoLid, t.furnPianoDetail, dc.lineDetail)
  line(dc, w * 0.08, h * 0.16, w * 0.08, h * 0.52, t.furnPianoDetail)
  for (let i = 0; i < 7; i++) {
    const startX = 0.51 + i * 0.027, startY = 0.29 + i * 0.031
    line(dc, w * startX, h * startY, w * (0.69 + i * 0.038), h * 0.62, t.furnPianoDetail, dc.lineDetail * 0.8)
  }
  keyboard(dc, w * 0.04, h * 0.655, w * 0.92, h * 0.115)
  pianoBench(dc, w * 0.9, h * 0.82, h * 0.16)
}

function tableDisc(dc: FurnitureDrawContext, x: number, y: number, radius: number, fill: string | null, detail = false): void {
  dc.ctx.beginPath()
  dc.ctx.arc(x, y, radius, 0, 2 * Math.PI)
  fillStroke(dc, fill, detail ? dc.tokens.furnStrokeMuted : dc.tokens.furnStroke, detail ? dc.lineDetail : dc.lineMain)
}

const diningTableRound: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const x = w / 2, y = h / 2, radius = Math.min(x, y)
  tableDisc(dc, x, y, radius, t.furnWood)
  ctx.beginPath()
  ctx.arc(x, y, radius * 0.94, Math.PI * 0.96, Math.PI * 1.87)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail)
  tableDisc(dc, x, y, radius * 0.55, t.furnGlass)
  tableDisc(dc, x, y, radius * 0.48, null, true)
}

const barCounter: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, h * 0.1)
  fillStroke(dc, t.furnWood, t.furnStroke)
  roundBox(dc, h * 0.1, h * 0.12, w - h * 0.2, h * 0.74, h * 0.07)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail)
  tableDisc(dc, w * 0.79, h * 0.35, h * 0.15, t.furnPlantPot, true)
  tableDisc(dc, w * 0.79, h * 0.35, h * 0.1, t.furnGlass, true)
}

const barStool: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const x = w * 0.5, y = h * 0.52, r = Math.min(w, h) * 0.43
  tableDisc(dc, x, y, r, null, true)
  for (const side of [-1, 1]) line(dc, x + side*r*0.77, y + r*0.59, x + side*r*0.43, y + r*0.28, t.furnStrokeMuted)
  tableDisc(dc, x, y, r * 0.75, t.furnFabric)
  ctx.beginPath()
  ctx.arc(x, y, r * 0.97, Math.PI * 1.16, Math.PI * 1.84)
  ctx.arc(x, y, r * 0.72, Math.PI * 1.84, Math.PI * 1.16, true)
  ctx.closePath()
  fillStroke(dc, t.furnWood, t.furnStroke)
}

const loungeChair: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, w * 0.10, 0, w * 0.8, h, w * 0.15)
  fillStroke(dc, t.furnWood, t.furnStroke)
  cushion(dc, w * 0.16, h * 0.035, w * 0.68, h * 0.92, t.furnBedding)
  for (let i = 0; i < 8; i++) {
    const y = h * (0.32 + i * 0.08)
    line(dc, w * 0.20, y, w * 0.80, y, t.furnStrokeMuted)
  }
  cushion(dc, w * 0.22, h * 0.09, w * 0.56, h * 0.16, t.furnPillow)
  for (const x of [0.045, 0.865]) {
    roundBox(dc, w * x, h * 0.29, w * 0.09, h * 0.43, w * 0.04)
    fillStroke(dc, t.furnWood, t.furnStroke)
  }
}

const balconyTeaTable: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const x = w / 2, y = h / 2, r = Math.min(x, y) * 0.96
  tableDisc(dc, x, y, r, t.furnWood)
  tableDisc(dc, x, y, r * 0.82, null, true)
  ctx.beginPath()
  ctx.arc(w * 0.64, h * 0.46, r * 0.12, -Math.PI / 2, Math.PI / 2)
  fillStroke(dc, null, t.furnStroke, dc.lineDetail)
  tableDisc(dc, w * 0.56, h * 0.46, r * 0.21, t.furnCeramic, true)
}

export const LIVING_DINING_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  sofa_2seat: sofaTwoSeat,
  sofa_chaise: sofaChaise,
  coffee_table_small: SEATING_BEDROOM_RENDERERS.coffee_table!,
  standing_ac: standingAc,
  piano: uprightPiano,
  piano_big: grandPiano,
  dining_table_round: diningTableRound,
  bar_counter: barCounter,
  bar_stool: barStool,
  lounge_chair: loungeChair,
  balcony_tea_table: balconyTeaTable,
}
