import { useEffect, useRef, useState, type ReactNode } from 'react'
import { HOUSE_TEXT_LIMITS as limits, houseTextLength } from '../../house/house-text.ts'
import { firstScheduleRoomId, placeNames, roomFloorLabel, type Place } from '../../house/reanchor.ts'
import { HOUSE_DEFAULT_TEMPLATES, renderStatus } from '../../house/settings.ts'
import type { BakedHouse, Blueprint, ScheduleSlot } from '../../house/types.ts'
import { HOUSE_SCHEDULE_TIMEOUTS, HOUSE_SLEEP_SCHEDULE_TIMEOUTS, type ScheduleIssue } from '../core/schedule-validator.ts'
import { Select, Switch } from '../design/controls.tsx'
import { Badge, Button, Chip } from '../design/primitives.tsx'
import { TimePicker } from '../design/time-picker.tsx'
import { colCss } from './EditInspectorPanel.tsx'
import { BLOCKED_HINT, locationBlocked, MiniFloorplanPicker } from './MiniFloorplanPicker.tsx'
import { muted, paper } from './ScheduleRibbon.tsx'

const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } as const
const duo = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 } as const
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="hw-field" style={{ minWidth: 0 }}><span className="hw-field__label"><b>{label}</b><small style={muted}>{hint}</small></span>{children}</div>
}

