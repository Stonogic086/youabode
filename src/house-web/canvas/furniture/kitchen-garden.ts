import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

// Panel coordinates are fractions of the drawable footprint. Circular fittings use
// pixel radii so burners, lids and drains stay round on rectangular worktops.
function panel(dc: FurnitureDrawContext, x: number, y: number, width: number, height: number,
  radius: number, fill: string | null, detail = false): void {
  roundBox(dc, x * dc.w, y * dc.h, width * dc.w, height * dc.h, radius * dc.h)
  fillStroke(dc, fill, detail ? dc.tokens.furnStrokeMuted : dc.tokens.furnStroke, detail ? dc.lineDetail : dc.lineMain)
}

function disc(dc: FurnitureDrawContext, x: number, y: number, radius: number, fill: string | null, detail = false): void {
  dc.ctx.beginPath()
  dc.ctx.arc(x, y, radius, 0, 2 * Math.PI)
  fillStroke(dc, fill, detail ? dc.tokens.furnStrokeMuted : dc.tokens.furnStroke, detail ? dc.lineDetail : dc.lineMain)
}

function liddedPot(dc: FurnitureDrawContext, x: number, y: number, r: number): void {
  const { tokens: t } = dc
  for (const side of [-1, 1]) {
    roundBox(dc, x + (side === -1 ? -1.36 : 0.91) * r, y - r * 0.19, r * 0.45, r * 0.38, r * 0.14)
    fillStroke(dc, t.furnAppliance, t.furnStroke, dc.lineDetail)
  }
  disc(dc, x, y, r, t.furnAppliance)
  disc(dc, x, y, r * 0.8, t.furnGlass, true)
  disc(dc, x, y, r * 0.16, t.furnStroke)
}

const gasStove: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 1, 0.09, t.furnAppliance)
  const x = w * 0.25, y = h * 0.42, r = h * 0.26
  disc(dc, x, y, r, null)
  disc(dc, x, y, r * 0.4, t.furnStrokeMuted, true)
  for (let i = 0; i < 4; i++) {
    const angle = (i + 0.5) * Math.PI / 2
    const dx = r * Math.cos(angle), dy = r * Math.sin(angle)
    line(dc, x + dx * 0.56, y + dy * 0.56, x + dx * 1.2, y + dy * 1.2, t.furnStroke, dc.lineMain)
  }
  liddedPot(dc, w * 0.73, y, h * 0.29)
  line(dc, w * 0.06, h * 0.77, w * 0.94, h * 0.77, t.furnStrokeMuted)
  for (const knob of [0.4, 0.6]) {
    disc(dc, w * knob, h * 0.88, h * 0.069, t.furnCeramic, true)
    line(dc, w * knob, h * 0.88, w * knob, h * 0.83, t.furnStroke)
  }
}

const cookwareSet: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const x = w * 0.24, y = h * 0.5, r = h * 0.43
  for (const size of [1, 0.73, 0.46]) disc(dc, x, y, r * size, t.furnAppliance, size !== 1)
  // The long angled handle and the short helper grip sit behind the wok rim.
  line(dc, w * 0.76, h * 0.44, w * 0.97, h * 0.11, t.furnStroke, dc.lineMain * 2)
  panel(dc, 0.49, 0.53, 0.09, 0.13, 0.05, t.furnAppliance, true)
  disc(dc, w * 0.68, h * 0.57, h * 0.32, t.furnAppliance)
  disc(dc, w * 0.68, h * 0.57, h * 0.19, null, true)
}

const knifeSet: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  for (let i = 0; i < 4; i++) {
    const x = 0.12 + i * 0.215, top = i * 0.022
    panel(dc, x, top, 0.105, 0.34 - top, 0.044, t.furnStrokeMuted)
    line(dc, w * (x + 0.02), h * 0.17, w * (x + 0.085), h * 0.17, t.furnAppliance)
  }
  panel(dc, 0.025, 0.26, 0.95, 0.24, 0.05, t.furnWood)
  line(dc, w * 0.08, h * 0.34, w * 0.92, h * 0.34, t.furnStrokeMuted)
}

const sinkKitchen: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 1, 0.11, t.furnAppliance)
  for (const x of [0.045, 0.525]) {
    panel(dc, x, 0.19, 0.43, 0.72, 0.12, t.furnCeramic, true)
    disc(dc, w * (x + 0.215), h * 0.60, h * 0.063, t.furnAppliance, true)
  }
  disc(dc, w * 0.5, h * 0.09, h * 0.052, t.furnAppliance, true)
  ctx.beginPath()
  ctx.moveTo(w * 0.5, h * 0.09)
  ctx.quadraticCurveTo(w * 0.64, h * 0.015, w * 0.62, h * 0.36)
  fillStroke(dc, null, t.furnStroke)
}

