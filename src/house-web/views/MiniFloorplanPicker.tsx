import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { normalizeBlueprintCoords } from '../../house/geometry.ts'
import { firstScheduleRoomId, roomFloorLabel, type Place } from '../../house/reanchor.ts'
import type { BakedHouse, Blueprint, Point, ScheduleSlot } from '../../house/types.ts'
import { buildFloorplanRooms, renderFloorplan } from '../canvas/floorplan-renderer.ts'
import { prepareHiDpiCanvas } from '../canvas/furniture/registry.ts'
import { fitToHouse, screenToWorld, worldToScreen } from '../core/editor-viewport.ts'
import { Modal } from '../design/primitives.tsx'
import { LIGHT_PAPER_TOKENS as tokens } from '../design/theme-tokens.ts'
import { hitTestLive } from './LiveDebugPopover.tsx'

type SlotLocation = Pick<ScheduleSlot, 'roomId' | 'anchorId'>
export const BLOCKED_HINT = '当前受阻，到点将原地执行'

export function locationBlocked(baked: BakedHouse, { roomId, anchorId }: SlotLocation) {
  if (!roomId) return false
  if (roomId !== baked.mainEntranceRoomId && !baked.shortestPathEntryMatrix[baked.mainEntranceRoomId]?.[roomId]?.reachable) return true
  return !!anchorId && !!baked.blockedAnchors[roomId]?.[baked.defaultEntryDoor[roomId] ?? 'default']?.includes(anchorId)
}

export function MiniFloorplanPicker({ blueprint, baked, selected, onPick, onClose }: {
  blueprint: Blueprint; baked: BakedHouse; selected: SlotLocation; onPick: (location: Place) => void; onClose: () => void
}) {
  const bp = useMemo(() => normalizeBlueprintCoords(blueprint), [blueprint])
  const floor = bp.floors[0]
  const rooms = useMemo(() => buildFloorplanRooms(floor, baked.roomCells), [floor, baked])
  const frame = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hover, setHover] = useState<{ point: Point; location: SlotLocation } | null>(null)
  const viewport = useMemo(() => fitToHouse(bp, size, 28), [bp, size])
  const { roomId, anchorId } = hover?.location ?? selected
  const room = roomId ?? firstScheduleRoomId(baked)
  const label = anchorId ? baked.anchorNames[anchorId] : roomFloorLabel(room && baked.rooms[room]?.name)
  const blocked = locationBlocked(baked, { roomId: room, anchorId })

  useEffect(() => {
    const el = frame.current!
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!canvas.current || !size.width || !size.height) return
    const ctx = prepareHiDpiCanvas(canvas.current, size.width, size.height)
    if (!ctx) return
    const selectedIds = anchorId ? new Set(baked.groupMembers[anchorId] ?? [anchorId]) : undefined
    renderFloorplan(ctx, { mode: 'mini', tokens, floor, rooms, viewport, ...size, selectedIds })
    if (!anchorId && room) {
      ctx.fillStyle = tokens.selectionFill
      for (const cell of baked.roomCells[room] ?? []) {
        const { x, y } = worldToScreen(cell, viewport)
        ctx.fillRect(x, y, viewport.scale, viewport.scale)
      }
    }
  }, [size, viewport, floor, rooms, room, anchorId, baked])

  function hit(event: MouseEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    const target = hitTestLive(floor, rooms, screenToWorld(point, viewport))
    if (!target) return null
    if (target.kind === 'room') return { point, location: { roomId: target.roomId, anchorId: null } }
    const entry = baked.entityIndex[target.entityId]
    if (!entry) return null
    const anchor = entry.role === 'anchor' ? target.entityId : entry.targetAnchorId
    return { point, location: { roomId: entry.roomId, anchorId: anchor } }
  }

  return <Modal open wide title="从平面图点选位置" onClose={onClose}>
    <div ref={frame} style={{ position: 'relative', height: 'min(48vh, 360px)', marginTop: 12, overflow: 'hidden',
      border: '1px solid var(--glass-border)', borderRadius: 'var(--radius-md)' }}>
      <canvas ref={canvas} aria-label="房间与落脚点平面图" style={{ display: 'block', cursor: hover ? 'pointer' : 'default' }}
        onMouseMove={event => setHover(hit(event))} onMouseLeave={() => setHover(null)}
        onClick={event => { const target = hit(event); if (target) onPick(target.location) }} />
      {hover && <span style={{ position: 'absolute', pointerEvents: 'none', left: Math.max(4, Math.min(hover.point.x + 8, size.width - 185)),
        top: Math.max(4, hover.point.y - 40), padding: '4px 10px', background: blocked ? 'var(--status-warn-bg)' : 'var(--paper-surface)',
        border: '1px solid var(--glass-border)', borderRadius: 'var(--radius-sm)', boxShadow: 'var(--shadow-float)' }}>
        {label}{blocked && ` · ${BLOCKED_HINT}`}
      </span>}
    </div>
    <div className="hw-kv" style={{ marginTop: 8 }}><span>点击家具或房间地板选择位置</span><b>{label}</b></div>
  </Modal>
}
