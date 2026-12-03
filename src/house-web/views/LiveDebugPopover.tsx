import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { getFurniture, HOUSE_CATALOG } from '../../house/catalog.ts'
import { adjacentCells, cellKey, entityWorldCells, neighbors4 } from '../../house/geometry.ts'
import type { BakedHouse, Blueprint, Floor, HouseAgentState, Point } from '../../house/types.ts'
import { roomFloorLabel } from '../../house/reanchor.ts'
import { Select } from '../design/controls.tsx'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { Badge, Button, Chip, CloseButton } from '../design/primitives.tsx'
import type { SaveBakedPromptsRequest } from '../core/http-protocol.ts'
import { EditablePromptBox, promptBoxStyle } from './PromptTextEditor.tsx'

export { L1PromptModal } from './PromptTextEditor.tsx'

export type DebugTarget = { kind: 'room'; roomId: string } | { kind: 'entity'; entityId: string }

export interface LiveDebugPopoverProps {
  target: DebugTarget
  blueprint: Blueprint
  bakedHouse: BakedHouse
  rooms: readonly FloorplanRoom[]
  isMobile: boolean
  onSaveBakedPrompts?: (request: SaveBakedPromptsRequest) => Promise<void>
  onSelectTarget: (target: DebugTarget) => void
  onClose: () => void
}

const xsMuted: CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }
const col4: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 }
const wrap4: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 4 }
const ROLES = {
  anchor: '落脚点大件',
  group_member: '聚合大件成员',
  attached_small: '附属小件',
  surface: '桌面摆件',
  wall: '挂墙物件',
} as const

function cellBox(cells: readonly Point[]) {
  const xs = cells.map(c => c.x)
  const ys = cells.map(c => c.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs) + 1, y0: Math.min(...ys), y1: Math.max(...ys) + 1 }
}

/** Compute live agent marker world cell coordinates from anchor bbox or largest free room component. */
export function computeLiveAgentPoint(floor: Floor, baked: BakedHouse, agent: HouseAgentState): Point {
  if (agent.currentAnchorId) {
    const ids = new Set(baked.groupMembers[agent.currentAnchorId] ?? [agent.currentAnchorId])
    const cells = floor.entities.filter(e => !e.hidden && ids.has(e.id)).flatMap(e => entityWorldCells(e))
    if (cells.length) {
      const b = cellBox(cells)
      return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }
    }
  }
  const all = baked.roomCells[agent.currentRoomId] ?? []
  const occ = new Set(
    floor.entities
      .filter(e => !e.hidden && getFurniture(e.catalogId)?.placement === 'floor')
      .flatMap(e => entityWorldCells(e).map(cellKey)),
  )
  const free = all.filter(c => !occ.has(cellKey(c)))
  const left = new Map((free.length ? free : all).map(c => [cellKey(c), c]))
  if (!left.size) return { x: 0.5, y: 0.5 }
  let best: Point[] = []
  for (const [k0, c0] of left) {
    left.delete(k0)
    const comp = [c0]
    for (let i = 0; i < comp.length; i++) {
      for (const n of neighbors4(comp[i]!)) {
        const nk = cellKey(n)
        const c = left.get(nk)
        if (!c) continue
        left.delete(nk)
        comp.push(c)
      }
    }
    if (comp.length > best.length) best = comp
  }
  const cx = best.reduce((s, c) => s + c.x, 0) / best.length
  const cy = best.reduce((s, c) => s + c.y, 0) / best.length
  const pick = best.reduce((a, b) =>
    (b.x - cx) ** 2 + (b.y - cy) ** 2 < (a.x - cx) ** 2 + (a.y - cy) ** 2 ? b : a,
  )
  return { x: pick.x + 0.5, y: pick.y + 0.5 }
}

export function hitTestLive(floor: Floor, rooms: readonly FloorplanRoom[], pt: Point): DebugTarget | null {
  const byId = new Map(floor.entities.map(e => [e.id, e]))
  for (const pl of ['surface', 'wall', 'floor'] as const) {
    for (let i = floor.entities.length - 1; i >= 0; i--) {
      const e = floor.entities[i]!
      if (e.hidden || (getFurniture(e.catalogId)?.placement ?? 'floor') !== pl) continue
      const cells = entityWorldCells(e, pl === 'surface' ? byId.get(e.parentId) : undefined)
      if (!cells.length) continue
      const b = cellBox(cells)
      if (pt.x >= b.x0 && pt.x <= b.x1 && pt.y >= b.y0 && pt.y <= b.y1) {
        return { kind: 'entity', entityId: e.id }
      }
    }
  }
  const key = cellKey({ x: Math.floor(pt.x), y: Math.floor(pt.y) })
  const room = rooms.find(r => r.cells.some(c => cellKey(c) === key))
  return room ? { kind: 'room', roomId: room.id } : null
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.body.appendChild(Object.assign(document.createElement('textarea'), { value: text }))
    ta.select()
    try { return document.execCommand?.('copy') ?? false }
    catch { return false }
    finally { ta.remove() }
  }
}

