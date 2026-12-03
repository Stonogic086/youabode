import { HERO_EXEMPLARS } from './hero-exemplars.ts'
import { fillStroke, line, roundBox } from './types.ts'
import type { FurnitureDrawContext, FurnitureRendererFn } from './types.ts'

// Fractional coordinates keep small parts aligned at thumbnail and export sizes.
// Only geometry scales with the footprint. Pen widths come from the shared frame.
function shapes(dc: FurnitureDrawContext) {
  const { ctx, w, h, tokens: t, lineDetail, lineMain } = dc
  const unit = Math.min(w, h)
  function box(x: number, y: number, width: number, height: number, r: number, fill: string, main = false) {
    roundBox(dc, x * w, y * h, width * w, height * h, r * unit)
    fillStroke(dc, fill, main ? t.furnStroke : t.furnStrokeMuted, main ? lineMain : lineDetail)
  }
  function oval(x: number, y: number, rx: number, ry: number, fill: string | null, angle = 0, main = false) {
    ctx.beginPath()
    ctx.ellipse(x * w, y * h, rx * w, ry * h, angle, 0, Math.PI * 2)
    fillStroke(dc, fill, main ? t.furnStroke : t.furnStrokeMuted, main ? lineMain : lineDetail)
  }
  function seam(x: number, y: number, endX: number, endY: number, color = t.furnStrokeMuted) {
    line(dc, x * w, y * h, endX * w, endY * h, color)
  }
  return { box, oval, seam }
}

const deskLarge: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, seam } = shapes(dc)
  box(0, 0, 1, 1, 0.06, t.furnWood, true)
  box(0.07, 0.18, 0.61, 0.60, 0.035, t.furnFabric)
  box(0.74, 0.08, 0.20, 0.84, 0.03, t.furnWood)
  for (const y of [0.36, 0.64]) seam(0.75, y, 0.93, y)
  for (const y of [0.23, 0.51, 0.79]) seam(0.81, y, 0.87, y, t.furnStroke)
  seam(0.07, 0.86, 0.64, 0.86)
}

const bookshelfWide: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, seam } = shapes(dc)
  box(0, 0, 1, 1, 0.03, t.furnWood, true)
  const covers = [t.furnFabric, t.furnBedding, t.furnPlantPot, t.furnGlass]
  for (let bay = 0; bay < 4; bay++) {
    const x = bay * 0.245 + 0.018
    box(x, 0.18, 0.23, 0.70, 0.01, t.furnPillow)
    for (let book = 0; book < 4; book++) {
      const index = (bay + book) % covers.length
      const top = 0.23 + index * 0.06
      const left = x + 0.009 + book * 0.05
      box(left, top, 0.045, 0.84 - top, 0.012, covers[index]!)
      seam(left + 0.008, 0.72, left + 0.036, 0.72)
    }
  }
  seam(0.018, 0.12, 0.982, 0.12)
}

const gamingChair: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const { box, oval, seam } = shapes(dc)
  for (let leg = 0; leg < 5; leg++) {
    const angle = -Math.PI / 2 + 2 * Math.PI * leg / 5
    const x = 0.5 + Math.cos(angle) * 0.45
    const y = 0.52 + Math.sin(angle) * 0.50
    seam(0.5, 0.52, x, y, t.furnStroke)
    oval(x, y, 0.035, 0.02, t.furnAppliance, angle)
  }
  box(0.22, 0.36, 0.56, 0.46, 0.13, t.furnFabric, true)
  ctx.beginPath()
  ctx.moveTo(w * 0.17, h * 0.38)
  ctx.lineTo(w * 0.22, h * 0.09)
  ctx.quadraticCurveTo(w * 0.50, -h * 0.035, w * 0.78, h * 0.09)
  ctx.lineTo(w * 0.83, h * 0.38)
  ctx.lineTo(w * 0.68, h * 0.53)
  ctx.lineTo(w * 0.32, h * 0.53)
  ctx.closePath()
  fillStroke(dc, t.furnFabric, t.furnStroke)
  box(0.34, 0.135, 0.32, 0.10, 0.05, t.furnPillow)
  box(0.31, 0.38, 0.38, 0.10, 0.045, t.furnBedding)
  for (const x of [0.09, 0.80]) box(x, 0.45, 0.11, 0.27, 0.05, t.furnAppliance)
}

function drawKeyboard(dc: FurnitureDrawContext, x: number, y: number, width: number, height: number) {
  const { tokens: t } = dc
  const { box, seam } = shapes(dc)
  box(x, y, width, height, 0.035, t.furnAppliance)
  for (let row = 1; row < 3; row++) seam(x + width * 0.06, y + height * row / 3, x + width * 0.94, y + height * row / 3)
  for (let col = 1; col < 6; col++) seam(x + width * col / 6, y + height * 0.12, x + width * col / 6, y + height * 0.85)
}

