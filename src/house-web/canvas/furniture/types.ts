import { getFootprint } from '../../../house/geometry.ts'
import type { Entity, FurnitureCatalogEntry, Rotation } from '../../../house/types.ts'
import type { CanvasThemeTokens } from '../../design/theme-tokens.ts'

/**
 * Furniture vector rendering contract — the proportion law every renderer follows.
 *
 * - Unit is `cellPx` (one 0.5m grid cell). The physical footprint is `baseW × baseH` cells.
 * - The drawable outline is inset by 7% of one cell on every side (breathing padding).
 * - `rotation = 0` means the front faces SOUTH (local +Y, screen down). The local frame is
 *   rotated about the footprint centre, so a renderer always draws "front at the bottom".
 * - When the catalog sets `visualW / visualH`, the selection/collision box keeps `baseW × baseH`
 *   while the vector art is centred and sized to `visualW × visualH` (e.g. `chair_desk`).
 */

export const FURNITURE_INSET_RATIO = 0.07
export const FURNITURE_LINE_MAIN = 1.4
export const FURNITURE_LINE_DETAIL = 0.9

export interface FurnitureDrawContext {
  ctx: CanvasRenderingContext2D
  /** Drawable width/height in px, origin at the inset top-left, front edge at y = h. */
  w: number
  h: number
  cellPx: number
  rotation: Rotation
  tokens: CanvasThemeTokens
  entity: Entity
  catalogItem: FurnitureCatalogEntry
  lineMain: number
  lineDetail: number
}

export type FurnitureRendererFn = (dc: FurnitureDrawContext) => void

export interface FurnitureFrameOptions {
  /** Screen px of the top-left corner of the rotated physical footprint. */
  x: number
  y: number
  cellPx: number
  baseW: number
  baseH: number
  visualW?: number
  visualH?: number
  rotation: Rotation
  tokens: CanvasThemeTokens
  selected?: boolean
  invalid?: boolean
  showFacing?: boolean
  label?: string | null
}

export interface FurnitureLocalFrame { w: number; h: number; cellPx: number }

/** Line widths stay crisp on large canvases and soften on thumbnails. */
export function furnitureLineWidths(cellPx: number): { main: number; detail: number } {
  const k = Math.min(1, Math.max(0.6, cellPx / 24))
  return { main: FURNITURE_LINE_MAIN * k, detail: FURNITURE_LINE_DETAIL * k }
}

/**
 * Shared furniture shell: rotation, 7% inset, visual centring, facing triangle,
 * invalid overlay, selection box and a halo'd centred label.
 */
export function withFurnitureFrame(
  ctx: CanvasRenderingContext2D,
  opts: FurnitureFrameOptions,
  drawLocal: (frame: FurnitureLocalFrame) => void,
): void {
  const { cellPx, baseW, baseH, rotation, tokens } = opts
  const footprint = getFootprint(baseW, baseH, rotation)
  const cx = opts.x + (footprint.w * cellPx) / 2
  const cy = opts.y + (footprint.h * cellPx) / 2
  const bw = baseW * cellPx
  const bh = baseH * cellPx
  const vw = (opts.visualW ?? baseW) * cellPx
  const vh = (opts.visualH ?? baseH) * cellPx
  const inset = FURNITURE_INSET_RATIO * cellPx

  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((rotation * Math.PI) / 180)

  ctx.save()
  ctx.translate(-vw / 2 + inset, -vh / 2 + inset)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  drawLocal({ w: vw - inset * 2, h: vh - inset * 2, cellPx })
  ctx.restore()

  if (opts.invalid) {
    ctx.beginPath()
    ctx.roundRect(-bw / 2 + inset / 2, -bh / 2 + inset / 2, bw - inset, bh - inset, cellPx * 0.12)
    ctx.fillStyle = tokens.furnInvalidFill
    ctx.fill()
    ctx.lineWidth = 1.6
    ctx.strokeStyle = tokens.furnInvalidStroke
    ctx.stroke()
  }
  if (opts.selected) {
    ctx.beginPath()
    ctx.rect(-bw / 2, -bh / 2, bw, bh)
    ctx.fillStyle = tokens.selectionFill
    ctx.fill()
    ctx.setLineDash([4, 3])
    ctx.lineWidth = 1.2
    ctx.strokeStyle = tokens.selection
    ctx.stroke()
    ctx.setLineDash([])
  }
  if (opts.showFacing && tokens.showFacing) drawFacingTriangle(ctx, bh / 2, cellPx, tokens)
  ctx.restore()

  if (opts.label) {
    drawFurnitureLabel(ctx, opts.label, cx, cy, cellPx, tokens, {
      w: footprint.w * cellPx,
      h: footprint.h * cellPx,
    })
  }
}