function useCopied(resetKey: unknown) {
  const [ok, setOk] = useState(false)
  useEffect(() => { setOk(false) }, [resetKey])
  const copy = (text: string) => void copyText(text).then(done => done && setOk(true))
  return [ok, copy] as const
}

export function ViewCopyBox({ title, text }: { title: string; text: string }) {
  const [ok, copy] = useCopied(text)
  return (
    <div style={col4}>
      <div className="hw-kv" style={{ alignItems: 'center' }}>
        <span className="hw-rail__title">{title}</span>
        <Button size="sm" variant="ghost" onClick={() => copy(text)}>{ok ? '已复制 ✓' : '一键复制'}</Button>
      </div>
      <pre style={promptBoxStyle}>{text || '（无视角文本）'}</pre>
    </div>
  )
}

function entryLabel(
  key: string,
  roomId: string,
  floor: Floor,
  baked: BakedHouse,
  byCell: ReadonlyMap<string, string>,
): string {
  const id = key.startsWith('from_') ? key.slice(5) : key
  if (id === 'default') return '默认视角'
  if (id.startsWith('vdiv_')) {
    const other = Object.keys(baked.rooms).find(
      r => r !== roomId && (id === `vdiv_${roomId}_${r}` || id === `vdiv_${r}_${roomId}`),
    )
    return other ? `隐形分区（通往${baked.rooms[other]!.name}）` : '隐形分区视角'
  }
  const op = floor.openings.find(o => o.id === id)
  if (!op) return id
  if (op.kind === 'main_entrance') return '入户大门'
  const other = adjacentCells(op).map(c => byCell.get(cellKey(c))).find(r => r && r !== roomId)
  const label = HOUSE_CATALOG.openings[op.kind].label
  return other && baked.rooms[other] ? `${label}（通往${baked.rooms[other]!.name}）` : label
}

interface PopoverView {
  title: ReactNode
  sub?: ReactNode
  body: ReactNode
}

