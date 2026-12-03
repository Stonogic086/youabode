import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { getFurniture, HOUSE_CATALOG } from '../../house/catalog.ts'
import type { EdgeKind, Entity, Floor, FlooringMaterial, OpeningKind, Point, WallStyle } from '../../house/types.ts'
import { renderFloorplan } from '../canvas/floorplan-renderer.ts'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { MaterialSwatch } from '../canvas/material-swatch.tsx'
import { drawRotateHandles } from '../canvas/rotate-handles.ts'
import { FURNITURE_RENDERERS, FurnitureThumbnail, prepareHiDpiCanvas, renderFurnitureItem } from '../canvas/furniture/registry.ts'
import { Badge, Button, EdgeBadgeButton, EmptyStateCard, InspectorCard, Modal, SegmentedTabs, ToastBanner } from '../design/primitives.tsx'
import { InlineEditableTitle, Select, Switch, TextField } from '../design/controls.tsx'
import { TimePicker } from '../design/time-picker.tsx'
import { DARK_BLUEPRINT_TOKENS, LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'
import type { CanvasThemeTokens } from '../design/theme-tokens.ts'

export type CanvasDraw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void

export const galleryCard: CSSProperties = {
  background: 'var(--paper-surface)', border: '1px solid var(--glass-border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)',
}
export const galleryCaption: CSSProperties = { fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }

export function CanvasBox({ width, height, draw, deps, style }: { width: number; height: number; draw: CanvasDraw; deps: unknown[]; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const ctx = prepareHiDpiCanvas(ref.current, width, height)
    if (ctx) draw(ctx, width, height)
  }, [width, height, ...deps]) // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} style={{ display: 'block', ...style }} />
}

function drawGridPaper(ctx: CanvasRenderingContext2D, w: number, h: number, cell: number, t: CanvasThemeTokens): void {
  ctx.fillStyle = t.canvasBg
  ctx.fillRect(0, 0, w, h)
  ctx.beginPath()
  for (let x = cell / 2; x <= w; x += cell) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h) }
  for (let y = cell / 2; y <= h; y += cell) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5) }
  ctx.strokeStyle = t.gridMinor
  ctx.lineWidth = 1
  ctx.stroke()
}

export function ExemplarGrid({ tokens }: { tokens: CanvasThemeTokens }) {
  const ids = Object.keys(FURNITURE_RENDERERS)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {[24, 48].map(cell => (
        <div key={cell} style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'flex-end' }}>
          <div style={{ ...galleryCaption, width: 32 }}>{cell === 24 ? '1x' : '2x'}</div>
          {ids.map(id => {
            const item = getFurniture(id)
            if (!item) return null
            const entity: Entity = {
              id, catalogId: id, name: item.defaultName, parentId: '', rotation: 0, x: 0, y: 0,
              ...(id === 'custom_object' ? { customIcon: 'star', customColor: tokens.furnPlantLeaf } : {}),
            }
            const w = (item.baseW + 1) * cell
            const h = (item.baseH + 1) * cell
            return (
              <figure key={id} style={{ ...galleryCard, margin: 0, padding: 'var(--space-2)', textAlign: 'center' }}>
                <CanvasBox width={w} height={h} deps={[tokens]} draw={ctx => {
                  drawGridPaper(ctx, w, h, cell, tokens)
                  renderFurnitureItem(ctx, entity, item, tokens, { x: cell / 2, y: cell / 2, cellPx: cell, showFacing: true })
                }} />
                <figcaption style={galleryCaption}>{item.defaultName} · {item.baseW}×{item.baseH}</figcaption>
              </figure>
            )
          })}
        </div>
      ))}
      <figure style={{ ...galleryCard, margin: 0, display: 'flex', gap: 'var(--space-6)', alignItems: 'center' }}>
        <CanvasBox width={4 * 48} height={4 * 48} deps={[tokens]} draw={(ctx, w, h) => {
          drawGridPaper(ctx, w, h, 48, tokens)
          const desk = getFurniture('desk_wood')
          const chair = getFurniture('chair_desk')
          renderFurnitureItem(ctx, { id: 'd', catalogId: 'desk_wood', name: '书桌', parentId: '', rotation: 0 }, desk, tokens, { x: 48, y: 48, cellPx: 48, showLabel: true })
          renderFurnitureItem(ctx, { id: 'c', catalogId: 'chair_desk', name: '办公椅', parentId: '', rotation: 180 }, chair, tokens, { x: 48, y: 96, cellPx: 48, selected: true, showFacing: true })
        }} />
        <figcaption style={galleryCaption}>chair_desk 占地 2×1（虚线选中框），矢量按 visualW/visualH = 1×1 居中绘制，<br />与 desk_wood 中线对齐；rotation 180 → 正面朝北面向书桌。</figcaption>
      </figure>
    </div>
  )
}

