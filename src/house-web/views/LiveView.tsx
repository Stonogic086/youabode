import { useEffect, useMemo, useRef, useState, type PointerEvent as PtrEvent } from 'react'
import { floodFillRooms } from '../../house/flood-fill.ts'
import { normalizeBlueprintCoords } from '../../house/geometry.ts'
import { formatZonedClock, getBrowserTimeZone, resolveHouseTimeZone } from '../../house/house-time.ts'
import { DEFAULT_HOUSE_AGENT_NAME } from '../../house/house-text.ts'
import { roomFloorLabel } from '../../house/reanchor.ts'
import type { PendingTransition, Point } from '../../house/types.ts'
import { agentHitRadius, buildFloorplanRooms, hitAgentLabels, renderFloorplan, type FloorplanAgent } from '../canvas/floorplan-renderer.ts'
import { prepareHiDpiCanvas } from '../canvas/furniture/registry.ts'
import { DEFAULT_GRID_PIXELS, fitToHouse, panViewport, screenToWorld, worldToScreen, zoomViewportAt } from '../core/editor-viewport.ts'
import type { HouseBootstrap } from '../core/http-protocol.ts'
import { scheduleSlotAt, sortScheduleSlots } from '../core/schedule-validator.ts'
import { Badge, Button, FloatingBar, type Tone } from '../design/primitives.tsx'
import { LIGHT_PAPER_TOKENS } from '../design/theme-tokens.ts'
import { AgentProfilePopover, type AgentProfilePopoverProps } from './AgentProfilePopover.tsx'
import { computeLiveAgentPoint, hitTestLive, LiveDebugPopover, type DebugTarget, type LiveDebugPopoverProps } from './LiveDebugPopover.tsx'

export interface LiveViewProps {
  data: HouseBootstrap
  isMobile: boolean
  exportingL3: boolean
  onEnterEdit: () => void
  onOpenL1: () => void
  onExportL3: () => void
  onSaveBakedPrompts?: LiveDebugPopoverProps['onSaveBakedPrompts']
  onSaveAgentProfile?: AgentProfilePopoverProps['onSaveAgentProfile']
  onExportJson: () => void
}