export function ScheduleSlotDrawer({ slot, duration, blueprint, baked, issues, templateError, onPatch, onDelete, disabled = false }: {
  slot: ScheduleSlot; duration?: number; blueprint: Blueprint; baked: BakedHouse; issues: ScheduleIssue[]; templateError: boolean; disabled?: boolean
  onPatch: (patch: Partial<ScheduleSlot>) => void; onDelete: () => void
}) {
  const [picker, setPicker] = useState(false)
  const template = slot.statusText ?? '', textRef = useRef<HTMLTextAreaElement>(null)
  const note = slot.note ?? ''
  const invalidNote = issues.some(i => i.code === 'slot_note_length')
  const invalidAdvanced = templateError || invalidNote || issues.some(i => ['idle_exceeds_force', 'invalid_timeout', 'status_length', 'slot_gap'].includes(i.code))
  const defaultTimeouts = slot.deletable ? HOUSE_SCHEDULE_TIMEOUTS : HOUSE_SLEEP_SCHEDULE_TIMEOUTS
  const customAdvanced = !!template || !!note || slot.idleEnterMinutes !== defaultTimeouts.idleEnterMinutes
    || slot.forceEnterMinutes !== defaultTimeouts.forceEnterMinutes
  const [advanced, setAdvanced] = useState(customAdvanced || invalidAdvanced)
  useEffect(() => { if (customAdvanced || invalidAdvanced) setAdvanced(true) }, [customAdvanced, invalidAdvanced])
  const room = slot.roomId ?? firstScheduleRoomId(baked)
  const roomName = (room && baked.rooms[room]?.name) || slot.roomName
  const floorLabel = roomFloorLabel(roomName)
  const anchorIds = room ? baked.roomAnchors[room] ?? [] : []
  const durationLabel = duration === undefined ? '待填写' : `${Math.floor(duration / 60)}小时${duration % 60}分`
  const clearReview = { needsReview: false, reviewReason: null }
  function pick(location: Place) {
    onPatch({ ...location, ...placeNames(baked, location), ...clearReview })
    setPicker(false)
  }
  function insert(key: string) {
    const el = textRef.current!, start = el.selectionStart, end = el.selectionEnd
    const variable = `{{${key}}}`, next = template.slice(0, start) + variable + template.slice(end)
    if (houseTextLength(next) > limits.statusText) return
    onPatch({ statusText: next })
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + variable.length, start + variable.length) })
  }
  const currentAnchor = slot.anchorId ? (baked.anchorNames[slot.anchorId] ?? slot.anchorName ?? '') : ''
  const preview = renderStatus(template || HOUSE_DEFAULT_TEMPLATES.statusDefault,
    { 活动: slot.activity, 房间: roomName ?? '', 落脚点: currentAnchor })

  return <aside aria-label="时段编辑" className="hw-schedule-editor hw-card-paper" style={{ padding: 0, gap: 0, minWidth: 0, alignSelf: 'start', maxHeight: '100%' }}>
    <header className="hw-inspector__head"><strong className="hw-inspector__title">编辑时段</strong>
      <span style={muted}>{slot.activity || '新时段'} · {slot.startTime}</span></header>
    <div className="hw-inspector__body" style={{ gap: 14 }}>
      <div style={duo}>
        <Field label="活动名" hint={`${houseTextLength(slot.activity)}/${limits.activity}`}>
          <input aria-label="活动名" className="hw-input" value={slot.activity} onChange={e => onPatch({ activity: e.target.value })} />
        </Field>
        <Field label="起始时间" hint={durationLabel}>
          <TimePicker ariaLabel="起始时间" disabled={disabled} value={slot.startTime} onChange={startTime => onPatch({ startTime })} />
        </Field>
      </div>
      <Field label="目标房间"><Select ariaLabel="目标房间" value={room} onChange={roomId => { if (roomId !== room) pick({ roomId, anchorId: null }) }}
        options={Object.entries(baked.rooms).map(([id, r]) => {
          const warn = locationBlocked(baked, { roomId: id, anchorId: null })
          return { value: id, label: r.name, warn, hint: warn ? BLOCKED_HINT : undefined }
        })} /></Field>
      <Field label="落脚点"><Select ariaLabel="落脚点" disabled={!room} value={slot.anchorId ?? ''}
        onChange={id => { if (room && id !== (slot.anchorId ?? '')) pick({ roomId: room, anchorId: id || null }) }}
        options={[{ value: '', label: floorLabel }, ...anchorIds.map(id => {
          const warn = locationBlocked(baked, { roomId: room, anchorId: id })
          return { value: id, label: baked.anchorNames[id], warn, hint: warn ? BLOCKED_HINT : undefined }
        })]} /></Field>
      {locationBlocked(baked, { roomId: room, anchorId: slot.anchorId }) && <span><Badge tone="warn">{BLOCKED_HINT}</Badge></span>}
      <Button size="sm" onClick={() => setPicker(true)}>从平面图点选位置</Button>
      {slot.needsReview && <div style={{ ...paper, background: 'var(--status-warn-bg)', padding: 10, ...colCss }}>
        <span>{slot.reviewReason || '请核对当前目标位置'}</span><Button size="sm" onClick={() => onPatch(clearReview)}>✓ 确认当前位置无误</Button>
      </div>}
      <div style={{ ...row, flexWrap: 'wrap' }}>
        <Switch label="免打扰" checked={slot.isSleep || slot.dnd} disabled={slot.isSleep || !slot.deletable}
          lockedHint="睡眠时段强制开启免打扰" onChange={dnd => onPatch({ dnd })} />
        <Switch label="属于睡眠" checked={slot.isSleep} disabled={!slot.deletable}
          onChange={isSleep => onPatch(isSleep ? { isSleep, dnd: true } : { isSleep })} />
        {!slot.deletable && <Badge tone="sleep">主睡觉锁定</Badge>}
      </div>
      <details open={advanced} onToggle={e => setAdvanced(e.currentTarget.open)} style={{ paddingTop: 12, borderTop: '1px solid var(--hairline)' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>高级设置</summary>
        <div style={{ ...colCss, gap: 12, marginTop: 12 }}>
          <div style={duo}>{([['idleEnterMinutes', '无人打扰进入'], ['forceEnterMinutes', '强制进入']] as const).map(([key, label]) =>
            <Field key={key} label={label} hint="分钟"><input type="number" aria-label={label} min="0" step="1" className="hw-input"
              value={Number.isFinite(slot[key]) ? slot[key] : ''} onChange={e => onPatch({ [key]: e.target.valueAsNumber })} /></Field>)}
          </div>
          <Field label="自定义 /状态" hint={`${houseTextLength(template)}/${limits.statusText}`}>
            <textarea ref={textRef} aria-label="自定义 /状态" value={template} className="hw-textarea"
              onChange={e => onPatch({ statusText: e.target.value || null })} />
          </Field>
          <div style={{ display: 'flex', gap: 6 }}>{['活动', '房间', '落脚点'].map(v => <Chip key={v} onClick={() => insert(v)}>{`{{${v}}}`}</Chip>)}</div>
          <div style={{ ...paper, background: 'var(--paper-sunken)', padding: 10, ...colCss }}>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{preview}</div>
          </div>
          <Field label="备注" hint={`${houseTextLength(note)}/${limits.slotNote}`}>
            <textarea aria-label="备注" aria-invalid={invalidNote} value={note} className="hw-textarea"
              placeholder="可选，该活动开始时会以“注：……”附在事件信息末尾"
              onChange={e => onPatch({ note: e.target.value || null })} />
          </Field>
        </div>
      </details>
      {slot.deletable && <Button variant="danger" size="sm" onClick={onDelete}>删除此时段</Button>}
    </div>
    {picker && <MiniFloorplanPicker blueprint={blueprint} baked={baked} selected={slot} onPick={pick} onClose={() => setPicker(false)} />}
  </aside>
}