/** Small refined triangle sitting on the front edge midpoint (local +Y), pointing outward. */
function drawFacingTriangle(ctx: CanvasRenderingContext2D, frontY: number, cellPx: number, tokens: CanvasThemeTokens): void {
  const s = Math.max(3, Math.min(6, cellPx * 0.18))
  ctx.beginPath()
  ctx.moveTo(-s, frontY - s * 0.2)
  ctx.lineTo(s, frontY - s * 0.2)
  ctx.lineTo(0, frontY + s * 0.9)
  ctx.closePath()
  ctx.fillStyle = tokens.furnFacingIndicator
  ctx.fill()
}

/** Centred, upright, halo'd label; adapts vertically inside tall narrow footprints. */
export function drawFurnitureLabel(
  ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, cellPx: number, tokens: CanvasThemeTokens,
  box?: { w: number; h: number },
): void {
  const size = Math.round(Math.max(9, Math.min(13, cellPx * 0.4)))
  ctx.save()
  ctx.font = `500 ${size}px "PingFang SC", "Noto Sans SC", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3
  ctx.strokeStyle = tokens.labelHalo
  ctx.fillStyle = tokens.furnLabel
  const drawAt = (str: string, x: number, y: number, maxW?: number) => {
    if (maxW !== undefined) {
      ctx.strokeText(str, x, y, maxW)
      ctx.fillText(str, x, y, maxW)
    } else {
      ctx.strokeText(str, x, y)
      ctx.fillText(str, x, y)
    }
  }
  const tw = ctx.measureText(text).width
  if (box && box.h >= box.w * 1.6 && tw > box.w * 0.9) {
    const chars = Array.from(text)
    const step = size * 1.1
    if (!/[A-Za-z0-9]{3,}/.test(text) && chars.length * step <= box.h * 0.92) {
      const startY = cy - ((chars.length - 1) * step) / 2
      chars.forEach((ch, i) => drawAt(ch, cx, startY + i * step))
    } else {
      ctx.translate(cx, cy)
      ctx.rotate(-Math.PI / 2)
      drawAt(text, 0, 0, box.h * 0.92)
    }
  } else {
    drawAt(text, cx, cy)
  }
  ctx.restore()
}

// ── Stroke helpers shared by every renderer ─────────────────

export function fillStroke(dc: FurnitureDrawContext, fill: string | null, stroke: string | null, lineWidth = dc.lineMain): void {
  const { ctx } = dc
  if (fill) { ctx.fillStyle = fill; ctx.fill() }
  if (stroke) { ctx.lineWidth = lineWidth; ctx.strokeStyle = stroke; ctx.stroke() }
}

export function roundBox(dc: FurnitureDrawContext, x: number, y: number, w: number, h: number, r: number): void {
  dc.ctx.beginPath()
  dc.ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2)))
}

export function line(dc: FurnitureDrawContext, x1: number, y1: number, x2: number, y2: number, color: string, width = dc.lineDetail): void {
  const { ctx } = dc
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke()
}
