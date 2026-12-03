import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ANCHOR_SALIENCE_THRESHOLD, effectiveSalience, getFurniture, HOUSE_CATALOG } from '../../house/catalog.ts'
import type { FloodFillResult } from '../../house/flood-fill.ts'
import { adjacentCells, cellKey } from '../../house/geometry.ts'
import { houseTextLength } from '../../house/house-text.ts'
import type { Blueprint, Floor, ValidationIssue, ValidationResult } from '../../house/types.ts'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { TextField } from '../design/controls.tsx'
import { Badge, CloseButton, EdgeBadgeButton, SegmentedTabs } from '../design/primitives.tsx'
import type { FocusScope } from './edit-focus.ts'
export { drawFocusPulse, useEditFocus } from './edit-focus.ts'

export type InspectorTab = 'overview' | 'issues'
export interface EditInspectorPanelProps {
  open: boolean; tab: InspectorTab; blueprint: Blueprint; rooms: readonly FloorplanRoom[]
  topology: FloodFillResult; validation: ValidationResult; validationPending: boolean
  onChange: (next: { open: boolean; tab: InspectorTab }) => void
  onSelectRoom: (room: FloorplanRoom) => void; onFocusIssue: (issue: ValidationIssue) => FocusScope
}

export const colCss: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 }
export const wrapCss: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 4 }
const row: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }
const xs: CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }
const panelCss: CSSProperties = {
  position: 'absolute', top: 'calc(var(--edge-gap) * 2 + var(--control-h))', right: 'var(--edge-gap)',
  zIndex: 'var(--z-panel)', width: 320, maxHeight: 'calc(100% - 112px)', borderRadius: 'var(--radius-lg)',
  display: 'flex', flexDirection: 'column', overflow: 'hidden',
}
const card: CSSProperties = {
  padding: '8px 10px', gap: 3,
}
const btnCard: CSSProperties = { ...card, width: '100%', textAlign: 'left', cursor: 'pointer' }

/** Shared text input control with live character count and validation error display. */
export function PropTextInput({ label, value, limit, hint, onCommit }: {
  label: string; value: string; limit: number; hint?: string; onCommit: (v: string) => string | null
}) {
  const [text, setText] = useState(value), [err, setErr] = useState<string | null>(null)
  useEffect(() => { setText(value); setErr(null) }, [value])
  return <TextField label={label} aria-label={label} value={text} placeholder="个人备忘…" hint={hint}
    counter={{ value: houseTextLength(text), max: limit }} error={err}
    onChange={next => { setText(next); setErr(onCommit(next)) }} />
}

function OverviewBody({ floor, rooms, topology, warnings, onSelectRoom }: {
  floor: Floor; rooms: readonly FloorplanRoom[]; topology: FloodFillResult; warnings: readonly ValidationIssue[]; onSelectRoom: (r: FloorplanRoom) => void
}) {
  const stats = useMemo(() => {
    let large = 0, small = 0, surface = 0, wall = 0
    for (const e of floor.entities) {
      const c = e.hidden ? undefined : getFurniture(e.catalogId)
      if (!c) continue
      if (c.placement === 'surface') surface++
      else if (c.placement === 'wall') wall++
      else if (effectiveSalience(e) >= ANCHOR_SALIENCE_THRESHOLD) large++
      else small++
    }
    const main = floor.openings.find(o => o.kind === 'main_entrance')
    const mainId = main ? adjacentCells(main).map(c => topology.roomIdByCell.get(cellKey(c))).find(Boolean) ?? null : null
    const unreachable = new Set(warnings.filter(w => w.code === 'unreachable_room' && w.targetId).map(w => w.targetId!))
    return { area: rooms.reduce((s, r) => s + r.cells.length, 0) * 0.25, large, small, surface, wall, mainId, unreachable }
  }, [floor.entities, floor.openings, rooms, topology.roomIdByCell, warnings])

  const cards = [
    ['房间总数', `${rooms.length} 间`],
    ['室内总面积', `${stats.area.toFixed(1)} ㎡`],
    ['大件落地 / 小件落地', `${stats.large} / ${stats.small}`],
    ['桌面 / 挂墙', `${stats.surface} / ${stats.wall}`],
  ] as const

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {cards.map(([l, v]) => <div key={l} className="hw-card-paper" style={card}><span style={xs}>{l}</span><b>{v}</b></div>)}
      </div>
      {rooms.length > 10 && (
        <div role="status" className="hw-card-paper" style={{ ...card, background: 'var(--status-warn-bg)', borderColor: 'var(--status-warn)', fontSize: 'var(--text-xs)' }}>
          当前房间数超过 10 个，房屋总览文案将自动折叠次要房间
        </div>
      )}
      <div style={colCss}>
        <span className="hw-rail__title">房间列表（点击定位并选中）</span>
        {!rooms.length ? <span style={xs}>未形成闭合房间，请先围合墙体</span> : rooms.map(r => (
          <button key={r.id} className="hw-card-paper" type="button" style={btnCard} onClick={() => onSelectRoom(r)}>
            <div style={row}><b style={{ fontSize: 'var(--text-sm)' }}>{r.name}</b><span style={xs}>{(r.cells.length * 0.25).toFixed(1)} ㎡</span></div>
            <div style={wrapCss}>
              <span style={xs}>{HOUSE_CATALOG.roomTypes[r.type]}</span>
              {stats.mainId === r.id && <Badge tone="ok">入户大门</Badge>}
              {stats.unreachable.has(r.id) && <Badge tone="warn">不可达</Badge>}
              {!r.cells.length && <Badge tone="danger">未闭合</Badge>}
            </div>
          </button>
        ))}
      </div>
    </>
  )
}

