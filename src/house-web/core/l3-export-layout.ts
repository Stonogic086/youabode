import { DEFAULT_WALL_STYLE, HOUSE_CATALOG } from '../../house/catalog.ts'
import { blueprintBounds, HOUSE_MAJOR_GRID_METERS } from '../../house/geometry.ts'
import type { Blueprint, Entity, Floor, Point, RoomSeed } from '../../house/types.ts'
import { DEFAULT_GRID_PIXELS } from './editor-viewport.ts'
import type { EditorViewport, ViewportSize } from './editor-viewport.ts'

export interface L3ExportLayout {
  blueprint: Blueprint
  bounds: NonNullable<ReturnType<typeof blueprintBounds>>
  size: ViewportSize
  viewport: EditorViewport
  wallMaterialLabels: Array<{ roomId: string; text: string }>
  north: { at: Point; text: '北 ↑'; align: 'right' }
  scaleGrid: {
    topLeft: Point
    side: number
    topLabel: { at: Point; text: '1m'; align: 'center' }
    rightLabel: { at: Point; text: '1m'; align: 'left' }
  }
}

export interface L3ExportOptions {
  pixelsPerGrid?: number
  /** Minimum uniform border. A smaller value expands to fit the scale and north markers. */
  padding?: number
}

function omitNotes<T extends RoomSeed | Entity>(item: T): Omit<T, 'note' | 'rugs'> {
  const { note: _note, rugs: _rugs, ...visible } = item as T & { rugs?: unknown }
  return visible
}

function forL3(blueprint: Blueprint): Blueprint {
  const { floors, rugs: _rugs, ...metadata } = blueprint as Blueprint & { rugs?: unknown }
  const floor: Floor = floors[0]
  const { level, edges, openings, roomSeeds, flooring, entities } = floor
  const hidden = new Set(entities.filter(entity => entity.hidden).map(entity => entity.id))
  return {
    ...metadata,
    floors: [{
      level, edges, openings, flooring,
      roomSeeds: roomSeeds.map(omitNotes),
      entities: entities.filter(entity => !entity.hidden && !hidden.has(entity.parentId)).map(omitNotes),
    }],
  }
}

export function buildL3ExportLayout(blueprint: Blueprint, options: L3ExportOptions = {}): L3ExportLayout | null {
  const renderable = forL3(blueprint)
  const bounds = blueprintBounds(renderable)
  if (!bounds) return null
  const pixelsPerGrid = options.pixelsPerGrid ?? DEFAULT_GRID_PIXELS
  const minPadding = options.padding ?? 0
  if (!Number.isFinite(pixelsPerGrid) || pixelsPerGrid <= 0 || !Number.isFinite(minPadding) || minPadding < 0) {
    throw new RangeError('L3 pixelsPerGrid must be positive and padding must be non-negative')
  }
  const scale = Math.ceil(pixelsPerGrid)
  const side = scale * HOUSE_MAJOR_GRID_METERS / blueprint.meta.gridSizeMeters
  const inset = 16
  const labelOffset = 8
  const padding = Math.ceil(Math.max(minPadding, side + inset * 2 + labelOffset))
  const size = {
    width: Math.max(1, bounds.maxX - bounds.minX) * scale + padding * 2,
    height: Math.max(1, bounds.maxY - bounds.minY) * scale + padding * 2,
  }
  const x = size.width - inset - side - 24
  const y = inset + labelOffset
  const viewport = { scale, offset: { x: padding - bounds.minX * scale, y: padding - bounds.minY * scale } }
  const wallMaterialLabels = renderable.floors[0].roomSeeds.flatMap(room => {
    const style = room.wallStyle ?? DEFAULT_WALL_STYLE
    return style === DEFAULT_WALL_STYLE ? [] : [{ roomId: room.id, text: `(${HOUSE_CATALOG.wallStyles[style].label})` }]
  })
  return {
    blueprint: renderable,
    bounds,
    size,
    viewport,
    wallMaterialLabels,
    north: { at: { x: x - inset, y: y + side / 2 }, text: '北 ↑', align: 'right' },
    scaleGrid: {
      topLeft: { x, y }, side,
      topLabel: { at: { x: x + side / 2, y: y - labelOffset }, text: '1m', align: 'center' },
      rightLabel: { at: { x: x + side + labelOffset, y: y + side / 2 }, text: '1m', align: 'left' },
    },
  }
}

/** The main Canvas2D renderer implements L3 styling and draws the provided annotations. */
export async function exportL3Png(
  canvas: HTMLCanvasElement, layout: L3ExportLayout,
  render: (ctx: CanvasRenderingContext2D, layout: L3ExportLayout) => void,
): Promise<Blob> {
  canvas.width = layout.size.width
  canvas.height = layout.size.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('L3 canvas has no 2D context')
  render(ctx, layout)
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('L3 PNG encoding failed')), 'image/png')
  })
}
