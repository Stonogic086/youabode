import { useCallback, useEffect, useRef, useState } from 'react'
import { blueprintBounds, entityWorldCells, segmentEnd } from '../../house/geometry.ts'
import type { Floor, Point, ValidationIssue } from '../../house/types.ts'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { DEFAULT_GRID_PIXELS, fitToHouse, type EditorAction, type EditorState, type EditorViewport } from '../core/editor-state.ts'
import { LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'

export type FocusScope = 'target' | 'house' | 'empty'
interface Pulse {
  cell: Point | null; type: ValidationIssue['targetType']; id: string | null; sev: ValidationIssue['severity']; t0: number
  houseBounds: ReturnType<typeof blueprintBounds>
}

const ptBox = (p: Point | null, seg = false) => (p ? { x0: p.x, y0: p.y, x1: p.x + 1, y1: p.y + 1, seg } : null)

function targetBox(floor: Floor, rooms: readonly FloorplanRoom[], type: ValidationIssue['targetType'], id: string | null, cell: Point | null) {
  const fromPts = (pts: readonly Point[]) => {
    const x = pts.map(c => c.x), y = pts.map(c => c.y)
    return { x0: Math.min(...x), y0: Math.min(...y), x1: Math.max(...x) + 1, y1: Math.max(...y) + 1, seg: false }
  }
  if (type === 'room' && id) {
    const r = rooms.find(x => x.id === id)
    return r?.cells.length ? fromPts(r.cells) : ptBox(floor.roomSeeds.find(x => x.id === id)?.seedCell ?? cell)
  }
  if ((type === 'edge' || type === 'opening') && id) {
    const s = (type === 'edge' ? floor.edges : floor.openings).find(x => x.id === id)
    if (s) { const e = segmentEnd(s); return { x0: Math.min(s.x, e.x), y0: Math.min(s.y, e.y), x1: Math.max(s.x, e.x), y1: Math.max(s.y, e.y), seg: true } }
  }
  if (type === 'entity' && id) {
    const ent = floor.entities.find(e => e.id === id)
    if (ent) {
      const cells = entityWorldCells(ent, floor.entities.find(p => p.id === ent.parentId))
      return cells.length ? fromPts(cells) : ptBox(ent.mountedEdge ?? cell, Boolean(ent.mountedEdge))
    }
  }
  return ptBox(cell)
}

/** Draw a ~1.4s pulsing highlight box over the focused target or grid cell. */
export function drawFocusPulse(
  ctx: CanvasRenderingContext2D, floor: Floor, rooms: readonly FloorplanRoom[], vp: EditorViewport, pulse: Pulse, nowMs: number,
): void {
  const dt = nowMs - pulse.t0
  if (dt < 0 || dt > 1400) return
  const bounds = pulse.houseBounds
  const b = bounds ? { x0: bounds.minX, y0: bounds.minY, x1: bounds.maxX, y1: bounds.maxY, seg: false }
    : targetBox(floor, rooms, pulse.type, pulse.id, pulse.cell)
  if (!b) return
  const pad = b.seg ? Math.max(6, vp.scale * 0.22) : 0, wv = Math.abs(Math.sin((dt / 1400) * Math.PI * 3)), ex = wv * 5
  ctx.save()
  ctx.globalAlpha = 0.4 + 0.6 * wv
  ctx.lineWidth = 3
  ctx.strokeStyle = pulse.sev === 'blocking' ? LIGHT_PAPER_TOKENS.previewBad : LIGHT_PAPER_TOKENS.selection
  ctx.beginPath()
  ctx.roundRect(b.x0 * vp.scale + vp.offset.x - pad - ex, b.y0 * vp.scale + vp.offset.y - pad - ex,
    (b.x1 - b.x0) * vp.scale + pad * 2 + ex * 2, (b.y1 - b.y0) * vp.scale + pad * 2 + ex * 2, 6)
  ctx.stroke()
  ctx.restore()
}

/** Smoothly pan/zoom canvas onto a room or validation issue and drive the ~1.4s pulse overlay. */
export function useEditFocus(
  size: { width: number; height: number }, getState: () => EditorState, rooms: readonly FloorplanRoom[],
  dispatch: (a: EditorAction) => void, onTick: () => void,
) {
  const [pulse, setPulse] = useState<Pulse | null>(null)
  const panFrame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(panFrame.current), [])
  useEffect(() => {
    if (!pulse) return
    let raf = 0
    const step = () => (Date.now() - pulse.t0 >= 1400 ? setPulse(null) : (onTick(), raf = requestAnimationFrame(step)))
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [onTick, pulse])

  const focusOn = useCallback((type: ValidationIssue['targetType'], id: string | null, cell: Point | null, sev: ValidationIssue['severity']): FocusScope => {
    const st = getState(), b = targetBox(st.draft.floors[0], rooms, type, id, cell)
    const houseBounds = b ? null : blueprintBounds(st.draft)
    cancelAnimationFrame(panFrame.current)
    if (size.width > 0 && size.height > 0) {
      const visibleWidth = Math.max(320, size.width - 336) // Leave the right-hand inspector clear.
      const s0 = st.viewport.scale, { x: ox0, y: oy0 } = st.viewport.offset
      const localScale = Math.max(s0, DEFAULT_GRID_PIXELS)
      const target = b ? { scale: localScale, offset: {
        x: visibleWidth / 2 - ((b.x0 + b.x1) / 2) * localScale,
        y: size.height / 2 - ((b.y0 + b.y1) / 2) * localScale,
      } } : fitToHouse(st.draft, { width: visibleWidth, height: size.height }, 84)
      const { scale: s1, offset: { x: ox1, y: oy1 } } = target
      const t0 = performance.now()
      const anim = (now: number) => {
        const k = 1 - (1 - Math.min(1, (now - t0) / 240)) ** 3
        dispatch({ type: 'viewport', viewport: { scale: s0 + (s1 - s0) * k, offset: { x: ox0 + (ox1 - ox0) * k, y: oy0 + (oy1 - oy0) * k } } })
        if (k < 1) panFrame.current = requestAnimationFrame(anim)
      }
      panFrame.current = requestAnimationFrame(anim)
    }
    setPulse(b || houseBounds ? { cell, type, id, sev, houseBounds, t0: Date.now() } : null)
    return b ? 'target' : houseBounds ? 'house' : 'empty'
  }, [dispatch, getState, rooms, size.height, size.width])

  const focusIssue = useCallback((i: ValidationIssue) => focusOn(i.targetType, i.targetId, i.focusCell, i.severity), [focusOn])
  return { pulse, focusOn, focusIssue }
}