/** A closed rectangular room swatch for material boards. */
function swatchFloor(opts: { flooring?: FlooringMaterial; wallStyle?: WallStyle; edge?: EdgeKind; opening?: OpeningKind }): { floor: Floor; rooms: FloorplanRoom[] } {
  const W = 6; const H = 4
  const south = opts.edge ?? 'solid_wall'
  const floor: Floor = {
    level: 1,
    edges: [
      { id: 'n', axis: 'h', x: 0, y: 0, span: W, kind: 'solid_wall' }, { id: 'w', axis: 'v', x: 0, y: 0, span: H, kind: 'solid_wall' },
      { id: 'e', axis: 'v', x: W, y: 0, span: H, kind: 'solid_wall' }, { id: 's', axis: 'h', x: 0, y: H, span: W, kind: south },
    ],
    openings: opts.opening ? [{ id: 'o', kind: opts.opening, axis: 'h', x: 1, y: H, span: HOUSE_CATALOG.openings[opts.opening].defaultSpan }] : [],
    roomSeeds: [], flooring: [], entities: [],
  }
  const cells: Point[] = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells.push({ x, y })
  return { floor, rooms: [{ id: 'r', name: '', type: 'other', cells, wallStyle: opts.wallStyle ?? 'white', flooring: opts.flooring ?? 'wood_oak' }] }
}

function Swatch({ label, tokens, spec }: { label: string; tokens: CanvasThemeTokens; spec: Parameters<typeof swatchFloor>[0] }) {
  const { floor, rooms } = useMemo(() => swatchFloor(spec), [spec])
  return (
    <figure style={{ margin: 0, textAlign: 'center' }}>
      <CanvasBox width={132} height={100} deps={[tokens]} style={{ borderRadius: 'var(--radius-md)', border: '1px solid var(--hairline)' }}
        draw={(ctx, width, height) => renderFloorplan(ctx, { mode: 'edit', tokens, floor, rooms, width, height, cornerMarks: false, viewport: { scale: 18, offset: { x: 12, y: 10 } } })} />
      <figcaption style={galleryCaption}>{label}</figcaption>
    </figure>
  )
}

export function MaterialBoards({ tokens }: { tokens: CanvasThemeTokens }) {
  const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      <div style={row}>{Object.entries(HOUSE_CATALOG.flooringMaterials).map(([k, label]) => <Swatch key={k} label={label} tokens={tokens} spec={{ flooring: k as FlooringMaterial }} />)}</div>
      <div style={row}>{Object.entries(HOUSE_CATALOG.wallStyles).map(([k, s]) => <Swatch key={k} label={s.label} tokens={tokens} spec={{ wallStyle: k as WallStyle, flooring: 'tile_white' }} />)}</div>
      <div style={row}>{Object.entries(HOUSE_CATALOG.edges).map(([k, s]) => <Swatch key={k} label={`南边：${s.label}`} tokens={tokens} spec={{ edge: k as EdgeKind }} />)}</div>
      <div style={row}>{Object.entries(HOUSE_CATALOG.openings).map(([k, s]) => <Swatch key={k} label={s.label} tokens={tokens} spec={{ opening: k as OpeningKind }} />)}</div>
    </div>
  )
}

