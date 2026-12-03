import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, RefObject } from 'react'
import { floodFillRooms } from '../../house/flood-fill.ts'
import { normalizeBlueprintCoords } from '../../house/geometry.ts'
import { starterOneBedroom } from '../../house/templates.ts'
import type { Entity, Floor, Point } from '../../house/types.ts'
import { buildFloorplanRooms, renderFloorplan } from '../canvas/floorplan-renderer.ts'
import type { FloorplanAgent, FloorplanMode, FloorplanRoom, RenderFloorplanParams } from '../canvas/floorplan-renderer.ts'
import { fitToHouse } from '../core/editor-viewport.ts'
import { Badge, Button, Chip, EdgeBadgeButton, InspectorCard, SegmentedTabs, ToolIsland } from '../design/primitives.tsx'
import { DARK_BLUEPRINT_TOKENS, LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'
import type { CanvasThemeTokens } from '../design/theme-tokens.ts'
import { CanvasBox, ExemplarGrid, galleryCaption, MaterialBoards, PrimitiveBoard } from './GalleryBoards.tsx'

/** Design System & Visual Reference Sheet (`?gallery=1`). Read-only style baseline for H-series work. */

function useElementSize<T extends HTMLElement>(): [RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) })
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
}

// ── Sample house ────────────────────────────────────────────
function galleryFloor(): { floor: Floor; rooms: FloorplanRoom[] } {
  const blueprint = normalizeBlueprintCoords(starterOneBedroom('2026-01-01T00:00:00.000Z'))
  const base = blueprint.floors[0]
  const extra: Entity[] = [{
    id: 'custom_object_1', catalogId: 'custom_object', name: '猫爬架', parentId: 'r_14', rotation: 0, x: 12, y: 13,
    customW: 2, customH: 2, customIcon: 'cat', customColor: LIGHT_PAPER_TOKENS.furnPlantPot,
  }]
  const floor: Floor = { ...base, entities: [...base.entities, ...extra] }
  return { floor, rooms: buildFloorplanRooms(floor, floodFillRooms(floor).roomCells) }
}

function HouseCanvas(props: { mode: FloorplanMode; tokens: CanvasThemeTokens; floor: Floor; rooms: FloorplanRoom[]; extra?: Partial<RenderFloorplanParams>; inset?: number }) {
  const [ref, size] = useElementSize<HTMLDivElement>()
  const viewport = useMemo(() => {
    const bp = starterOneBedroom('2026-01-01T00:00:00.000Z')
    return fitToHouse({ ...bp, floors: [props.floor] }, size, props.inset ?? 72)
  }, [props.floor, size, props.inset])
  return (
    <div ref={ref} className="hw-canvas">
      {size.width > 0 && (
        <CanvasBox width={size.width} height={size.height} deps={[props.tokens, viewport, props.mode, props.extra]}
          draw={(ctx, width, height) => renderFloorplan(ctx, { mode: props.mode, tokens: props.tokens, floor: props.floor, rooms: props.rooms, viewport, width, height, ...props.extra })} />
      )}
    </div>
  )
}

// ── Sections ────────────────────────────────────────────────
const section: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', padding: 'var(--space-8) 0', borderTop: '1px solid var(--hairline)' }

function Section({ index, title, hint, children }: { index: string; title: string; hint: string; children: ReactNode }) {
  return (
    <section style={section}>
      <header>
        <div style={{ ...galleryCaption, letterSpacing: '0.12em' }}>{index}</div>
        <h2 style={{ margin: '2px 0 0', fontSize: 'var(--text-xl)' }}>{title}</h2>
        <div style={galleryCaption}>{hint}</div>
      </header>
      {children}
    </section>
  )
}

const TOOLS = [
  { key: 'select', label: '选择', glyph: '↖' }, { key: 'wall', label: '墙体', glyph: '▭', separatorBefore: true },
  { key: 'opening', label: '门窗', glyph: '◠' }, { key: 'room', label: '房间', glyph: '▦' },
  { key: 'furniture', label: '家具', glyph: '◫' }, { key: 'erase', label: '擦除', glyph: '⌫', separatorBefore: true },
] as const

