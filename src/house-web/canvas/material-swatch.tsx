import { useEffect, useRef } from 'react'
import { HOUSE_CATALOG } from '../../house/catalog.ts'
import type { FlooringMaterial, WallStyle } from '../../house/types.ts'
import { LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'
import type { CanvasThemeTokens } from '../design/theme-tokens.ts'

export interface MaterialSwatchProps {
  kind: 'wall' | 'floor'
  wallStyle?: WallStyle
  flooring?: FlooringMaterial | null
  size?: number
  tokens?: CanvasThemeTokens
  title?: string
}

type Ctx = CanvasRenderingContext2D
const dot = (ctx: Ctx, x: number, y: number, r: number) => { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2) }

/** Floor micro pattern at swatch scale: same motifs as floorplan-structure drawFloorPattern. */
function drawFloor(ctx: Ctx, s: number, t: CanvasThemeTokens, material: FlooringMaterial | null): void {
  ctx.fillStyle = t.canvasBg; ctx.fillRect(0, 0, s, s)
  if (!material) { ctx.fillStyle = t.floorUnassigned; ctx.fillRect(0, 0, s, s); return }
  const sw = t.flooring[material]
  ctx.fillStyle = sw.fill; ctx.fillRect(0, 0, s, s)
  ctx.strokeStyle = sw.pattern; ctx.fillStyle = sw.pattern; ctx.lineWidth = 0.8
  ctx.beginPath()
  const q = s / 2
  if (material === 'wood_oak' || material === 'wood_dark') {
    for (let y = s / 6; y < s; y += s / 6) { ctx.moveTo(0, y); ctx.lineTo(s, y) }
    for (let row = 0; row < 6; row++) { const j = row % 2 ? 0.3 : 0.75; ctx.moveTo(s * j, (row * s) / 6); ctx.lineTo(s * j, ((row + 1) * s) / 6) }
    ctx.stroke()
  } else if (material === 'tile_white' || material === 'tile_gray') {
    for (const x of [0, q]) for (const y of [0, q]) ctx.rect(x + 1, y + 1, q - 2, q - 2)
    ctx.stroke()
  } else if (material === 'tatami') {
    ctx.moveTo(q, 0); ctx.lineTo(q, s)
    for (const f of [0.125, 0.25, 0.375]) { ctx.moveTo(s * f, 0); ctx.lineTo(s * f, s); ctx.moveTo(q + s * f, 0); ctx.lineTo(q + s * f, s) }
    ctx.stroke()
  } else if (material === 'carpet') {
    for (const fx of [0.125, 0.375, 0.625, 0.875]) for (const fy of [0.125, 0.375, 0.625, 0.875]) dot(ctx, s * fx, s * fy, 0.9)
    ctx.fill()
  } else {
    for (const [fx, fy] of [[0.2, 0.3], [0.55, 0.15], [0.8, 0.45], [0.35, 0.7], [0.7, 0.85], [0.12, 0.88]] as const) dot(ctx, s * fx, s * fy, 0.7)
    ctx.fill()
  }
}

/** Wall colour + pattern at swatch scale: same motifs as floorplan-structure drawWallPattern. */
function drawWall(ctx: Ctx, s: number, t: CanvasThemeTokens, style: WallStyle): void {
  ctx.fillStyle = t.wallStyle[style]; ctx.fillRect(0, 0, s, s)
  const pattern = HOUSE_CATALOG.wallStyles[style].pattern
  if (!pattern) return
  ctx.beginPath()
  if (pattern === 'concrete') {
    ctx.fillStyle = t.wallConcreteDot
    for (const [fx, fy] of [[0.18, 0.25], [0.5, 0.15], [0.82, 0.32], [0.3, 0.62], [0.66, 0.58], [0.22, 0.88], [0.78, 0.84]] as const) dot(ctx, s * fx, s * fy, 0.8)
    ctx.fill()
  } else if (pattern === 'metallic') {
    ctx.strokeStyle = t.wallGoldHighlight; ctx.lineWidth = 1
    for (const f of [0.3, 0.7]) { ctx.moveTo(0, s * f); ctx.lineTo(s, s * f) }
    ctx.moveTo(s * 0.15, s * 0.95); ctx.lineTo(s * 0.55, s * 0.05)
    ctx.stroke()
  } else {
    ctx.strokeStyle = t.wallBrickMortar; ctx.lineWidth = 0.9
    for (const f of [1 / 3, 2 / 3]) { ctx.moveTo(0, s * f); ctx.lineTo(s, s * f) }
    ctx.moveTo(s * 0.5, 0); ctx.lineTo(s * 0.5, s / 3)
    ctx.moveTo(s * 0.25, s / 3); ctx.lineTo(s * 0.25, (2 * s) / 3); ctx.moveTo(s * 0.75, s / 3); ctx.lineTo(s * 0.75, s * 0.55)
    ctx.moveTo(s * 0.5, (2 * s) / 3); ctx.lineTo(s * 0.5, s)
    ctx.stroke()
  }
}

/** Wall/floor material thumbnail; wall and floor swatches share identical size and radius. */
export function MaterialSwatch({ kind, wallStyle = 'white', flooring = null, size = 28, tokens = LIGHT_PAPER_TOKENS, title }: MaterialSwatchProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(size * dpr); el.height = Math.round(size * dpr)
    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size, size)
    if (kind === 'wall') drawWall(ctx, size, tokens, wallStyle)
    else drawFloor(ctx, size, tokens, flooring)
  }, [kind, wallStyle, flooring, size, tokens])
  return <canvas ref={ref} className="hw-swatch" role="img" aria-label={title} title={title} style={{ width: size, height: size }} />
}