function IssuesBody({ validation, pending, onFocusIssue }: {
  validation: ValidationResult; pending: boolean; onFocusIssue: EditInspectorPanelProps['onFocusIssue']
}) {
  const [feedback, setFeedback] = useState<{ issue: ValidationIssue; scope: FocusScope } | null>(null)
  const { blockingErrors, warnings } = validation
  const groups = [
    ['阻断错误（禁止发布）', 'danger', blockingErrors, '无阻断错误'],
    ['警告', 'warn', warnings, '无警告'],
  ] as const
  return (
    <>
      {pending && <span style={xs}>正在实时校验…</span>}
      {!blockingErrors.length && !warnings.length && <Badge tone="ok">✓ 全部校验通过，可以发布</Badge>}
      {groups.map(([title, tone, items, empty]) => {
        const accent = `var(--status-${tone})`
        return (
          <section key={title} style={{ ...colCss, gap: 6 }}>
            <div style={row}><span className="hw-rail__title" style={{ color: accent }}>{title}</span><Badge tone={items.length ? tone : 'neutral'}>{items.length}</Badge></div>
            {!items.length ? <span style={xs}>{empty}</span> : items.map((item, i) => (
              <button key={`${item.code}-${item.targetId ?? i}`} className="hw-card-paper" type="button"
                style={{ ...btnCard, background: `var(--status-${tone}-bg)`, borderColor: accent }}
                onClick={() => setFeedback({ issue: item, scope: onFocusIssue(item) })}>
                <b style={{ fontSize: 'var(--text-sm)', color: tone === 'danger' ? accent : 'var(--ink-primary)' }}>{item.message}</b>
                <span style={xs} aria-live="polite">{feedback?.issue !== item ? '点击定位' : feedback.scope === 'house'
                  ? '已定位全屋范围' : feedback.scope === 'empty' ? '图纸为空，暂无可定位的图形' : '已定位到问题位置'}</span>
              </button>
            ))}
          </section>
        )
      })}
    </>
  )
}

/** Right-side dual-state inspector: edge capsule when collapsed, overview + validation tabs when open. */
export function EditInspectorPanel({
  open, tab, blueprint, rooms, topology, validation, validationPending, onChange, onSelectRoom, onFocusIssue,
}: EditInspectorPanelProps) {
  const { blockingErrors, warnings } = validation
  if (!open) {
    const state = blockingErrors.length ? 'blocking' : warnings.length ? 'reminder' : 'clear'
    return <EdgeBadgeButton state={state} count={blockingErrors.length || warnings.length || undefined} onClick={() => onChange({ open: true, tab })} />
  }
  return (
    <aside className="hw-glass" style={panelCss} aria-label="户型与校验">
      <header className="hw-inspector__head">
        <SegmentedTabs ariaLabel="检查器切换" value={tab} onChange={next => onChange({ open: true, tab: next })}
          tabs={[{ key: 'overview', label: '户型概况' }, { key: 'issues', label: '实时校验问题', badgeCount: blockingErrors.length + warnings.length || undefined }]} />
        <CloseButton onClick={() => onChange({ open: false, tab })} />
      </header>
      <div className="hw-inspector__body" style={{ flex: 1, overflowY: 'auto' }}>
        {tab === 'overview'
          ? <OverviewBody floor={blueprint.floors[0]} rooms={rooms} topology={topology} warnings={warnings} onSelectRoom={onSelectRoom} />
          : <IssuesBody validation={validation} pending={validationPending} onFocusIssue={onFocusIssue} />}
      </div>
    </aside>
  )
}
