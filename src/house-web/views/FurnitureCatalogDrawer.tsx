import { useMemo, useState, type CSSProperties } from 'react'
import { ANCHOR_SALIENCE_THRESHOLD, getFurniture, getModularGroupLabel, getModularRole, HOUSE_CATALOG } from '../../house/catalog.ts'
import { getEntityBaseSize, getFootprint, HOUSE_GRID_SIZE_METERS } from '../../house/geometry.ts'
import type { Blueprint, FurnitureCatalogEntry, Placement, Point, Rotation } from '../../house/types.ts'
import { FurnitureThumbnail } from '../canvas/furniture/registry.ts'
import { applyEntityPlacement, previewEntityPlacement, rotateEntity, type EntityPlacementPreview } from '../core/editor-entities.ts'
import type { EditorAction } from '../core/editor-state.ts'
import { Badge, Chip, SideDrawer } from '../design/primitives.tsx'
import { LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'

export type CatalogCategory = 'large' | 'small' | 'surface' | 'wall' | 'custom'

export interface FurnitureCatalogDrawerProps {
  open: boolean; activeCatalogId: string | null; onClose: () => void
  onSelectCatalogId: (id: string) => void; onDragStartCatalog: (id: string) => void; onDragEndCatalog: () => void
}

const CATS = [
  ['large', '大件落地'], ['small', '小件落地'], ['surface', '桌面摆件'], ['wall', '挂墙物件'], ['custom', '自定义'],
] as const satisfies ReadonlyArray<readonly [CatalogCategory, string]>
const cardCss: CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 'var(--space-2) var(--space-1)',
  border: '1px solid var(--hairline)', borderRadius: 'var(--radius-md)', background: 'var(--paper-surface)',
  color: 'var(--ink-primary)', cursor: 'grab', textAlign: 'center',
}
const activeCss: CSSProperties = { ...cardCss, border: '1px solid var(--accent)', background: 'var(--accent-soft)' }
const xsMuted: CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }
const nameCss: CSSProperties = { fontWeight: 600, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

function placementPoint(id: string, placement: Placement, pt: Point, rot: Rotation): Point {
  if (placement !== 'floor') return pt
  const base = getEntityBaseSize({ catalogId: id }), fp = getFootprint(base.w, base.h, rot)
  return { x: pt.x - fp.w / 2, y: pt.y - fp.h / 2 }
}

export function previewCatalogItem(bp: Blueprint, id: string, pt: Point, rot: Rotation, entityId?: string): EntityPlacementPreview | null {
  const entry = getFurniture(id)
  return entry ? previewEntityPlacement(bp, id, entityId ? pt : placementPoint(id, entry.placement, pt, rot), { entityId, rotation: rot }) : null
}

export function placeCatalogItem(bp: Blueprint, id: string, pt: Point, rot: Rotation, entityId?: string): {
  actions: EditorAction[]; error?: string; warn?: string
} {
  const entry = getFurniture(id)
  if (!entry) return { actions: [] }
  const res = applyEntityPlacement(bp, id, entityId ? pt : placementPoint(id, entry.placement, pt, rot), { entityId, rotation: rot })
  if (entry.placement !== 'floor' && (!res.allowed || !res.entity)) return { actions: [], error: res.issues[0]?.message ?? '当前位置无法放置' }
  const actions: EditorAction[] = []
  if (res.blueprint !== bp) {
    actions.push({ type: 'edit', blueprint: res.blueprint })
    if (!entityId && res.entity) actions.push({ type: 'select', selection: { type: 'entity', id: res.entity.id } })
  }
  return { actions, warn: res.issues[0] ? `已放置（冲突：${res.issues[0].message}）` : undefined }
}

export function rotateEntitySelection(bp: Blueprint, id: string, dir: 1 | -1 = 1): { action?: EditorAction; error?: string } {
  const res = rotateEntity(bp, id, dir)
  return res.blueprint !== bp ? { action: { type: 'edit', blueprint: res.blueprint } } : res.issues[0] ? { error: res.issues[0].message } : {}
}

const matchesCat = (id: string, e: FurnitureCatalogEntry, c: CatalogCategory) =>
  c === 'custom' ? id === 'custom_object'
    : id !== 'custom_object' && (c === 'surface' || c === 'wall' ? e.placement === c
      : e.placement === 'floor' && (c === 'large' ? (e.salience ?? 0) >= ANCHOR_SALIENCE_THRESHOLD : (e.salience ?? 0) < ANCHOR_SALIENCE_THRESHOLD))

const meters = (w: number, h: number) => `${(w * HOUSE_GRID_SIZE_METERS).toFixed(1)}×${(h * HOUSE_GRID_SIZE_METERS).toFixed(1)}m`

/** Left slide-out catalog drawer shown only in furniture mode. Supports click and HTML5 drag placement. */
export function FurnitureCatalogDrawer({
  open, activeCatalogId, onClose, onSelectCatalogId, onDragStartCatalog, onDragEndCatalog,
}: FurnitureCatalogDrawerProps) {
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<CatalogCategory>('large')
  const entries = useMemo(() => {
    const all = Object.entries(HOUSE_CATALOG.furniture), q = query.trim().toLowerCase()
    return q ? all.filter(([id, e]) => id.toLowerCase().includes(q) || e.defaultName.toLowerCase().includes(q)
      || e.tags.some(t => t.toLowerCase().includes(q)) || (e.modularGroup && getModularGroupLabel(e.modularGroup).toLowerCase().includes(q)))
      : all.filter(([id, e]) => matchesCat(id, e, cat))
  }, [query, cat])

  return (
    <SideDrawer title="家具图鉴" open={open} onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        <input type="search" aria-label="搜索家具" placeholder="搜索名称 / ID / 标签 / 拼接组…" value={query} onChange={e => setQuery(e.target.value)} className="hw-input" />
        {query.trim() ? <div style={xsMuted}>匹配 {entries.length} 项</div> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {CATS.map(([k, l]) => <Chip key={k} pressed={cat === k} onClick={() => setCat(k)}>{l}</Chip>)}
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 'var(--space-2)' }}>
          {entries.map(([id, entry]) => (
            <button
              key={id} type="button" draggable data-catalog-id={id} aria-pressed={activeCatalogId === id}
              style={activeCatalogId === id ? activeCss : cardCss} title={`${entry.defaultName} (${id})`}
              onClick={() => onSelectCatalogId(id)}
              onDragStart={e => {
                e.dataTransfer.setData('application/x-house-catalog', id); e.dataTransfer.setData('text/plain', id)
                e.dataTransfer.effectAllowed = 'copy'; onDragStartCatalog(id)
              }}
              onDragEnd={onDragEndCatalog}
            >
              <FurnitureThumbnail catalogId={id} size={40} tokens={LIGHT_PAPER_TOKENS}
                entity={id === 'custom_object' ? { customColor: LIGHT_PAPER_TOKENS.furnPlantLeaf } : undefined} />
              <span style={{ ...nameCss, fontSize: 'var(--text-xs)' }}>{entry.defaultName}</span>
              <span style={xsMuted}>{meters(entry.baseW, entry.baseH)}</span>
              {entry.modularGroup && (
                <span title={`${getModularGroupLabel(entry.modularGroup)}（${getModularRole(id) === 'accessory'
                  ? (entry.placement === 'surface' ? '配件，放在同组主件桌面时拼接' : '配件，靠近同组主件拼接')
                  : '主件，可与同组家具拼接'}）`}>
                  <Badge tone="ok">{getModularGroupLabel(entry.modularGroup)}</Badge>
                </span>
              )}
            </button>
          ))}
        </div>
        {!entries.length && <div style={{ ...xsMuted, padding: 'var(--space-4) 0', textAlign: 'center' }}>无匹配家具</div>}
      </div>
    </SideDrawer>
  )
}