function StagePreviews({ tokens, data }: { tokens: CanvasThemeTokens; data: ReturnType<typeof galleryFloor> }) {
  const [tab, setTab] = useState<'live' | 'edit' | 'schedule'>('live')
  const agent: FloorplanAgent = { at: { x: 3, y: 10.6 }, initial: '小', activity: '窝在沙发看书', state: 'dnd' }
  const liveExtra = useMemo(() => ({ agent }), []) // eslint-disable-line react-hooks/exhaustive-deps
  const editExtra = useMemo(() => ({
    selectedIds: new Set(['bed_double_1']), invalidIds: new Set(['custom_object_1']),
    preview: { cells: [{ x: 10, y: 5 }, { x: 11, y: 5 }] as Point[], valid: true },
  }), [])
  const stage: CSSProperties = { height: 560, borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)' }
  const tabs = <SegmentedTabs ariaLabel="页面" value={tab} onChange={setTab}
    tabs={[{ key: 'live', label: '实况' }, { key: 'edit', label: '编辑' }, { key: 'schedule', label: '作息', badgeCount: 2 }]} />
  const title = <div className="hw-topbar__center hw-glass"><span className="hw-online-dot" />温暖一居室</div>
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(560px, 1fr))', gap: 'var(--space-4)' }}>
      <div className="hw-stage hw-stage--embedded" style={stage}>
        <HouseCanvas mode="live" tokens={tokens} {...data} extra={liveExtra} inset={96} />
        <div className="hw-topbar">
          <div className="hw-topbar__left">{tabs}</div>{title}
          <div className="hw-topbar__right"><Button variant="secondary" size="sm" className="hw-desktop-only">编辑房屋</Button></div>
        </div>
        <aside className="hw-rail-right hw-glass" style={{ width: 236 }}>
          <div className="hw-rail__section">
            <span className="hw-rail__title">此刻</span>
            <strong>客厅 · 三人沙发</strong>
            <div style={{ display: 'flex', gap: 6 }}><Badge tone="dnd">免打扰</Badge><Badge tone="neutral">12:00 起</Badge></div>
          </div>
          <div className="hw-rail__section">
            <span className="hw-rail__title">下一段</span>
            <div className="hw-kv">13:30 午睡 <b>卧室 · 双人床</b></div>
          </div>
        </aside>
      </div>
      <div className="hw-stage hw-stage--embedded" style={stage}>
        <HouseCanvas mode="edit" tokens={tokens} {...data} extra={editExtra} inset={96} />
        <div className="hw-topbar">
          <div className="hw-topbar__left">{tabs}</div>{title}
          <div className="hw-topbar__right"><Button variant="ghost" size="sm">撤销</Button><Button variant="primary" size="sm">发布</Button></div>
        </div>
        <EdgeBadgeButton state="reminder" count={1} />
        <InspectorCard title="双人床" subtitle={<span>卧室 · 4×4 格 · 朝南</span>} onClose={() => undefined}>
          <div className="hw-kv">位置 <b>(14, 3)</b></div>
          <div style={{ display: 'flex', gap: 6 }}><Button size="sm">旋转</Button><Button size="sm" variant="danger">删除</Button></div>
        </InspectorCard>
        <ToolIsland items={TOOLS} active="furniture" onSelect={() => undefined}
          subbar={<><Chip pressed>床具</Chip><Chip>坐具</Chip><Chip>桌台</Chip><Chip>家电</Chip><Chip>绿植</Chip></>} />
      </div>
    </div>
  )
}

function MobilePreview({ tokens, data }: { tokens: CanvasThemeTokens; data: ReturnType<typeof galleryFloor> }) {
  const extra = useMemo(() => ({
    agent: { at: { x: 3, y: 10.6 }, initial: '小', activity: '看书', state: 'dnd' as const },
    cornerInset: { top: 14, left: 14, right: 14 },
  }), [])
  return (
    <div className="hw-stage hw-stage--embedded" style={{ width: 390, height: 640, borderRadius: 28, border: '1px solid var(--glass-border)' }}>
      <HouseCanvas mode="live" tokens={tokens} {...data} extra={extra} inset={28} />
      <div className="hw-glass" style={{ position: 'absolute', left: 8, right: 8, bottom: 8, borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><strong>客厅 · 三人沙发</strong><Badge tone="dnd">免打扰</Badge></div>
        <div className="hw-kv">下一段 13:30 午睡 <b>卧室</b></div>
      </div>
    </div>
  )
}

export function DesignGallery() {
  const [dark, setDark] = useState(false)
  const data = useMemo(galleryFloor, [])
  const tokens = dark ? DARK_BLUEPRINT_TOKENS : LIGHT_PAPER_TOKENS
  useEffect(() => {
    if (dark) document.documentElement.dataset.theme = 'dark-blueprint'
    else delete document.documentElement.dataset.theme
  }, [dark])
  return (
    <main style={{ minHeight: '100vh', background: 'var(--canvas-bg)', color: 'var(--ink-primary)' }}>
      <div style={{ maxWidth: 1240, margin: '0 auto', padding: 'var(--space-8) var(--space-6)' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingBottom: 'var(--space-6)' }}>
          <div>
            <div style={{ ...galleryCaption, letterSpacing: '0.14em' }}>HOUSE · F0 STYLE BASELINE</div>
            <h1 style={{ margin: '4px 0 0', fontSize: 28, fontWeight: 600 }}>Design System &amp; Visual Reference Sheet</h1>
            <div style={galleryCaption}>暖纸淡彩建筑图纸风 · Looks Fine on Paper</div>
          </div>
          <Button variant="secondary" onClick={() => setDark(v => !v)}>{dark ? '浅纸主题' : '深蓝图主题'}</Button>
        </header>
        <Section index="01" title="实况态 / 编辑态画布" hint="starterOneBedroom 样板房 · 小人气泡 · 免打扰环 · 悬浮工具岛 · 边缘问题胶囊"><StagePreviews tokens={tokens} data={data} /></Section>
        <Section index="02" title="全量家具图鉴（29 件）" hint="8 件样板 + 21 件目录家具 · 1x / 2x 放大 · 7% 呼吸内边距 · 正面朝南三角"><ExemplarGrid tokens={tokens} /></Section>
        <Section index="03" title="材质板" hint="7 地板 · 9 墙色 · 4 边 · 5 洞口"><MaterialBoards tokens={tokens} /></Section>
        <Section index="04" title="UI 原语" hint="浅 / 深主题切换（UI-10 核验）"><PrimitiveBoard dark={dark} onToggle={() => setDark(v => !v)} /></Section>
        <Section index="05" title="移动端只读卡片 · 390px" hint="编辑入口与工具岛隐藏，右栏收为底部摘要"><MobilePreview tokens={tokens} data={data} /></Section>
      </div>
    </main>
  )
}
