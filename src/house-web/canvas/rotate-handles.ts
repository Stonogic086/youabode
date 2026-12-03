import type { CanvasThemeTokens } from '../design/theme-tokens.ts'

export type RotateHandleDir = 'ccw' | 'cw'
/** Furniture bounding box in CSS pixels (canvas space after DPR transform). */
export interface RotateHandleBox { x: number; y: number; w: number; h: number }

const GAP = 16
const ARC_R = 8
const HIT_R = 15
const HALO_R = 13

/** Single source for handle centres; draw and hit-test share it so pixels line up. */
export function computeHandleCenters(box: RotateHandleBox): Record<RotateHandleDir, { x: number; y: number }> {
  const cy = box.y + box.h / 2
  return { ccw: { x: box.x - GAP - ARC_R, y: cy }, cw: { x: box.x + box.w + GAP + ARC_R, y: cy } }
}

function drawArrow(ctx: CanvasRenderingContext2D, cx: number, cy: number, dir: RotateHandleDir, color: string): void {
  // ccw: arc sweeps from lower-right to upper-left with head at the end; cw mirrors it.
  const start = dir === 'cw' ? -Math.PI * 0.85 : -Math.PI * 0.15
  const end = dir === 'cw' ? Math.PI * 0.35 : -Math.PI * 1.35
  ctx.beginPath()
  ctx.arc(cx, cy, ARC_R, start, end, dir === 'ccw')
  ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineCap = 'round'
  ctx.stroke()
  const tipX = cx + Math.cos(end) * ARC_R
  const tipY = cy + Math.sin(end) * ARC_R
  const tangent = end + (dir === 'cw' ? Math.PI / 2 : -Math.PI / 2)
  const head = 4.2
  ctx.beginPath()
  ctx.moveTo(tipX + Math.cos(tangent) * head * 0.4, tipY + Math.sin(tangent) * head * 0.4)
  ctx.lineTo(tipX - Math.cos(tangent - 0.6) * head, tipY - Math.sin(tangent - 0.6) * head)
  ctx.lineTo(tipX - Math.cos(tangent + 0.6) * head, tipY - Math.sin(tangent + 0.6) * head)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

/** Draw ccw (left, −90°) and cw (right, +90°) arc handles beside a selected furniture box. */
export function drawRotateHandles(ctx: CanvasRenderingContext2D, box: RotateHandleBox, tokens: CanvasThemeTokens, hovered: RotateHandleDir | null = null): void {
  const centers = computeHandleCenters(box)
  ctx.save()
  for (const dir of ['ccw', 'cw'] as const) {
    const c = centers[dir]
    ctx.beginPath()
    ctx.arc(c.x, c.y, HALO_R, 0, Math.PI * 2)
    ctx.fillStyle = hovered === dir ? tokens.selectionFill : tokens.labelHalo
    ctx.fill()
    ctx.lineWidth = hovered === dir ? 1.2 : 0.8
    ctx.strokeStyle = hovered === dir ? tokens.selection : tokens.furnStrokeMuted
    ctx.stroke()
    drawArrow(ctx, c.x, c.y, dir, hovered === dir ? tokens.selection : tokens.furnStroke)
  }
  ctx.restore()
}

/** Screen-pixel hit test (radius ≥ 15 px) independent of canvas zoom. */
export function hitTestRotateHandle(pt: { x: number; y: number }, box: RotateHandleBox): RotateHandleDir | null {
  const centers = computeHandleCenters(box)
  for (const dir of ['ccw', 'cw'] as const) {
    const c = centers[dir]
    if (Math.hypot(pt.x - c.x, pt.y - c.y) <= HIT_R) return dir
  }
  return null
}
