import { createElement, useEffect, useRef } from 'react'
import { effectiveEntityName, getFurniture } from '../../../house/catalog.ts'
import { getEntityBaseSize } from '../../../house/geometry.ts'
import type { Entity, FurnitureCatalogEntry, Rotation } from '../../../house/types.ts'
import { LIGHT_PAPER_TOKENS } from '../../design/theme-tokens.ts'
import type { CanvasThemeTokens } from '../../design/theme-tokens.ts'
import { APPLIANCES_DECOR_RENDERERS } from './appliances-decor.ts'
import { BEDROOM_BATH_RENDERERS } from './bedroom-bath.ts'
import { HERO_EXEMPLARS } from './hero-exemplars.ts'
import { KITCHEN_GARDEN_RENDERERS } from './kitchen-garden.ts'
import { LIVING_DINING_RENDERERS } from './living-dining.ts'
import { STUDY_LIFESTYLE_RENDERERS } from './study-lifestyle.ts'
import { SEATING_BEDROOM_RENDERERS } from './seating-bedroom.ts'
import { TABLES_STORAGE_RENDERERS } from './tables-storage.ts'
import { fillStroke, furnitureLineWidths, roundBox, withFurnitureFrame } from './types.ts'
import type { FurnitureRendererFn } from './types.ts'

/**
 * Unified furniture registry. The floorplan, the catalog drawer thumbnails and the L3 export
 * all go through `renderFurnitureItem`, so what you see in the drawer is what lands on the plan.
 */
export const FURNITURE_RENDERERS: Record<string, FurnitureRendererFn> = {
  ...HERO_EXEMPLARS,
  ...SEATING_BEDROOM_RENDERERS,
  ...TABLES_STORAGE_RENDERERS,
  ...APPLIANCES_DECOR_RENDERERS,
  ...KITCHEN_GARDEN_RENDERERS,
  ...LIVING_DINING_RENDERERS,
  ...BEDROOM_BATH_RENDERERS,
  ...STUDY_LIFESTYLE_RENDERERS,
}

export function registerFurnitureRenderers(renderers: Readonly<Record<string, FurnitureRendererFn>>): void {
  Object.assign(FURNITURE_RENDERERS, renderers)
}

export interface RenderFurnitureOptions {
  /** Screen px of the top-left of the rotated physical footprint. */
  x: number
  y: number
  cellPx: number
  /** World rotation (surface children pass parent ⊕ own rotation). Defaults to `entity.rotation`. */
  rotation?: Rotation
  selected?: boolean
  invalid?: boolean
  showFacing?: boolean
  showLabel?: boolean
}

/** Graceful fallback for unregistered ids: standard rounded architectural block with its name. */
const fallbackBlock: FurnitureRendererFn = dc => {
  const { w, h, tokens: t } = dc
  roundBox(dc, 0, 0, w, h, Math.min(w, h) * 0.14)
  fillStroke(dc, t.furnFallbackFill, t.furnStrokeMuted)
}

export function renderFurnitureItem(
  ctx: CanvasRenderingContext2D,
  entity: Entity,
  catalogItem: FurnitureCatalogEntry | undefined,
  tokens: CanvasThemeTokens,
  opts: RenderFurnitureOptions,
): void {
  const item = catalogItem ?? getFurniture(entity.catalogId)
  const base = item ? getEntityBaseSize(entity) : { w: entity.customW ?? 1, h: entity.customH ?? 1 }
  const rotation = opts.rotation ?? entity.rotation
  const registered = Object.hasOwn(FURNITURE_RENDERERS, entity.catalogId) ? FURNITURE_RENDERERS[entity.catalogId] : undefined
  const draw = item && registered ? registered : fallbackBlock
  const resolvedItem: FurnitureCatalogEntry = item ?? {
    defaultName: entity.name, placement: 'floor', baseW: base.w, baseH: base.h, salience: null, viewFacing: 'toward', tags: [],
  }
  const lines = furnitureLineWidths(opts.cellPx)
  const showLabel = opts.showLabel ?? (draw === fallbackBlock)
  const label = showLabel ? effectiveEntityName(entity, resolvedItem.defaultName) : null
  withFurnitureFrame(ctx, {
    x: opts.x, y: opts.y, cellPx: opts.cellPx, baseW: base.w, baseH: base.h,
    visualW: resolvedItem.allowResize ? undefined : resolvedItem.visualW,
    visualH: resolvedItem.allowResize ? undefined : resolvedItem.visualH,
    rotation, tokens, selected: opts.selected, invalid: opts.invalid, showFacing: opts.showFacing, label,
  }, frame => draw({
    ctx, w: frame.w, h: frame.h, cellPx: frame.cellPx, rotation, tokens, entity, catalogItem: resolvedItem,
    lineMain: lines.main, lineDetail: lines.detail,
  }))
}

/** Size a canvas for crisp high-DPR drawing and return a context in CSS px units. */
export function prepareHiDpiCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  const ctx = canvas.getContext('2d')
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  return ctx
}

export interface FurnitureThumbnailProps {
  catalogId: string
  size?: number
  tokens?: CanvasThemeTokens
  /** Optional overrides for custom objects / previews. */
  entity?: Partial<Entity>
  className?: string
}

/** Catalog drawer thumbnail — rendered by the exact same `renderFurnitureItem` as the plan. */
export function FurnitureThumbnail({ catalogId, size = 44, tokens = LIGHT_PAPER_TOKENS, entity, className }: FurnitureThumbnailProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const overrides = JSON.stringify(entity ?? {})
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = prepareHiDpiCanvas(canvas, size, size)
    if (!ctx) return
    const item = getFurniture(catalogId)
    const thumb: Entity = {
      id: `thumb-${catalogId}`, catalogId, name: item?.defaultName ?? catalogId, parentId: '', rotation: 0,
      ...(JSON.parse(overrides) as Partial<Entity>),
    }
    const base = getEntityBaseSize(thumb)
    const w = base.w || 1
    const h = base.h || 1
    const cellPx = (size * 0.86) / Math.max(w, h)
    ctx.clearRect(0, 0, size, size)
    renderFurnitureItem(ctx, thumb, item, tokens, { x: (size - w * cellPx) / 2, y: (size - h * cellPx) / 2, cellPx })
  }, [catalogId, size, tokens, overrides])
  return createElement('canvas', { ref, className, width: size, height: size, 'aria-hidden': true })
}