const ovenMicrowave: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 0.6, 0.06, t.furnAppliance)
  panel(dc, 0.05, 0.06, 0.66, 0.39, 0.035, t.furnGlass, true)
  panel(dc, 0.77, 0.07, 0.16, 0.09, 0.02, t.furnStrokeMuted, true)
  disc(dc, w * 0.85, h * 0.31, h * 0.065, t.furnCeramic, true)
  line(dc, w * 0.13, h * 0.51, w * 0.64, h * 0.51, t.furnStroke, dc.lineMain)
}

const riceCooker: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.05, 0.03, 0.9, 0.94, 0.25, t.furnAppliance)
  panel(dc, 0.12, 0.07, 0.76, 0.64, 0.22, t.furnCeramic, true)
  disc(dc, w * 0.68, h * 0.27, h * 0.083, t.furnStrokeMuted, true)
  panel(dc, 0.33, 0.74, 0.34, 0.09, 0.025, t.furnGlass, true)
  panel(dc, 0.42, 0.86, 0.16, 0.055, 0.02, t.furnCeramic, true)
}

const kettle: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0.67, 0.26, 0.31, 0.48, 0.13, null)
  ctx.beginPath()
  ctx.moveTo(w * 0.25, h * 0.28)
  ctx.lineTo(w * 0.015, h * 0.24)
  ctx.lineTo(w * 0.18, h * 0.57)
  ctx.closePath()
  fillStroke(dc, t.furnAppliance, t.furnStroke)
  disc(dc, w * 0.46, h * 0.51, h * 0.33, t.furnAppliance)
  disc(dc, w * 0.46, h * 0.51, h * 0.22, t.furnCeramic, true)
  disc(dc, w * 0.46, h * 0.51, h * 0.063, t.furnStrokeMuted, true)
}

const cuttingBoard: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  // Punch the carrying slot through the timber so its centre shows the actual worktop.
  roundBox(dc, 0.03 * w, 0.07 * h, 0.94 * w, 0.86 * h, 0.1 * h)
  ctx.moveTo(w * 0.63, h * 0.22)
  ctx.ellipse(w * 0.5, h * 0.22, w * 0.13, h * 0.045, 0, 0, 2 * Math.PI)
  ctx.fillStyle = t.furnWood
  ctx.fill('evenodd')
  fillStroke(dc, null, t.furnStroke)
  panel(dc, 0.11, 0.33, 0.78, 0.52, 0.065, null, true)
  line(dc, w * 0.23, h * 0.63, w * 0.56, h * 0.59, t.furnStrokeMuted)
}

const rangeHood: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.32, 0, 0.36, 0.48, 0.045, t.furnAppliance)
  panel(dc, 0, 0.4, 1, 0.48, 0.08, t.furnAppliance)
  panel(dc, 0.1, 0.49, 0.8, 0.16, 0.03, t.furnStrokeMuted, true)
  for (const x of [0.59, 0.69, 0.79]) disc(dc, w * x, h * 0.75, h * 0.033, t.furnCeramic, true)
}

const waterDispenser: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.05, 0.015, 0.9, 0.97, 0.12, t.furnAppliance)
  disc(dc, w * 0.5, h * 0.39, h * 0.31, t.furnGlass)
  disc(dc, w * 0.5, h * 0.39, h * 0.21, null, true)
  panel(dc, 0.22, 0.76, 0.19, 0.12, 0.03, t.furnPlantPot, true)
  panel(dc, 0.59, 0.76, 0.19, 0.12, 0.03, t.furnGlass, true)
}

const trashBin: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.32, 0.76, 0.36, 0.22, 0.055, t.furnAppliance, true)
  panel(dc, 0.09, 0.035, 0.82, 0.84, 0.21, t.furnAppliance)
  panel(dc, 0.16, 0.1, 0.68, 0.69, 0.16, t.furnCeramic, true)
  line(dc, w * 0.17, h * 0.45, w * 0.83, h * 0.45, t.furnStrokeMuted)
}

