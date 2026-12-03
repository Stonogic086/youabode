import { blueprintBounds } from '../../house/geometry.ts'
import type { Blueprint, Point } from '../../house/types.ts'

export interface EditorViewport {
  /** Pixels per 0.5m world grid. */
  scale: number
  offset: Point
}

export interface ViewportSize {
  width: number
  height: number
}

export const DEFAULT_GRID_PIXELS = 32

export function worldToScreen(point: Point, viewport: EditorViewport): Point {
  return { x: point.x * viewport.scale + viewport.offset.x, y: point.y * viewport.scale + viewport.offset.y }
}

export function screenToWorld(point: Point, viewport: EditorViewport): Point {
  return { x: (point.x - viewport.offset.x) / viewport.scale, y: (point.y - viewport.offset.y) / viewport.scale }
}

export function panViewport(viewport: EditorViewport, delta: Point): EditorViewport {
  return { scale: viewport.scale, offset: { x: viewport.offset.x + delta.x, y: viewport.offset.y + delta.y } }
}

/** Zoom around the cursor (or pinch center) without moving the selected world point. */
export function zoomViewportAt(viewport: EditorViewport, pixelsPerGrid: number, anchor: Point): EditorViewport {
  if (!Number.isFinite(pixelsPerGrid) || pixelsPerGrid <= 0) return viewport
  const world = screenToWorld(anchor, viewport)
  return { scale: pixelsPerGrid, offset: { x: anchor.x - world.x * pixelsPerGrid, y: anchor.y - world.y * pixelsPerGrid } }
}

export function fitToHouse(blueprint: Blueprint, size: ViewportSize, padding = 24): EditorViewport {
  const bounds = blueprintBounds(blueprint)
  const center = { x: size.width / 2, y: size.height / 2 }
  if (!bounds) return { scale: DEFAULT_GRID_PIXELS, offset: center }
  const scale = Math.min(
    Math.max(1, size.width - padding * 2) / Math.max(1, bounds.maxX - bounds.minX),
    Math.max(1, size.height - padding * 2) / Math.max(1, bounds.maxY - bounds.minY),
  )
  const worldCenter = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
  return { scale, offset: { x: center.x - worldCenter.x * scale, y: center.y - worldCenter.y * scale } }
}