const desktopPc: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, oval, seam } = shapes(dc)
  box(0.26, 0.18, 0.10, 0.24, 0.02, t.furnAppliance)
  box(0.18, 0.38, 0.27, 0.09, 0.04, t.furnAppliance)
  box(0.02, 0.03, 0.65, 0.20, 0.055, t.furnGlass, true)
  seam(0.04, 0.18, 0.65, 0.18, t.furnStroke)
  drawKeyboard(dc, 0.025, 0.56, 0.51, 0.31)
  oval(0.64, 0.72, 0.054, 0.155, t.furnCeramic)
  seam(0.64, 0.595, 0.64, 0.69)
  box(0.77, 0.015, 0.22, 0.97, 0.065, t.furnAppliance, true)
  box(0.80, 0.12, 0.16, 0.49, 0.05, t.furnGlass)
  for (let i = 1; i < 5; i++) seam(0.814, 0.12 + i * 0.10, 0.945, 0.12 + i * 0.10)
  for (const x of [0.845, 0.91]) seam(x, 0.15, x, 0.57)
  oval(0.88, 0.79, 0.019, 0.04, t.furnPlantLeaf)
}

const laptop: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, seam } = shapes(dc)
  box(0.06, 0.19, 0.88, 0.69, 0.07, t.furnAppliance, true)
  box(0.07, 0.08, 0.86, 0.18, 0.035, t.furnGlass, true)
  seam(0.14, 0.21, 0.86, 0.21)
  drawKeyboard(dc, 0.14, 0.34, 0.72, 0.27)
  box(0.37, 0.68, 0.26, 0.13, 0.025, t.furnAppliance)
}

const bookStack: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, seam } = shapes(dc)
  for (const left of [0.02, 0.52]) {
    box(left, 0.11, 0.46, 0.78, 0.025, t.furnAppliance, true)
    for (let i = 0; i < 3; i++) {
      const x = left + 0.065 + i * 0.11
      const top = 0.19 + i * 0.065
      box(x, top, 0.098, 0.81 - top, 0.012, [t.furnPlantPot, t.furnFabric, t.furnWood][i]!)
      seam(x + 0.015, top + 0.08, x + 0.080, top + 0.08)
    }
    seam(left + 0.035, 0.17, left + 0.035, 0.83, t.furnStroke)
  }
}

const books: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const { box, seam } = shapes(dc)
  for (const [x, y, angle, cover] of [[0.47, 0.56, -0.15, t.furnPlantPot], [0.53, 0.43, 0.13, t.furnFabric]] as const) {
    ctx.save()
    ctx.translate(x * w, y * h)
    ctx.rotate(angle)
    box(-0.33, -0.30, 0.66, 0.69, 0.04, cover, true)
    box(-0.28, 0.27, 0.58, 0.075, 0.018, t.furnPillow)
    box(-0.33, -0.33, 0.66, 0.62, 0.035, cover)
    seam(-0.23, -0.31, -0.23, 0.265)
    seam(-0.10, -0.12, 0.17, -0.12)
    ctx.restore()
  }
}

const tableLamp: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { oval, seam } = shapes(dc)
  oval(0.50, 0.54, 0.35, 0.39, t.furnWood)
  oval(0.50, 0.48, 0.43, 0.43, t.furnBedding, 0, true)
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI * i / 4
    seam(0.50, 0.48, 0.50 + Math.cos(angle) * 0.40, 0.48 + Math.sin(angle) * 0.40)
  }
  oval(0.50, 0.48, 0.085, 0.085, t.furnFacingIndicator)
}

const wallMirror: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  const { box, seam } = shapes(dc)
  box(0, 0, 1, 0.24, 0.065, t.furnWood, true)
  box(0.035, 0.035, 0.93, 0.17, 0.035, t.furnGlass)
  for (const x of [0.23, 0.28, 0.74]) seam(x, 0.18, x + h / w * 0.12, 0.06, t.furnPillow)
}

const wallClock: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { oval, seam } = shapes(dc)
  oval(0.50, 0.23, 0.43, 0.23, t.furnWood, 0, true)
  oval(0.50, 0.22, 0.37, 0.18, t.furnPillow)
  for (let i = 0; i < 12; i++) {
    const angle = Math.PI * i / 6
    const x = Math.cos(angle), y = Math.sin(angle)
    seam(0.50 + x * 0.30, 0.22 + y * 0.14, 0.50 + x * 0.34, 0.22 + y * 0.16)
  }
  seam(0.36, 0.13, 0.50, 0.22, t.furnStroke)
  seam(0.50, 0.22, 0.69, 0.12, t.furnStroke)
}

const catTree: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, oval, seam } = shapes(dc)
  box(0.01, 0.05, 0.98, 0.90, 0.12, t.furnFabric, true)
  for (const [x, y, r] of [[0.28, 0.58, 0.33], [0.70, 0.43, 0.39]] as const) {
    const rx = r * dc.h / dc.w
    oval(x, y, rx, r, t.furnBedding, 0, true)
    oval(x, y, rx * 0.76, r * 0.76, t.furnFabric)
    oval(x, y, rx * 0.25, r * 0.25, t.furnWood)
    seam(x - rx * 0.14, y + r * 0.14, x + rx * 0.14, y - r * 0.14)
  }
}