/** L2 debug popover triggered by clicking a room or entity on the live canvas. */
export function LiveDebugPopover({ target, blueprint, bakedHouse: baked, rooms, isMobile, onSaveBakedPrompts, onSelectTarget, onClose }: LiveDebugPopoverProps) {
  const floor = blueprint.floors[0]
  const byCell = useMemo(() => {
    const m = new Map<string, string>()
    for (const [id, cells] of Object.entries(baked.roomCells)) {
      for (const c of cells) m.set(cellKey(c), id)
    }
    return m
  }, [baked])

  const roomViews = target.kind === 'room' ? (baked.roomViews[target.roomId] ?? {}) : null
  const entryKeys = useMemo(() => Object.keys(roomViews ?? {}), [roomViews])
  const defKey = target.kind === 'room' ? `from_${baked.defaultEntryDoor[target.roomId] ?? 'default'}` : 'from_default'
  const [entrySelection, setEntrySelection] = useState<{ roomId: string; key: string } | null>(null)

  const buildRoomView = (roomId: string): PopoverView => {
    const room = rooms.find(r => r.id === roomId)
    const br = baked.rooms[roomId]
    const area = (room?.cells.length ?? baked.roomCells[roomId]?.length ?? 0) * 0.25
    const tier = area < 6 ? '紧凑' : area <= 14 ? '适中' : '宽敞'
    const reach = baked.shortestPathEntryMatrix[baked.mainEntranceRoomId]?.[roomId]
    const ok = reach?.reachable ?? (roomId === baked.mainEntranceRoomId)
    const preferred = entrySelection?.roomId === roomId ? entrySelection.key : defKey
    const active = entryKeys.includes(preferred) ? preferred : (entryKeys[0] ?? 'from_default')
    const rType = HOUSE_CATALOG.roomTypes[room?.type ?? br?.type ?? 'other']

    return {
      title: room?.name ?? br?.name ?? roomId,
      sub: `${rType} · ${area.toFixed(1)}㎡（${tier}）`,
      body: (
        <>
          <div className="hw-kv"><span>墙面风格</span><b>{HOUSE_CATALOG.wallStyles[room?.wallStyle ?? 'white'].label}</b></div>
          <div className="hw-kv"><span>地板材质</span><b>{room?.flooring ? HOUSE_CATALOG.flooringMaterials[room.flooring] : '未铺设'}</b></div>
          <div className="hw-kv"><span>可达性</span><Badge tone={ok ? 'ok' : 'warn'}>{ok ? '主入口可达' : '不可达'}</Badge></div>
          {!ok && reach?.blockedReason && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--status-warn)' }}>{reach.blockedReason}</div>
          )}
          <div style={col4}>
            <span className="hw-rail__title">切换入口视角</span>
            <Select ariaLabel="入口视角" size="sm" value={active} onChange={key => setEntrySelection({ roomId, key })}
              options={(entryKeys.length ? entryKeys : ['from_default']).map(k => ({
                value: k, label: entryLabel(k, roomId, floor, baked, byCell) + (k === defKey ? '（默认）' : ''),
              }))} />
          </div>
          <EditablePromptBox title="房间入口视角" resetKey={JSON.stringify([roomId, active])} text={roomViews?.[active] ?? ''}
            onSave={onSaveBakedPrompts && entryKeys.includes(active)
              ? text => onSaveBakedPrompts({ kind: 'roomView', roomId, entryKey: active, text }) : undefined} />
        </>
      ),
    }
  }

  const buildEntityView = (entityId: string): PopoverView => {
    const entry = baked.entityIndex[entityId]
    if (!entry) {
      return {
        title: floor.entities.find(e => e.id === entityId)?.name ?? entityId,
        body: <span style={xsMuted}>该物件暂无局部视角文案。</span>,
      }
    }
    const rName = baked.rooms[entry.roomId]?.name ?? entry.roomId
    const title = (
      <>
        {entry.displayName}
        {entry.rawName !== entry.displayName && <span style={xsMuted}>（原名：{entry.rawName}）</span>}
      </>
    )
    const sub = `${rName} · ${ROLES[entry.role]}`
    if (entry.role !== 'anchor' && entry.role !== 'group_member') {
      const pid = entry.targetAnchorId
      const pName = pid ? (baked.entityIndex[pid]?.displayName ?? baked.anchorNames[pid] ?? pid) : null
      return {
        title,
        sub,
        body: (
          <>
            <div className="hw-kv"><span>归属解析</span><b>{pName ? `归属大件：${pName}` : `归属：${roomFloorLabel(rName)}`}</b></div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onSelectTarget(pid ? { kind: 'entity', entityId: pid } : { kind: 'room', roomId: entry.roomId })}
            >
              {pName ? `查看「${pName}」家具局部视角` : `查看「${rName}」房间入口视角`}
            </Button>
          </>
        ),
      }
    }
    const aid = entry.targetAnchorId ?? entityId
    const aEntry = baked.entityIndex[aid] ?? entry
    const blockedBy = Object.entries(baked.blockedAnchors[entry.roomId] ?? {})
      .filter(([, ids]) => ids.includes(aid))
      .map(([ek]) => entryLabel(ek === 'default' ? 'from_default' : `from_${ek}`, entry.roomId, floor, baked, byCell))
    const groups = [
      ['名下附属小件', aEntry.attachedSmallItems ?? []],
      ['桌面摆件', aEntry.surfaceChildren ?? []],
    ] as const

    return {
      title,
      sub,
      body: (
        <>
          <div style={wrap4}>
            <Badge tone={aEntry.viewFacing === 'away' ? 'dnd' : 'neutral'}>
              {aEntry.viewFacing === 'away' ? '坐具 · 背向家具视场' : '常规 · 面朝家具视场'}
            </Badge>
            {blockedBy.length > 0 && <Badge tone="warn">部分入口受阻</Badge>}
          </div>
          {blockedBy.length > 0 && (
            <div style={{ padding: 8, borderRadius: 8, background: 'var(--status-warn-bg)', fontSize: 'var(--text-xs)' }}>
              阻挡提示：经 {blockedBy.join('、')} 不可直达该落脚点
            </div>
          )}
          {groups.filter(([, ids]) => ids.length > 0).map(([label, ids]) => (
            <div key={label} style={col4}>
              <span className="hw-rail__title">{label}</span>
              <div style={wrap4}>
                {ids.map(id => (
                  <Chip key={id} onClick={() => onSelectTarget({ kind: 'entity', entityId: id })}>
                    {baked.entityIndex[id]?.displayName ?? id}
                  </Chip>
                ))}
              </div>
            </div>
          ))}
          <EditablePromptBox title="家具局部视角" resetKey={JSON.stringify([entityId, aid])} text={baked.furnitureViews[aid] ?? ''}
            onSave={onSaveBakedPrompts && Object.hasOwn(baked.furnitureViews, aid)
              ? text => onSaveBakedPrompts({ kind: 'furnitureView', anchorId: aid, text }) : undefined} />
        </>
      ),
    }
  }

  const panelStyle: CSSProperties = isMobile
    ? { top: 'calc(var(--edge-gap) * 2 + var(--control-h))', left: 8, right: 8, bottom: 'auto', width: 'auto', maxHeight: '56vh' }
    : { left: 16, right: 'auto', bottom: 24, width: 340, maxHeight: '62vh' }
  const view = target.kind === 'room' ? buildRoomView(target.roomId) : buildEntityView(target.entityId)

  return (
    <section className="hw-inspector hw-glass" style={{ ...panelStyle, display: 'flex', flexDirection: 'column' }}>
      <header className="hw-inspector__head">
        <div>
          <div className="hw-inspector__title">{view.title}</div>
          {view.sub && <div style={xsMuted}>{view.sub}</div>}
        </div>
        <CloseButton onClick={onClose} />
      </header>
      <div className="hw-inspector__body" style={{ overflowY: 'auto' }}>{view.body}</div>
    </section>
  )
}
