import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ANCHOR_SALIENCE_THRESHOLD, effectiveSalience, effectiveViewFacing, getFurniture, getModularGroupLabel, getModularRole, HOUSE_CATALOG,
} from '../../house/catalog.ts'
import { getEntityBaseSize, HOUSE_GRID_SIZE_METERS, rotationFacing, segmentContains } from '../../house/geometry.ts'
import { HOUSE_TEXT_LIMITS } from '../../house/house-text.ts'
import type { Blueprint, Entity, Facing } from '../../house/types.ts'
import { resolveFloorModularGroups } from '../../house/modular-groups.ts'
import { indexFloorplanRooms, type FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { CUSTOM_OBJECT_ICONS } from '../canvas/furniture/hero-exemplars.ts'
import { FurnitureThumbnail } from '../canvas/furniture/registry.ts'
import { previewEraseEntity, updateEntityAttributes, type EntityAttributes } from '../core/editor-entities.ts'
import { updateOpening } from '../core/editor-openings.ts'
import { updateRoom, type RoomProperties } from '../core/editor-rooms.ts'
import type { EditorAction, EditorSelection } from '../core/editor-state.ts'
import { changeWallKind } from '../core/editor-walls.ts'
import { FieldRow, InlineEditableTitle, Select } from '../design/controls.tsx'
import { Button, Chip, InspectorCard } from '../design/primitives.tsx'
import { LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'
import { colCss, PropTextInput, wrapCss } from './EditInspectorPanel.tsx'
import { DraftL2Preview, useDraftPreview } from './DraftL2Preview.tsx'

export interface EditPropertyCardProps {
  draft: Blueprint; rooms: readonly FloorplanRoom[]; selection: NonNullable<EditorSelection>
  dispatch: (action: EditorAction) => void; onClose: () => void; onEraseSelection: () => void
  onNotify: (tone: 'ok' | 'warn' | 'danger' | 'neutral', text: string) => void
}

const C = HOUSE_CATALOG, T = LIGHT_PAPER_TOKENS, GM = HOUSE_GRID_SIZE_METERS, LIM = HOUSE_TEXT_LIMITS
const MEMO = '仅个人备忘，AI无法看见'
const DIR: Record<Facing, string> = { N: '北', S: '南', E: '东', W: '西' }
const ICON: Record<string, string> = { cat: '猫', box: '盒', star: '星', music: '音', game: '玩', default: '标' }
const TAG: Record<string, string> = {
  sleep: '睡眠', sit: '坐姿', rest: '休息', work: '办公', study: '学习', surface: '桌面', cook: '烹饪',
  kitchen_gear: '厨具', drink: '饮品', hobby: '爱好', books: '书籍', pet: '宠物', storage: '收纳',
  light: '照明', appliance: '电器', wash: '洗漱', tall: '高大', noisy: '有声', cozy: '温馨', custom: '自定义',
}
const PALETTE = [T.furnPlantLeaf, T.furnPlantPot, T.furnWood, T.wallGlass, T.wallStyle.purple, T.furnFacingIndicator, T.previewBad, T.furnAppliance]
const keys = <O extends object>(o: O) => Object.keys(o) as Array<keyof O>

const muted: CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }
const badCss: CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--status-danger)', fontWeight: 500 }
const swCss: CSSProperties = { width: 22, height: 22, borderRadius: 'var(--radius-sm)', cursor: 'pointer', border: '1px solid var(--hairline)' }
const scrollCss: CSSProperties = { maxHeight: 'calc(100vh - 170px)', overflowY: 'auto', ...colCss, gap: 'var(--space-2)', paddingRight: 2 }
const boxCss: CSSProperties = { ...colCss, padding: 8, borderRadius: 'var(--radius-sm)', background: 'var(--paper-sunken)', border: '1px solid var(--hairline)', gap: 8 }
const Err = ({ text }: { text: string | null }) => (text ? <span role="alert" style={badCss}>{text}</span> : null)

function Group({ title, soft, children }: { title: string; soft?: boolean; children: ReactNode }) {
  return <div style={colCss}><span className={soft ? undefined : 'hw-rail__title'} style={soft ? muted : undefined}>{title}</span><div style={wrapCss}>{children}</div></div>
}