const petBed: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const { oval } = shapes(dc)
  oval(0.5, 0.5, 0.48, 0.43, t.furnBedding, 0, true)
  oval(0.5, 0.5, 0.37, 0.32, t.furnPillow)
  ctx.save()
  ctx.setLineDash([w * 0.055, w * 0.045])
  oval(0.5, 0.5, 0.42, 0.37, null)
  ctx.restore()
  if (dc.entity.petVariant === 'cat') {
    oval(0.48, 0.54, 0.235, 0.18, t.furnWood, -0.25, true)
    ctx.beginPath()
    ctx.ellipse(w * 0.47, h * 0.53, w * 0.195, h * 0.148, -0.25, 0.17, Math.PI * 1.09)
    fillStroke(dc, null, t.furnFacingIndicator, dc.lineMain)
    oval(0.63, 0.44, 0.125, 0.115, t.furnWood, 0, true)
    for (const x of [0.53, 0.65]) {
      ctx.beginPath()
      ctx.moveTo(w * x, h * 0.41)
      ctx.lineTo(w * (x + 0.006), h * 0.295)
      ctx.lineTo(w * (x + 0.086), h * 0.38)
      ctx.closePath()
      fillStroke(dc, t.furnWood, t.furnStroke, dc.lineDetail)
    }
  } else if (dc.entity.petVariant === 'dog') {
    oval(0.30, 0.44, 0.063, 0.086, t.furnWood, -0.50)
    oval(0.47, 0.53, 0.21, 0.17, t.furnPlantPot, -0.12, true)
    oval(0.61, 0.44, 0.12, 0.13, t.furnWood, 0, true)
    oval(0.53, 0.43, 0.048, 0.093, t.furnPlantPot, 0.21)
    oval(0.68, 0.40, 0.045, 0.081, t.furnPlantPot, -0.37)
    oval(0.66, 0.54, 0.084, 0.057, t.furnWood, 0.4)
    oval(0.71, 0.56, 0.020, 0.018, t.furnStroke)
  }
}

const teaSet: FurnitureRendererFn = dc => {
  const { ctx, w, h, tokens: t } = dc
  const { box, oval } = shapes(dc)
  box(0.02, 0.10, 0.96, 0.80, 0.095, t.furnWood, true)
  box(0.07, 0.15, 0.86, 0.70, 0.06, t.furnWood)
  ctx.beginPath()
  ctx.moveTo(w * 0.40, h * 0.30)
  ctx.lineTo(w * 0.62, h * 0.26)
  ctx.lineTo(w * 0.46, h * 0.42)
  ctx.closePath()
  fillStroke(dc, t.furnCeramic, t.furnStrokeMuted, dc.lineDetail)
  oval(0.33, 0.40, 0.18, 0.18, t.furnCeramic, 0, true)
  oval(0.33, 0.40, 0.07, 0.07, t.furnCeramic)
  ctx.beginPath()
  ctx.arc(w * 0.33, h * 0.41, w * 0.14, Math.PI, Math.PI * 2)
  fillStroke(dc, null, t.furnStroke, dc.lineDetail)
  for (const [x, y] of [[0.60, 0.64], [0.80, 0.56]] as const) {
    oval(x, y, 0.088, 0.088, t.furnCeramic)
    oval(x, y, 0.05, 0.05, t.furnPlantPot)
  }
}

const speaker: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, oval, seam } = shapes(dc)
  box(0.03, 0.19, 0.94, 0.63, 0.13, t.furnWood, true)
  for (const x of [0.28, 0.50, 0.72]) oval(x, 0.34, 0.049, 0.049, t.furnAppliance)
  box(0.10, 0.47, 0.80, 0.26, 0.07, t.furnFabric)
  for (let i = 1; i <= 8; i++) seam(0.12 + i * 0.08, 0.50, 0.12 + i * 0.08, 0.69)
  seam(0.13, 0.60, 0.87, 0.60)
}

const alarmClock: FurnitureRendererFn = dc => {
  const { tokens: t } = dc
  const { box, oval, seam } = shapes(dc)
  oval(0.25, 0.065, 0.09, 0.065, t.furnAppliance)
  oval(0.75, 0.065, 0.09, 0.065, t.furnAppliance)
  box(0.10, 0.085, 0.80, 0.215, 0.065, t.furnWood, true)
  box(0.23, 0.15, 0.54, 0.10, 0.025, t.furnGlass)
  for (const x of [0.36, 0.42, 0.55, 0.61]) seam(x, 0.17, x, 0.23, t.furnStroke)
}

export const STUDY_LIFESTYLE_RENDERERS: Readonly<Record<string, FurnitureRendererFn>> = {
  desk_large: deskLarge, bookshelf_wide: bookshelfWide,
  chair_desk_small: HERO_EXEMPLARS.chair_desk!, gaming_chair: gamingChair, gaming_chair_wide: gamingChair,
  desktop_pc: desktopPc, laptop, book_stack: bookStack, books, table_lamp: tableLamp,
  wall_mirror: wallMirror, wall_clock: wallClock, cat_tree: catTree, pet_bed: petBed,
  tea_set: teaSet, speaker, alarm_clock: alarmClock,
}