function foliage(dc: FurnitureDrawContext, x: number, y: number, r: number, flowering: boolean): void {
  const { ctx, tokens: t } = dc
  for (let i = 0; i < 5; i++) {
    const angle = 2 * Math.PI * i / 5 - Math.PI / 2
    const cx = x + Math.cos(angle) * r * 0.45, cy = y + Math.sin(angle) * r * 0.45
    ctx.beginPath()
    ctx.ellipse(cx, cy, r * 0.54, r * 0.28, angle, 0, 2 * Math.PI)
    fillStroke(dc, t.furnPlantLeaf, t.furnStrokeMuted, dc.lineDetail * 0.7)
  }
  if (flowering) {
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2
      disc(dc, x + r * 0.18 * Math.cos(a), y + r * 0.18 * Math.sin(a), r * 0.17, t.furnPillow, true)
    }
    disc(dc, x, y, r * 0.13, t.furnFacingIndicator, true)
  }
}

const flowerBed: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0, 0.02, 1, 0.96, 0.04, t.furnWood)
  panel(dc, 0.06, 0.15, 0.88, 0.70, 0.025, t.furnPlantPot, true)
  for (const x of [0.005, 0.92]) {
    for (const y of [0.015, 0.83]) panel(dc, x, y, 0.075, 0.15, 0.02, t.furnWood, true)
  }
  for (const [x, y] of [[0.23, 0.53], [0.5, 0.42], [0.77, 0.55]] as const) foliage(dc, x*w, y*h, h*0.28, true)
}

const flowerStand: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  panel(dc, 0.01, 0.05, 0.78, 0.44, 0.03, t.furnWood)
  panel(dc, 0.15, 0.5, 0.84, 0.45, 0.03, t.furnWood)
  for (const [x, y, r] of [[0.18, 0.27, 0.2], [0.55, 0.26, 0.23], [0.75, 0.7, 0.25]] as const) {
    disc(dc, x*w, y*h, r*h, t.furnPlantPot, true)
    foliage(dc, x*w, y*h, r*h*0.9, false)
  }
}

const washingMachine: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0, 1, 1, 0.09, t.furnAppliance)
  disc(dc, w * 0.5, h * 0.41, h * 0.32, t.furnCeramic)
  disc(dc, w * 0.5, h * 0.41, h * 0.26, t.furnGlass, true)
  ctx.beginPath()
  ctx.arc(w * 0.5, h * 0.41, h * 0.20, Math.PI, Math.PI * 1.48)
  fillStroke(dc, null, t.furnStrokeMuted, dc.lineDetail)
  line(dc, w * 0.03, h * 0.77, w * 0.97, h * 0.77, t.furnStrokeMuted)
  panel(dc, 0.11, 0.83, 0.32, 0.085, 0.02, t.furnGlass, true)
  disc(dc, w * 0.77, h * 0.88, h * 0.065, t.furnCeramic, true)
  line(dc, w * 0.77, h * 0.88, w * 0.8, h * 0.85, t.furnStroke)
}

const dryingRack: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  panel(dc, 0, 0.06, 1, 0.88, 0.07, null)
  for (const x of [0.24, 0.76]) line(dc, w * x, h * 0.08, w * x, h * 0.92, t.furnStroke)
  for (let i = 1; i <= 5; i++) {
    const y = h * (0.065 + i * 0.145)
    line(dc, w * 0.025, y, w * 0.975, y, t.furnStrokeMuted)
  }
  for (const x of [0.12, 0.57]) {
    ctx.beginPath()
    ctx.moveTo(w * x, h * 0.36)
    ctx.lineTo(w * (x + 0.15), h * 0.36)
    ctx.lineTo(w * (x + 0.17), h * 0.78)
    ctx.quadraticCurveTo(w * (x + 0.09), h * 0.7, w * (x + 0.02), h * 0.8)
    ctx.closePath()
    fillStroke(dc, t.furnBedding, t.furnStrokeMuted, dc.lineDetail)
  }
}

export const KITCHEN_GARDEN_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  gas_stove: gasStove,
  cookware_pot: dc => liddedPot(dc, dc.w / 2, dc.h / 2, Math.min(dc.w, dc.h) * 0.35),
  cookware_set: cookwareSet,
  knife_set: knifeSet,
  sink_kitchen: sinkKitchen,
  oven_microwave: ovenMicrowave,
  rice_cooker: riceCooker,
  kettle,
  cutting_board: cuttingBoard,
  range_hood: rangeHood,
  water_dispenser: waterDispenser,
  trash_bin: trashBin,
  flower_bed: flowerBed,
  flower_stand: flowerStand,
  washing_machine: washingMachine,
  drying_rack: dryingRack,
}