function Stepper({ label, text, dec, inc, tip, onStep }: {
  label: string; text: string; dec: boolean; inc: boolean; tip?: string; onStep: (d: -1 | 1) => void
}) {
  return (
    <div style={colCss}>
      <span style={muted}>{label}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <Button size="sm" variant="secondary" disabled={dec} onClick={() => onStep(-1)}>−</Button>
        <span style={{ flex: 1, textAlign: 'center', fontSize: 'var(--text-xs)', fontWeight: 600 }}>{text}</span>
        <Button size="sm" variant="secondary" disabled={inc} title={tip} onClick={() => onStep(1)}>+</Button>
      </div>
    </div>
  )
}

function CustomPanel({ e, patch }: { e: Entity; patch: (a: EntityAttributes, codes: string[]) => string | null }) {
  const [err, setErr] = useState<string | null>(null)
  const { w, h } = getEntityBaseSize(e), sal = effectiveSalience(e)
  const { customIcon: ic0 = 'default', customColor: col0, customTags: tags = [] } = e
  const area = (w * h * 0.25).toFixed(2)
  const dim = (cw: number, ch: number) => setErr(patch({ customW: cw, customH: ch }, ['entity_custom_size']))
  return (
    <div style={boxCss}>
      <span
        className={`hw-badge hw-badge--${sal >= ANCHOR_SALIENCE_THRESHOLD ? 'ok' : 'neutral'}`}
        style={{ height: 'auto', whiteSpace: 'normal', padding: '4px 8px', lineHeight: 1.35, borderRadius: 'var(--radius-sm)' }}
      >
        {sal >= ANCHOR_SALIENCE_THRESHOLD ? `占地 ${area}㎡ → 大件（可作为独立落脚点）` : `占地 ${area}㎡ → 小件（附属于附近大件）`}
      </span>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <Stepper label={`宽 (${(w * GM).toFixed(1)}m)`} text={`${w}格`} dec={w <= 1} inc={(w + 1) * h > 12} onStep={d => dim(w + d, h)} />
        <Stepper label={`深 (${(h * GM).toFixed(1)}m)`} text={`${h}格`} dec={h <= 1} inc={w * (h + 1) > 12} onStep={d => dim(w, h + d)} />
      </div>
      <Group soft title="图标">
        {CUSTOM_OBJECT_ICONS.map(ic => (
          <Chip key={ic} pressed={ic0 === ic} onClick={() => setErr(patch({ customIcon: ic }, []))}>
            <FurnitureThumbnail catalogId="custom_object" size={18} entity={{ customIcon: ic, customColor: col0 }} />
            <span>{ICON[ic] ?? ic}</span>
          </Chip>
        ))}
      </Group>
      <Group soft title="色板">
        {PALETTE.map((c, i) => (
          <button key={c} type="button" aria-label={`色板 ${i + 1}`} aria-pressed={col0 === c}
            onClick={() => setErr(patch({ customColor: col0 === c ? undefined : c }, ['entity_custom_color']))}
            style={{ ...swCss, background: c, outline: col0 === c ? '2px solid var(--accent-strong)' : undefined }} />
        ))}
      </Group>
      <Group soft title={`预设语义标签（1–3 个，已选 ${tags.length}/3）`}>
        {C.presetTags.map(tag => {
          const on = tags.includes(tag)
          return (
            <Chip key={tag} pressed={on} onClick={() => {
              if (on && tags.length <= 1) return setErr('自定义标签至少保留 1 个')
              if (!on && tags.length >= 3) return setErr('最多选择 3 个语义标签')
              setErr(patch({ customTags: on ? tags.filter(t => t !== tag) : [...tags, tag] }, ['entity_custom_tags']))
            }}>{TAG[tag] ?? tag}</Chip>
          )
        })}
      </Group>
      <Err text={err} />
    </div>
  )
}