export function PrimitiveBoard({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  const [modal, setModal] = useState(false)
  const [tab, setTab] = useState<'a' | 'b'>('a')
  const [f1, setF1] = useState({ sel: 'sleep' as 'sleep' | 'dnd' | 'wake', time: '07:30', on: true, name: '小屋', title: '主卧' })
  const tk = dark ? DARK_BLUEPRINT_TOKENS : LIGHT_PAPER_TOKENS
  const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', alignItems: 'center' }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 'var(--space-4)' }}>
      <div style={{ ...galleryCard, display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        <div style={row}><Button variant="primary">主要</Button><Button>次要</Button><Button variant="ghost">幽灵</Button><Button variant="danger">危险</Button><Button disabled>禁用</Button></div>
        <div style={row}>{(['ok', 'warn', 'danger', 'dnd', 'sleep', 'neutral'] as const).map(t => <Badge key={t} tone={t}>{t}</Badge>)}</div>
        <div style={row}><SegmentedTabs value={tab} onChange={setTab} tabs={[{ key: 'a', label: '实况' }, { key: 'b', label: '作息', badgeCount: 3 }]} /></div>
        <div style={row}><EdgeBadgeButton inline state="blocking" count={2} /><EdgeBadgeButton inline state="reminder" count={1} /><EdgeBadgeButton inline state="clear" /></div>
        <div style={row}>
          <Button onClick={() => setModal(true)}>打开弹窗</Button>
          <Button variant="secondary" onClick={onToggle}>{dark ? '切回浅纸' : '预览深蓝图'}</Button>
        </div>
        <div style={row}>{['bed_double', 'sofa_3seat', 'desk_wood', 'pot_plant', 'wardrobe'].map(id => <FurnitureThumbnail key={id} catalogId={id} tokens={dark ? DARK_BLUEPRINT_TOKENS : LIGHT_PAPER_TOKENS} />)}</div>
      </div>
      <div style={{ position: 'relative', minHeight: 260, display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        <InspectorCard inline title="属性卡" subtitle="InspectorCard" onClose={() => undefined}><div className="hw-kv">尺寸 <b>2×1</b></div></InspectorCard>
        <EmptyStateCard title="还没有作息" hint="从模板开始，或新建第一段作息。" action={<Button variant="primary" size="sm">新建</Button>} />
      </div>
      <div style={{ ...galleryCard, position: 'relative', minHeight: 200 }}>
        <ToastBanner contained toasts={[{ id: '1', tone: 'ok', text: '已发布第 3 版' }, { id: '2', tone: 'warn', text: '2 段作息需要复核' }]} onDismiss={() => undefined} />
      </div>
      <Modal open={modal} title="发布前确认" onClose={() => setModal(false)}
        footer={<><Button variant="ghost" onClick={() => setModal(false)}>取消</Button><Button variant="primary" onClick={() => setModal(false)}>发布</Button></>}>
        3 段作息的落脚点将自动重新锚定。
      </Modal>
      <div className="hw-card-paper">
        <div style={galleryCaption}>F1 表单与交互原语</div>
        <InlineEditableTitle value={f1.title} maxLength={12} ariaLabel="房间名" validate={v => (v ? null : '不能为空')} onCommit={title => setF1({ ...f1, title })} />
        <div style={row}>
          <Select ariaLabel="状态" value={f1.sel} onChange={sel => setF1({ ...f1, sel })} options={[{ value: 'sleep', label: '睡眠' }, { value: 'dnd', label: '勿扰', hint: '静音' }, { value: 'wake', label: '清醒', warn: true }]} />
          <TimePicker ariaLabel="开始时间" value={f1.time} onChange={time => setF1({ ...f1, time })} />
        </div>
        <Switch checked={f1.on} onChange={on => setF1({ ...f1, on })} label="自动作息" />
        <TextField label="名称" value={f1.name} maxLength={16} counter={{ value: f1.name.length, max: 16 }} onChange={name => setF1({ ...f1, name })} />
        <div className="hw-swatch-row">
          {(['white', 'concrete', 'gold', 'war_brick'] as const).map(w => <MaterialSwatch key={w} kind="wall" wallStyle={w} tokens={tk} title={w} />)}
          {([null, 'wood_oak', 'tile_white', 'tatami', 'carpet', 'concrete_floor'] as const).map(f => <MaterialSwatch key={f ?? 'none'} kind="floor" flooring={f} tokens={tk} title={f ?? '未铺设'} />)}
        </div>
        <CanvasBox width={200} height={96} deps={[dark]} draw={(ctx, w, h) => {
          drawGridPaper(ctx, w, h, 16, tk)
          renderFurnitureItem(ctx, { id: 's', catalogId: 'sofa_3seat', name: '三人沙发', parentId: '', rotation: 0 }, getFurniture('sofa_3seat'), tk, { x: 68, y: 32, cellPx: 16, selected: true })
          drawRotateHandles(ctx, { x: 68, y: 32, w: 64, h: 32 }, tk, 'cw')
        }} />
      </div>
    </div>
  )
}