const KIND = { schedule: '作息', move: '移动', wake: '唤醒', recover: '恢复' } as const
const clamp = (s: number) => Math.max(10, Math.min(96, s))
const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
const xs = { fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' } as const
const hudPos = { position: 'absolute', zIndex: 'var(--z-hud)' } as const
const col4 = { display: 'flex', flexDirection: 'column', gap: 4 } as const
const box = { borderRadius: 8, border: '1px solid var(--hairline)' } as const
const logBox = { ...box, padding: '4px 8px', background: 'var(--paper-surface)', fontSize: 'var(--text-xs)' } as const

function mmSs(iso: string, now: number) {
  const s = Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function PendingBox({ p, now }: { p: PendingTransition; now: number }) {
  const hot = Date.parse(p.idleDeadlineAt) <= Date.parse(p.forceDeadlineAt)
  const tip = p.kind === 'force_wake_window'
    ? `强制唤醒临时放行中，到期恢复：${p.targetActivity}`
    : `即将切入作息：${p.targetActivity}`
  return (
    <div style={{ ...col4, ...box, padding: 8, background: 'var(--status-warn-bg)', borderColor: 'var(--status-warn)' }}>
      <strong style={{ fontSize: 'var(--text-xs)' }}>{tip}</strong>
      {([
        ['无人打扰倒计时', p.idleDeadlineAt, hot],
        ['强制切入倒计时', p.forceDeadlineAt, !hot],
      ] as const).map(([label, iso, soon]) => (
        <div key={label} className="hw-kv" style={soon ? { fontWeight: 700, color: 'var(--accent-strong)' } : undefined}>
          <span>{label}</span>
          <b>{mmSs(iso, now)}</b>
        </div>
      ))}
    </div>
  )
}

/** Tab 1A live stage: floorplan canvas, collapsible status rail, and L2 debug popover. */
export function LiveView({ data, isMobile, exportingL3, onEnterEdit, onOpenL1, onExportL3, onExportJson, onSaveBakedPrompts, onSaveAgentProfile }: LiveViewProps) {
  const rawBp = data.publishedBlueprint!
  const baked = data.bakedHouse!
  const world = data.worldState!
  const { schedule, recentActivityLog: log, hasUnpublishedDraft: hasDraft, hostMeta } = data
  const bp = useMemo(() => normalizeBlueprintCoords(rawBp), [rawBp])
  const floor = bp.floors[0]
  const topology = useMemo(() => floodFillRooms(floor), [floor])
  const rooms = useMemo(() => buildFloorplanRooms(floor, baked.roomCells, topology.structuralHoleByCell), [floor, baked.roomCells, topology.structuralHoleByCell])
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [{ width: w, height: h }, setSize] = useState({ width: 0, height: 0 })
  const [vp, setVp] = useState(() => ({ scale: DEFAULT_GRID_PIXELS, offset: { x: 40, y: 40 } }))
  const [fold, setFold] = useState(isMobile)
  const [debug, setDebug] = useState<DebugTarget | null>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [avatar, setAvatar] = useState<HTMLImageElement | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [timeMs, setTimeMs] = useState(0)

  useEffect(() => { setFold(isMobile) }, [isMobile])

  const safe = {
    width: isMobile || fold ? w : Math.max(320, w - 332),
    height: isMobile ? Math.max(240, h - 96) : h,
  }
  const fit = () => {
    if (w <= 0 || h <= 0) return
    const f = fitToHouse(bp, safe, isMobile ? 32 : 76)
    setVp({ ...f, scale: clamp(f.scale) })
  }
  const hasSize = w > 0 && h > 0
  useEffect(() => { if (hasSize) fit() }, [bp.blueprintId, bp.revision, hasSize])

  const zoomAt = (k: number) => {
    setVp(v => zoomViewportAt(v, clamp(v.scale * k), { x: w / 2, y: h / 2 }))
  }

  useEffect(() => {
    const el = stageRef.current
    const c = canvasRef.current
    if (!el || !c) return
    const obs = new ResizeObserver(([e]) => {
      if (e) setSize({ width: el.clientWidth, height: el.clientHeight })
    })
    obs.observe(el)
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      setVp(v => zoomViewportAt(v, clamp(v.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12)), { x: e.clientX - r.left, y: e.clientY - r.top }))
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      obs.disconnect()
      c.removeEventListener('wheel', onWheel)
    }
  }, [])

  useEffect(() => {
    setAvatar(null)
    if (!hostMeta.avatarUrl) return
    const img = new Image()
    img.onload = () => setAvatar(img)
    img.onerror = () => setAvatar(null)
    img.src = hostMeta.avatarUrl
    return () => { img.onload = null; img.onerror = null }
  }, [hostMeta.avatarUrl])

  const { agent, pendingTransition: pending } = world
  const activity = `正在${agent.currentActivity || '发呆'}`
  const agentName = hostMeta.agentName || DEFAULT_HOUSE_AGENT_NAME
  const ring = pending ? 'waking' : agent.dnd ? (agent.isSleep ? 'sleep' : 'dnd') : 'awake'

  useEffect(() => {
    if (ring !== 'waking') return
    let raf = 0
    const tick = (t: number) => {
      setTimeMs(t)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ring])

  useEffect(() => {
    if (!pending && !schedule?.slots.length) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [pending, schedule])

  const agentPt = useMemo(() => computeLiveAgentPoint(floor, baked, agent), [floor, baked, agent])

  const marker = useMemo<FloorplanAgent>(() => ({
    at: agentPt, name: agentName, initial: Array.from(agentName)[0]!, avatar,
    activity: agent.currentActivity ? activity : null, state: ring,
  }), [agentPt, agentName, avatar, agent.currentActivity, activity, ring])

  useEffect(() => {
    const c = canvasRef.current
    if (!c || !hasSize) return
    const ctx = prepareHiDpiCanvas(c, w, h)
    if (!ctx) return
    const aid = debug?.kind === 'entity' ? baked.entityIndex[debug.entityId]?.targetAnchorId : undefined
    const selectedIds = debug?.kind === 'entity'
      ? new Set((aid && baked.groupMembers[aid]) || [debug.entityId])
      : undefined
    renderFloorplan(ctx, {
      mode: 'live',
      tokens: LIGHT_PAPER_TOKENS,
      floor,
      rooms,
      structuralHoles: topology.structuralHoles,
      viewport: vp,
      width: w,
      height: h,
      cornerInset: isMobile
        ? { top: 60, left: 12, right: 12 }
        : { top: 60, left: 20, right: fold ? 128 : 344 },
      selectedIds,
      timeMs,
      agent: marker,
    })
  }, [marker, baked, debug, floor, fold, isMobile, rooms, topology.structuralHoles, w, h, timeMs, vp, hasSize])

  const gRef = useRef({ ptrs: new Map<number, Point>(), down: { x: 0, y: 0 }, moved: false })
  const onPtr = (e: PtrEvent<HTMLCanvasElement>, kind: 'd' | 'm' | 'u' | 'cancel') => {
    const r = e.currentTarget.getBoundingClientRect()
    const p = { x: e.clientX - r.left, y: e.clientY - r.top }
    const g = gRef.current
    const canvas = e.currentTarget
    const hitsAgent = () => {
      const center = worldToScreen(agentPt, vp), radius = agentHitRadius(vp.scale)
      if (dist(p, center) <= radius + 6) return true
      const ctx = hasSize && canvas.getContext('2d')
      return !!ctx && hitAgentLabels(ctx, marker, radius, p.x - center.x, p.y - center.y)
    }
    const leftClick = e.pointerType !== 'mouse' || e.button === 0
    if (kind === 'd') {
      if (!leftClick) return
      canvas.setPointerCapture(e.pointerId)
      canvas.style.cursor = 'grabbing'
      g.ptrs.set(e.pointerId, p)
      Object.assign(g, { down: p, moved: g.ptrs.size > 1 })
      return
    }
    if (kind === 'm') {
      const prev = g.ptrs.get(e.pointerId)
      if (!prev) {
        canvas.style.cursor = g.ptrs.size ? 'grabbing' : hitsAgent() ? 'pointer' : 'grab'
        return
      }
      g.ptrs.set(e.pointerId, p)
      const [a, b] = [...g.ptrs.values()]
      if (a && b) {
        const other = p === a ? b : p === b ? a : null
        if (!other) return
        const before = dist(prev, other), after = dist(p, other)
        if (!before || !after) return
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const delta = { x: (p.x - prev.x) / 2, y: (p.y - prev.y) / 2 }
        setVp(v => zoomViewportAt(panViewport(v, delta), clamp(v.scale * after / before), mid))
        g.moved = true
      } else if (g.moved || dist(p, g.down) > 5) {
        g.moved = true
        setVp(v => panViewport(v, { x: p.x - prev.x, y: p.y - prev.y }))
      }
      return
    }
    if (!g.ptrs.delete(e.pointerId) || g.ptrs.size) return
    const hit = kind !== 'cancel' && hitsAgent()
    canvas.style.cursor = hit ? 'pointer' : 'grab'
    if (kind === 'u' && !g.moved && dist(p, g.down) <= 5 && leftClick) {
      setProfileOpen(hit)
      setDebug(hit ? null : hitTestLive(floor, rooms, screenToWorld(p, vp)))
    }
  }

  const centerAgent = () => {
    const tx = safe.width / 2 - agentPt.x * vp.scale
    const ty = safe.height / 2 - agentPt.y * vp.scale
    const { x: sx, y: sy } = vp.offset
    const t0 = performance.now()
    const step = (now: number) => {
      const k = 1 - (1 - Math.min(1, (now - t0) / 220)) ** 3
      setVp(v => ({ ...v, offset: { x: sx + (tx - sx) * k, y: sy + (ty - sy) * k } }))
      if (k < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  const [tone, badgeText]: [Tone, string] = pending
    ? ['warn', pending.kind === 'force_wake_window' ? '强制唤醒窗口' : '即将切换']
    : ring === 'sleep' ? ['sleep', '🌙 睡眠中']
    : ring === 'dnd' ? ['dnd', '免打扰']
    : ['ok', '清醒']
  const effectiveTz = resolveHouseTimeZone(schedule?.timeZone ?? getBrowserTimeZone())
  const slots = schedule ? sortScheduleSlots(schedule.slots) : []
  const curSlot = scheduleSlotAt(slots, new Date(nowMs), effectiveTz)
  const nextSlot = curSlot ? slots[(slots.indexOf(curSlot) + 1) % slots.length] : undefined
  const logs = log.entries.slice(-30).reverse()
  const barBottom = isMobile ? (fold ? 72 : 'calc(46vh + 12px)') : 16

  return (
    <div ref={stageRef} className="hw-stage hw-stage--embedded">
      <canvas
        ref={canvasRef}
        className="hw-canvas" tabIndex={0} aria-label="房屋平面图；按回车查看人格资料"
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDebug(null); setProfileOpen(true) }
        }}
        style={{ touchAction: 'none', cursor: 'grab' }}
        onPointerDown={e => onPtr(e, 'd')}
        onPointerMove={e => onPtr(e, 'm')}
        onPointerUp={e => onPtr(e, 'u')}
        onPointerCancel={e => onPtr(e, 'cancel')}
      />

      {profileOpen && <AgentProfilePopover agentName={agentName} avatarUrl={hostMeta.avatarUrl}
        onSaveAgentProfile={onSaveAgentProfile} onClose={() => { setProfileOpen(false); canvasRef.current?.focus({ preventScroll: true }) }} />}
      {debug && (
        <LiveDebugPopover
          onSaveBakedPrompts={onSaveBakedPrompts}
          target={debug} blueprint={bp} bakedHouse={baked} rooms={rooms}
          isMobile={isMobile} onSelectTarget={setDebug} onClose={() => setDebug(null)}
        />
      )}

      <div style={{ ...hudPos, right: isMobile ? 8 : 16, bottom: barBottom }}>
        <FloatingBar>
          <Button size="sm" variant="ghost" aria-label="缩小" onClick={() => zoomAt(1 / 1.2)}>−</Button>
          <span style={{ ...xs, minWidth: 38, textAlign: 'center' }}>{Math.round((vp.scale / DEFAULT_GRID_PIXELS) * 100)}%</span>
          <Button size="sm" variant="ghost" aria-label="放大" onClick={() => zoomAt(1.2)}>+</Button>
          <Button size="sm" variant="secondary" onClick={fit}>居中适配</Button>
        </FloatingBar>
      </div>

      {!isMobile && fold ? (
        <Button
          size="sm" variant="secondary" className="hw-glass" onClick={() => setFold(false)}
          aria-label="展开实况栏" title="点击展开实况栏"
          style={{ ...hudPos, top: 'calc(var(--edge-gap) * 2 + var(--control-h))', right: 16,
            fontSize: 'calc(var(--text-sm) * 2)', fontWeight: 700, height: 'auto', padding: '10px 22px',
            borderRadius: 'var(--radius-pill)', lineHeight: 1.2 }}
        >
          {activity}
        </Button>
      ) : (
        <aside
          className="hw-rail-right hw-glass"
          data-collapsed={fold}
          style={isMobile && fold ? { paddingBlock: 12 } : undefined}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <Badge tone={tone}>{badgeText}</Badge>
              <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activity}</strong>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setFold(v => !v)}>{fold ? '展开' : '收起'}</Button>
          </div>
          <div className="hw-rail__section">
            <Button
              size="sm"
              variant="secondary"
              onClick={centerAgent}
              title="点击居中定位到小人"
              style={{ width: '100%', justifyContent: 'space-between' }}
            >
              <span>{agent.currentAnchorName ? `${agent.currentRoomName} · ${agent.currentAnchorName}` : roomFloorLabel(agent.currentRoomName)}</span>
              <span style={{ color: 'var(--accent-strong)' }}>定位</span>
            </Button>
            {pending && <PendingBox p={pending} now={nowMs} />}
          </div>
          <div className="hw-rail__section">
            <span className="hw-rail__title">作息节奏</span>
            {curSlot && nextSlot ? (
              <div style={{ fontSize: 'var(--text-sm)' }}>
                <div><b>{curSlot.startTime} – {nextSlot.startTime}</b> · {curSlot.activity}</div>
                <div style={xs}>下段 {nextSlot.startTime} · {nextSlot.activity}{nextSlot.dnd ? ' [免打扰]' : ''}</div>
              </div>
            ) : <span style={xs}>暂未配置作息时段</span>}
          </div>
          <div className="hw-rail__section">
            <span className="hw-rail__title">近期全屋活动</span>
            <div style={{ ...col4, maxHeight: 164, overflowY: 'auto' }}>
              {logs.length === 0 ? <span style={xs}>暂无全屋活动流水</span> : logs.map(e => (
                <div key={e.id} style={logBox}>
                  <div className="hw-kv" style={xs}>
                    <span>{formatZonedClock(e.occurredAt, effectiveTz)} · [{KIND[e.kind]}]</span>
                    <span>{e.roomName}{e.anchorName ? `·${e.anchorName}` : ''}</span>
                  </div>
                  <div>{e.summary}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="hw-rail__section">
            {!isMobile && <div style={{ position: 'relative' }}>
              <Button variant="primary" style={{ width: '100%' }} onClick={onEnterEdit}>装修编辑</Button>
              {hasDraft && <span style={{ position: 'absolute', top: -8, right: 6 }}><Badge tone="warn">有草稿</Badge></span>}
            </div>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {([
                ['查看房屋总览文案', onOpenL1, false],
                [exportingL3 ? '导出中…' : '导出高清平面图', onExportL3, exportingL3],
                ['导出 JSON', onExportJson, false],
              ] as const).map(([label, fn, disabled]) => (
                <Button key={label} size="sm" variant="secondary" disabled={disabled} onClick={fn}
                  style={{ whiteSpace: 'nowrap', flex: '1 1 auto', paddingInline: 8 }}>
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </aside>
      )}
    </div>
  )
}