function EntityBody({ draft, rooms, e, act, patch, preview }: {
  draft: Blueprint; rooms: readonly FloorplanRoom[]; e: Entity; act: (a: EditorAction) => void; preview: ReactNode
  patch: (attrs: EntityAttributes, codes: string[]) => string | null
}) {
  const floor = draft.floors[0], entry = getFurniture(e.catalogId), pl = entry?.placement ?? 'floor'
  const modularGroup = entry?.modularGroup
  const group = useMemo(() => {
    if (!modularGroup) return undefined
    const parent = pl === 'surface' ? floor.entities.find(x => x.id === e.parentId) : undefined
    const parentEntry = parent ? getFurniture(parent.catalogId) : undefined
    if (pl === 'surface' && (!parentEntry || parentEntry.modularGroup !== modularGroup || getModularRole(parent!.catalogId) !== 'primary')) {
      return undefined
    }
    return resolveFloorModularGroups(floor, indexFloorplanRooms(rooms)).groupByEntityId.get(pl === 'surface' ? e.parentId : e.id)
  }, [floor, rooms, modularGroup, pl, e.parentId, e.id])
  const children = useMemo(() => previewEraseEntity(floor, e.id).children, [floor, e.id])
  const dir = DIR[pl === 'wall' && e.mountedEdge ? e.mountedEdge.facing : rotationFacing(e.rotation)]
  return (
    <>
      <span style={muted}>{effectiveViewFacing(e) === 'away' ? `坐具 · 朝向：${dir} · 近景坐上背向该家具` : `常规 · 正面朝向：${dir} · 近景面朝该家具`}</span>
      {modularGroup && <span style={muted}>拼接组：{getModularGroupLabel(modularGroup)}{group
        ? ` · 当前已拼接为「${group.canvasLabel}」`
        : getModularRole(e.catalogId) === 'accessory'
          ? (pl === 'surface' ? '（配件，放在同组主件桌面时自动拼接）' : '（配件，紧邻同组主件时自动拼接）')
          : '（主件）'}</span>}
      {e.catalogId === 'pet_bed' && (
        <Group title="窝里的宠物">
          {([[undefined, '空窝'], ['cat', '带猫'], ['dog', '带狗']] as const).map(([petVariant, label]) => (
            <Chip key={label} pressed={e.petVariant === petVariant} onClick={() => patch({ petVariant }, [])}>{label}</Chip>
          ))}
        </Group>
      )}
      {e.catalogId === 'custom_object' && <CustomPanel e={e} patch={patch} />}
      {children.length > 0 && (
        <Group title={`桌面上的物件 (${children.length})`}>
          {children.map(c => <Chip key={c.id} onClick={() => act({ type: 'select', selection: { type: 'entity', id: c.id } })}>{c.name}</Chip>)}
        </Group>
      )}
      {preview}
      <PropTextInput label="家具备注" value={e.note ?? ''} limit={LIM.note} hint={MEMO} onCommit={v => patch({ note: v || undefined }, ['entity_note_length'])} />
    </>
  )
}

