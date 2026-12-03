import type { Facing, Point, UnitEdge } from './types.js'

export type { Point }
export type Direction = Facing
export interface Box { left: number; right: number; top: number; bottom: number }

export const DIRECTIONS = ['E', 'S', 'W', 'N'] as const
export const VECTOR: Record<Direction, Point> = {
  E: { x: 1, y: 0 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 }, N: { x: 0, y: -1 },
}
export const OPPOSITE: Record<Direction, Direction> = { E: 'W', S: 'N', W: 'E', N: 'S' }
export const RIGHT: Record<Direction, Direction> = { E: 'S', S: 'W', W: 'N', N: 'E' }
export const LEFT: Record<Direction, Direction> = { E: 'N', S: 'E', W: 'S', N: 'W' }

// A numeric grid index includes one guard cell on each side of the normalized 60×60 grid.
export const STRIDE = 62
export const GRID_SIZE = STRIDE * STRIDE
export const DELTAS = [1, STRIDE, -1, -STRIDE] as const
export const cellKey = (p: Point): number => (p.y + 1) * STRIDE + p.x + 1
export const keyCell = (key: number): Point => ({ x: key % STRIDE - 1, y: Math.floor(key / STRIDE) - 1 })
export const edgeKey = (p: UnitEdge): number => 2 * cellKey(p) + (p.axis === 'v' ? 1 : 0)
export const keyEdge = (key: number): UnitEdge => ({ ...keyCell(key >> 1), axis: key & 1 ? 'v' : 'h' })
export const stepEdge = (cell: number, d: number): number => {
  if (d === 0) return (cell + 1) * 2 + 1
  if (d === 1) return (cell + STRIDE) * 2
  return cell * 2 + (d === 2 ? 1 : 0)
}
export const edgeSides = (key: number): readonly [number, number] => {
  const positive = key >> 1
  return [positive - (key & 1 ? 1 : STRIDE), positive]
}
export const facingSide = (key: number, direction: Direction) => edgeSides(key)[direction === 'E' || direction === 'S' ? 1 : 0]
export const edgeFacing = (key: number, interior: number): Direction => {
  const positive = interior === (key >> 1)
  return key & 1 ? positive ? 'E' : 'W' : positive ? 'S' : 'N'
}
export const edgeEndpoints = (key: number): readonly [Point, Point] => {
  const p = keyEdge(key)
  return [p, { x: p.x + Number(p.axis === 'h'), y: p.y + Number(p.axis === 'v') }]
}
export const compareId = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
export const centerOf = (key: number): Point => {
  const p = keyCell(key)
  return { x: p.x + .5, y: p.y + .5 }
}
export const move = (p: Point, v: Point, d = 1): Point => ({ x: p.x + v.x * d, y: p.y + v.y * d })
export const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
export const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y
export const avg = (points: readonly Point[]): Point => ({
  x: points.reduce((v, p) => v + p.x, 0) / points.length,
  y: points.reduce((v, p) => v + p.y, 0) / points.length,
})
export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
export const edgeMidpoint = (key: number): Point => {
  const [a, b] = edgeEndpoints(key)
  return midpoint(a, b)
}
export const boxOf = (points: Iterable<Point>, cells = false): Box => {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const p of points) {
    left = Math.min(left, p.x)
    right = Math.max(right, p.x)
    top = Math.min(top, p.y)
    bottom = Math.max(bottom, p.y)
  }
  return { left, top, right: right + Number(cells), bottom: bottom + Number(cells) }
}
export const boxCenter = (b: Box): Point => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 })
export const boxDistance = (a: Box, b: Box): number => Math.hypot(
  Math.max(a.left - b.right, b.left - a.right, 0), Math.max(a.top - b.bottom, b.top - a.bottom, 0),
)
export const edgeBox = (key: number): Box => boxOf(edgeEndpoints(key))
export const cellBox = (key: number): Box => {
  const p = keyCell(key)
  return { left: p.x, right: p.x + 1, top: p.y, bottom: p.y + 1 }
}
export function shapeDistance(a: Box, b: Box, exactA?: readonly Box[], exactB?: readonly Box[]): number {
  if (!exactA && !exactB) return boxDistance(a, b)
  let best = Infinity
  for (const xa of exactA ?? [a]) {
    for (const xb of exactB ?? [b]) {
      best = Math.min(best, boxDistance(xa, xb))
      if (best === 0) return 0
    }
  }
  return best
}

const EPS = 1e-8

// Integer-corner supercover: at a tie either orthogonal route may admit the ray.
export function lineVisible(a: Point, b: Point, opaque: Uint8Array): boolean {
  const dx = b.x - a.x, dy = b.y - a.y
  const sx = Math.sign(dx), sy = Math.sign(dy)
  const ix = sx < 0 ? 2 : 0, iy = sy < 0 ? 3 : 1
  const gx = Math.floor(a.x) - Number(sx < 0 && Number.isInteger(a.x))
  const gy = Math.floor(a.y) - Number(sy < 0 && Number.isInteger(a.y))
  let key = (gy + 1) * STRIDE + gx + 1
  let tx = dx ? ((sx > 0 ? gx + 1 : gx) - a.x) / dx : Infinity
  let ty = dy ? ((sy > 0 ? gy + 1 : gy) - a.y) / dy : Infinity
  const dtx = dx ? 1 / Math.abs(dx) : Infinity
  const dty = dy ? 1 / Math.abs(dy) : Infinity
  while (Math.min(tx, ty) < 1 - EPS) {
    if (Math.abs(tx - ty) < EPS) {
      const viaX = opaque[stepEdge(key, ix)] || opaque[stepEdge(key + sx, iy)]
      const viaY = opaque[stepEdge(key, iy)] || opaque[stepEdge(key + sy * STRIDE, ix)]
      if (viaX && viaY) return false
      key += sx + sy * STRIDE
      tx += dtx
      ty += dty
    } else if (tx < ty) {
      if (opaque[stepEdge(key, ix)]) return false
      key += sx
      tx += dtx
    } else {
      if (opaque[stepEdge(key, iy)]) return false
      key += sy * STRIDE
      ty += dty
    }
  }
  return true
}

// Used specifically for a room POV on an air edge, not arbitrary item centroids.
export function sightOrigins(p: Point, roomCells: ReadonlySet<number>): Point[] {
  const x = Math.floor(p.x), y = Math.floor(p.y)
  const candidates = (Number.isInteger(p.x) ? [x - 1, x] : [x]).flatMap(px =>
    (Number.isInteger(p.y) ? [y - 1, y] : [y]).map(py => cellKey({ x: px, y: py })),
  ).filter(key => roomCells.has(key))
  return candidates.length > 1 ? candidates.map(centerOf) : [p]
}
