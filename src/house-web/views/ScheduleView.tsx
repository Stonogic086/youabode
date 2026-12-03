import { Fragment, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { DEFAULT_HOUSE_TIME_ZONE, getBrowserTimeZone, isValidTimeZone, resolveHouseTimeZone } from '../../house/house-time.ts'
import { firstScheduleRoomId, normalizeReviewReason, roomFloorLabel } from '../../house/reanchor.ts'
import { validStatusTemplate } from '../../house/settings.ts'
import type { BakedHouse, Blueprint, Schedule, ScheduleSlot } from '../../house/types.ts'
import { HouseApiConflict, HouseApiError, type HouseApiClient, type SaveScheduleResult } from '../core/api-client.ts'
import { HOUSE_SCHEDULE_DAYS, HOUSE_SCHEDULE_TIMEOUTS, scheduleSlotAt, sortScheduleSlots, validateSchedule, willFlipDndNow } from '../core/schedule-validator.ts'
import { Badge, Button, Modal } from '../design/primitives.tsx'
import { clockLabel, DAY_MINUTES, muted, ScheduleRibbon, scheduleIntervals, slotColor } from './ScheduleRibbon.tsx'
import { ScheduleSlotDrawer } from './ScheduleSlotDrawer.tsx'

export interface ScheduleDraft { base: Schedule; slots: ScheduleSlot[] }
interface Props {
  schedule: Schedule; blueprint: Blueprint; baked: BakedHouse; actualDnd: boolean; enabled: boolean; isMobile: boolean; api: HouseApiClient
  draft: ScheduleDraft | null; setDraft: Dispatch<SetStateAction<ScheduleDraft | null>>; toolbar: HTMLDivElement | null
  onSaved: (result: SaveScheduleResult) => void; onRefresh: () => Promise<boolean>; onNotify: (tone: 'ok' | 'warn' | 'danger', text: string) => void
}
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' } as const
const indent = { padding: '8px 12px', borderRadius: 'var(--radius-sm)' } as const
const danger = { ...indent, background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }

export function ScheduleView({ schedule, draft, setDraft, blueprint, baked, actualDnd, enabled, isMobile, api, toolbar, onSaved, onRefresh, onNotify }: Props) {
  const activeDraft = isMobile ? null : draft
  const firstRoom = firstScheduleRoomId(baked)
  const firstFloor = { roomId: firstRoom, roomName: firstRoom ? baked.rooms[firstRoom]!.name : null, anchorId: null, anchorName: null }
  const storedSlots = activeDraft?.slots ?? schedule.slots
  const normalizedSlots = storedSlots.map(slot => {
    const location = slot.roomId === null && firstRoom ? { ...slot, ...firstFloor } : slot
    const reviewReason = normalizeReviewReason(location, baked)
    const dnd = location.dnd || (!isMobile && location.isSleep)
    return reviewReason === location.reviewReason && dnd === location.dnd ? location : { ...location, reviewReason, dnd }
  })
  const needsSave = !!activeDraft || normalizedSlots.some((slot, i) => slot !== storedSlots[i])
  const slots = sortScheduleSlots(normalizedSlots), intervals = scheduleIntervals(slots)
  const effectiveTz = resolveHouseTimeZone(schedule.timeZone ?? getBrowserTimeZone())
  const [selection, setSelection] = useState<string>()
  const selected = slots.find(s => s.slotId === selection) ?? slots.find(s => s.needsReview) ?? slots[0]
  const { issues, ok } = validateSchedule(slots, activeDraft?.base.slots ?? schedule.slots)
  const invalidTemplates = new Set(slots.filter(s => s.statusText !== null && !validStatusTemplate(s.statusText)).map(s => s.slotId))
  const valid = ok && !invalidTemplates.size
  const reviews = slots.filter(s => s.needsReview).length
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState<{ latest: Schedule | null } | null>(null)
  const [confirm, setConfirm] = useState<{ dnd: boolean; previous: Schedule | null } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (isMobile) { setConfirm(null); setConflict(null) } }, [isMobile])

  function change(next: ScheduleSlot[]) {
    if (isMobile || busy) return
    const base = draft?.base ?? schedule
    const sorted = sortScheduleSlots(next)
    setDraft(JSON.stringify(sorted) === JSON.stringify(base.slots) ? null : { base, slots: sorted })
  }
  function add() {
    const longest = intervals.reduce<(typeof intervals)[number] | undefined>((a, b) => !a || b.duration > a.duration ? b : a, undefined)
    const minute = longest ? (longest.start + Math.floor(longest.duration / 2)) % DAY_MINUTES : 0
    const slot: ScheduleSlot = {
      slotId: `slot_${Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('_')}`, activity: '新活动', startTime: clockLabel(minute),
      ...firstFloor, locationMode: 'indoor', days: [...HOUSE_SCHEDULE_DAYS],
      ...HOUSE_SCHEDULE_TIMEOUTS, deletable: true, isSleep: false, dnd: false, statusText: null, note: null,
    }
    change([...slots, slot]); selectCard(slot.slotId)
  }
  function selectCard(id: string) {
    setSelection(id)
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-slot-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }))
  }
  async function save(previous: Schedule | null, approvedDnd?: boolean) {
    if (isMobile || busy || !needsSave || !valid) return
    setConfirm(null); setConflict(null)
    const browserTz = getBrowserTimeZone()
    const previousTz = isValidTimeZone(previous?.timeZone)
      ? previous.timeZone
      : (isValidTimeZone(schedule.timeZone) ? schedule.timeZone : undefined)
    const timeZone = browserTz ?? previousTz ?? DEFAULT_HOUSE_TIME_ZONE
    const previousEffectiveTz = resolveHouseTimeZone(previous?.timeZone ?? schedule.timeZone ?? browserTz)
    const now = new Date(), target = scheduleSlotAt(slots, now, timeZone)
    if (enabled && target && willFlipDndNow(actualDnd, slots, now, previous?.slots, timeZone, previousEffectiveTz) && approvedDnd !== target.dnd) {
      setConfirm({ dnd: target.dnd, previous }); return
    }
    setBusy(true)
    try {
      const result = await api.saveSchedule({ slots, timeZone, expectedUpdatedAt: previous?.updatedAt ?? null })
      onSaved(result); setDraft(current => current === draft ? null : current)
      onNotify('ok', '作息已保存并生效')
    } catch (error) {
      if (error instanceof HouseApiConflict && error.conflict.kind === 'schedule') setConflict({ latest: error.conflict.latest.schedule })
      else if (error instanceof HouseApiError && error.status === 401) onNotify('warn', '草稿已保留，解锁后可再次保存')
      else onNotify('danger', error instanceof Error ? error.message : '作息保存失败')
    } finally { setBusy(false) }
  }
  const stale = activeDraft && activeDraft.base.updatedAt !== schedule.updatedAt
  const toolbarContent = <div style={row}>
    <Badge tone={needsSave ? 'warn' : 'ok'}>{busy ? '保存中…' : needsSave ? '有未保存修改' : '已保存'}</Badge>
    <Button size="sm" variant="primary" disabled={!needsSave || !valid || busy} onClick={() => void save(activeDraft?.base ?? schedule)}>保存并立即生效</Button>
  </div>

  return <div className="hw-schedule-layout" style={{ maxWidth: 1160, marginInline: 'auto',
    paddingTop: enabled ? 'calc(var(--edge-gap) * 2 + var(--control-h))' : 'calc(var(--edge-gap) * 3 + var(--control-h) * 2)',
    gridTemplateRows: 'auto minmax(0, 1fr)', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1.25fr) minmax(310px, 1fr)' }}>
    {!isMobile && toolbar && createPortal(toolbarContent, toolbar)}
    <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 10 }}>
      {isMobile && <div style={muted}>修改作息请在桌面端打开</div>}
      {!!reviews && <div role="status" style={{ ...indent, background: 'var(--status-warn-bg)', borderInlineStart: '3px solid var(--status-warn)' }}>
        <b>位置待复核 · {reviews} 条</b>　户型变更后原位置已回退，请核对标黄时段。
      </div>}
      {stale && <div role="status" style={{ ...indent, background: 'var(--status-warn-bg)' }}>线上作息已有变更，当前草稿已保留。</div>}
      <ScheduleRibbon intervals={intervals} selected={selected?.slotId} onSelect={selectCard} timeZone={effectiveTz} />
    </div>
    <div ref={listRef} className="hw-schedule-list" aria-label="每日时段" style={{ minWidth: 0, paddingBottom: 8 }}>
      <div style={{ ...row, paddingInline: 2 }}>
        <strong style={{ fontSize: 'var(--text-lg)' }}>每日时段</strong>
        {!isMobile && <Button size="sm" disabled={busy} onClick={add}>＋ 新增时段</Button>}
        <span style={{ ...muted, marginInlineStart: 'auto' }}>{slots.length} 个时段</span>
      </div>
      {issues.filter(i => !('slotId' in i)).map(i => <div key={i.code} role="alert" style={danger}>{i.message}</div>)}
      {slots.map(slot => {
        const interval = intervals.find(i => i.slot === slot), chosen = selected === slot, tone = slotColor(slot)
        const localIssues = issues.filter(i => 'slotId' in i && (i.code === 'duplicate_start_time' ? i.relatedSlotId === slot.slotId : i.slotId === slot.slotId))
        const roomName = (slot.roomId && baked.rooms[slot.roomId]?.name) || slot.roomName
        const location = slot.anchorId ? `${roomName ?? '房间'} · ${baked.anchorNames[slot.anchorId] ?? slot.anchorName ?? '落脚点'}` : roomFloorLabel(roomName)
        return <Fragment key={slot.slotId}>
          <article className="hw-card-paper" data-slot-id={slot.slotId} style={{ padding: 0, flexShrink: 0, borderColor: slot.needsReview ? 'var(--status-warn)' : chosen ? 'var(--accent-ring)' : undefined,
            boxShadow: chosen ? 'inset 3px 0 var(--accent), var(--shadow-card)' : undefined }}>
            <button type="button" aria-pressed={chosen} onClick={() => setSelection(slot.slotId)} style={{ background: 'transparent', color: 'inherit',
              border: 0, cursor: 'pointer', borderRadius: 'inherit', display: 'grid', gap: 6, padding: '12px 16px', width: '100%', textAlign: 'left' }}>
              <span style={{ ...row, justifyContent: 'space-between' }}>
                <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-secondary)' }}>{slot.startTime || '––:––'} → {interval?.endLabel ?? '––:––'}</b>
                <span style={row}>{!slot.deletable && <Badge tone="sleep">🔒 主睡觉</Badge>}{slot.dnd && <Badge tone="dnd">免打扰</Badge>}</span>
              </span>
              <strong style={{ fontSize: 'var(--text-xl)' }}>{slot.activity || '未命名时段'}</strong>
              <span style={{ ...muted, display: 'flex', alignItems: 'center', gap: 7 }}><i style={{ width: 8, height: 8, borderRadius: '50%', background: `var(--status-${tone})` }} />
                {location}</span>
              {slot.needsReview && <span style={{ ...indent, background: 'var(--status-warn-bg)', fontSize: 'var(--text-sm)' }}>⚠ {slot.reviewReason || '请核对当前位置'}</span>}
            </button>
            {isMobile && <details style={{ margin: '0 16px 12px', ...muted }}><summary>查看高级设置</summary>
              <div>无人打扰进入 {slot.idleEnterMinutes} 分钟 · 强制进入 {slot.forceEnterMinutes} 分钟</div>
              <div style={{ overflowWrap: 'anywhere' }}>自定义 /状态：{slot.statusText ?? '使用默认文案'}</div>
              {slot.note && <div style={{ overflowWrap: 'anywhere' }}>备注：{slot.note}</div>}
            </details>}
          </article>
          {localIssues.map((i, index) => <div role="alert" key={`${i.code}-${index}`} style={danger}>{i.message}{i.code === 'duplicate_start_time' && '（间隔 0 分钟）'}</div>)}
          {invalidTemplates.has(slot.slotId) && <div role="alert" style={danger}>请使用有效的 /状态 文案与变量</div>}
        </Fragment>
      })}
    </div>
    {!isMobile && selected && <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, minHeight: 0, overflowY: 'auto' }}>
      <ScheduleSlotDrawer key={selected.slotId} slot={selected} disabled={busy} duration={intervals.find(i => i.slot === selected)?.duration} blueprint={blueprint} baked={baked}
        issues={issues.filter(i => 'slotId' in i && i.slotId === selected.slotId)} templateError={invalidTemplates.has(selected.slotId)}
        onPatch={patch => { setSelection(selected.slotId); change(slots.map(s => s === selected ? { ...s, ...patch } : s)) }} onDelete={() => { if (selected.deletable) change(slots.filter(s => s !== selected)) }} />
    </fieldset>}
    {!isMobile && confirm && <Modal open title="立即切换免打扰？" onClose={() => setConfirm(null)} footer={<>
      <Button onClick={() => setConfirm(null)}>继续编辑</Button><Button variant="primary" onClick={() => void save(confirm.previous, confirm.dnd)}>确认保存并生效</Button></>}>
      {confirm.dnd ? '保存后将立刻进入免打扰，暂存新消息。' : '保存后将立刻退出免打扰，放行暂存的未读消息。'}
    </Modal>}
    {!isMobile && conflict && <Modal open title="线上作息已有新版本" onClose={() => setConflict(null)} footer={<>
      <Button onClick={async () => {
        setConflict(null); setBusy(true)
        try {
          if (await onRefresh()) setDraft(current => current === draft ? null : current)
          else onNotify('warn', '最新版本尚未载入，当前草稿已保留')
        } finally { setBusy(false) }
      }}>刷新加载最新版本</Button>
      <Button variant="primary" onClick={() => void save(conflict.latest)}>仍以当前内容覆盖</Button></>}>
      加载最新版本会替换本页草稿。覆盖将把当前时段保存到线上。
    </Modal>}
  </div>
}