/** Right-side context card shown when a room, edge, opening, or furniture item is selected. */
export function EditPropertyCard({ draft, rooms, selection, dispatch, onClose, onEraseSelection, onNotify }: EditPropertyCardProps) {
  const [subErr, setSubErr] = useState<string | null>(null)
  useEffect(() => { setSubErr(null) }, [selection.type, selection.id])
  const floor = draft.floors[0]
  const preview = useDraftPreview(draft, selection)

  const applyFloor = (res: ReturnType<typeof changeWallKind>) => {
    const bad = res.issues.find(i => i.severity === 'blocking')
    if (bad) return setSubErr(bad.message)
    setSubErr(null); if (res.floor !== floor) dispatch({ type: 'editFloor', floor: res.floor })
  }

  let view: { title: ReactNode; sub: ReactNode; del?: string; body: ReactNode } | null = null
  if (selection.type === 'room') {
    const room = floor.roomSeeds.find(r => r.id === selection.id)
    if (room) {
      const cells = rooms.find(r => r.id === selection.id)?.cells.length ?? 0
      const set = (p: RoomProperties) => {
        const res = updateRoom(draft, room.id, p)
        if (res.issues.length) return res.issues[0]!.message
        if (res.blueprint !== draft) dispatch({ type: 'edit', blueprint: res.blueprint })
        return null
      }
      view = {
        title: <InlineEditableTitle value={room.name} ariaLabel="房间名称" onCommit={name => {
          const type = keys(C.roomTypes).find(key => C.roomTypes[key] === name || C.roomTypes[key].split('/').includes(name))
          return set(type && type !== room.type ? { name, type } : { name })
        }} />, sub: `房间 · ${C.roomTypes[room.type]}`,
        body: (
          <>
            <div className="hw-kv"><span>实测面积</span><b>{(cells * 0.25).toFixed(1)} ㎡</b></div>
            <FieldRow label="房间类型"><Select ariaLabel="房间类型" value={room.type}
              options={keys(C.roomTypes).map(value => ({ value, label: C.roomTypes[value] }))}
              onChange={type => { const error = set({ type }); if (error) onNotify('danger', error) }} /></FieldRow>
            <DraftL2Preview kind="room" preview={preview} />
            <PropTextInput label="房间备注" value={room.note ?? ''} limit={LIM.note} hint={MEMO} onCommit={v => set({ note: v || undefined })} />
          </>
        ),
      }
    }
  } else if (selection.type === 'edge') {
    const edge = floor.edges.find(e => e.id === selection.id)
    if (edge) view = {
      title: C.edges[edge.kind].label, sub: '结构边属性', del: '删除此墙段',
      body: (
        <>
          <div className="hw-kv"><span>墙段长度</span><b>{(edge.span * GM).toFixed(1)}m</b></div>
          <Group title="结构边类型">
            {keys(C.edges).map(k => <Chip key={k} pressed={edge.kind === k} onClick={() => applyFloor(changeWallKind(floor, edge.id, k))}>{C.edges[k].label}</Chip>)}
          </Group>
          <Err text={subErr} />
        </>
      ),
    }
  } else if (selection.type === 'opening') {
    const op = floor.openings.find(o => o.id === selection.id)
    if (op) {
      const host = floor.edges.find(e => segmentContains(e, op))
      const kinds = keys(C.openings).filter(k => !host || C.openings[k].edgeKinds.includes(host.kind)).map(value => ({ value, label: C.openings[value].label }))
      const grow = updateOpening(floor, op.id, { span: op.span + 1 })
      view = {
        title: C.openings[op.kind].label, sub: '门窗洞口', del: '删除此洞口',
        body: (
          <>
            <FieldRow label="洞口类型"><Select ariaLabel="洞口类型" value={op.kind} options={kinds}
              onChange={kind => applyFloor(updateOpening(floor, op.id, { kind }))} /></FieldRow>
            <Stepper label="洞口跨度（0.5m 步进）" text={`${(op.span * GM).toFixed(1)}m`} dec={op.span <= 1} inc={grow.floor === floor}
              tip={grow.issues[0]?.message ?? '增大跨度'} onStep={d => applyFloor(updateOpening(floor, op.id, { span: op.span + d }))} />
            <Err text={subErr} />
          </>
        ),
      }
    }
  } else {
    const e = floor.entities.find(x => x.id === selection.id)
    if (e) {
      const entityPreview = preview?.kind === 'entity' ? preview : null
      const patch = (attrs: EntityAttributes, codes: string[]) => {
        const res = updateEntityAttributes(draft, e.id, attrs), err = res.issues.find(i => codes.includes(i.code))
        if (err) return err.message
        if (res.blueprint !== draft) dispatch({ type: 'edit', blueprint: res.blueprint })
        return null
      }
      view = {
        title: <InlineEditableTitle value={e.name} ariaLabel="家具名称" onCommit={name => patch({ name }, ['entity_name_length'])} />,
        sub: <span style={colCss}>{getFurniture(e.catalogId)?.defaultName ?? e.catalogId}{entityPreview && ` · ${entityPreview.roomName}`}
          {entityPreview?.disambiguatedName && <small style={{ color: 'var(--accent-strong)' }}>将显示为：{entityPreview.disambiguatedName}</small>}</span>,
        del: '删除此家具',
        body: <EntityBody draft={draft} rooms={rooms} e={e} act={dispatch} patch={patch} preview={<DraftL2Preview kind="entity" preview={preview} />} />,
      }
    }
  }

  return view ? (
    <InspectorCard key={`${selection.type}-${selection.id}`} title={view.title} subtitle={view.sub} onClose={onClose}>
      <div style={scrollCss}>
        {view.body}
        {view.del && <Button variant="danger" size="sm" onClick={onEraseSelection}>{view.del}</Button>}
      </div>
    </InspectorCard>
  ) : null
}
