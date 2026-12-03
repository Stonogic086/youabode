import { useEffect, useState, type CSSProperties } from 'react'
import { getBrowserTimeZone, resolveHouseTimeZone, zonedMinutesOfDay } from '../../house/house-time.ts'
import type { ScheduleSlot } from '../../house/types.ts'
import { minutesFromStartTime } from '../core/schedule-validator.ts'

export const DAY_MINUTES = 24 * 60
export const clockLabel = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
export const paper: CSSProperties = {
  background: 'var(--paper-surface)', border: '1px solid var(--glass-border)', borderRadius: 'var(--radius-lg)',
}
export const muted: CSSProperties = { color: 'var(--ink-muted)', fontSize: 'var(--text-sm)' }
const clock: CSSProperties = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }

/** The last displayed interval continues into the next day. Input is sorted by the validator's clock order. */
export function scheduleIntervals(slots: readonly ScheduleSlot[]) {
  const timed = slots.filter(slot => Number.isFinite(minutesFromStartTime(slot.startTime)))
  return timed.map((slot, index) => {
    const next = timed[(index + 1) % timed.length]!
    const start = minutesFromStartTime(slot.startTime), overnight = index === timed.length - 1
    const end = minutesFromStartTime(next.startTime) + (overnight ? DAY_MINUTES : 0)
    return { slot, start, end, duration: end - start, endLabel: `${overnight ? '次日 ' : ''}${next.startTime}` }
  })
}
export type ScheduleIntervals = ReturnType<typeof scheduleIntervals>

export function slotColor(slot: ScheduleSlot) {
  return slot.isSleep ? 'sleep' : slot.dnd ? 'dnd' : 'ok'
}

export function ScheduleRibbon({ intervals, selected, onSelect, timeZone }: {
  intervals: ScheduleIntervals; selected: string | undefined; onSelect: (id: string) => void; timeZone?: string
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 5000)
    return () => window.clearInterval(id)
  }, [])
  const effectiveTz = resolveHouseTimeZone(timeZone ?? getBrowserTimeZone())
  const minute = zonedMinutesOfDay(now, effectiveTz), percent = minute / DAY_MINUTES * 100
  const segments = intervals.flatMap(({ slot, start, end }) => [
    { slot, from: start, to: Math.min(end, DAY_MINUTES) }, { slot, from: 0, to: end - DAY_MINUTES },
  ]).filter(p => p.to > p.from).sort((a, b) => a.from - b.from)

  return <section aria-label="24 小时作息色带" style={{ ...paper, padding: 'var(--space-4) var(--space-5)' }}>
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
      <strong style={{ fontSize: 'var(--text-lg)' }}>全天作息</strong>
      <span style={muted}>本地时间 <b style={{ ...clock, color: 'var(--ink-primary)' }}>{clockLabel(minute)}</b> <span title="当前作息生效时区" style={{ fontSize: 'var(--text-xs)' }}>({effectiveTz})</span></span>
    </div>
    <div style={{ position: 'relative', marginTop: 18 }}>
      <div className="hw-schedule-band" style={{ height: 34, borderRadius: 'var(--radius-sm)', background: 'var(--paper-sunken)' }}>
        {segments.map(({ slot, from, to }) => {
          const tone = slotColor(slot), active = slot.slotId === selected
          const stripes = slot.needsReview ? 'var(--status-warn)' : `var(--status-${tone})`
          return <button key={`${slot.slotId}-${from}`} type="button" aria-pressed={active}
            aria-label={`${clockLabel(from)} 至 ${clockLabel(to)} ${slot.activity}`} title={`${slot.startTime} · ${slot.activity}`}
            onClick={() => onSelect(slot.slotId)} style={{
              width: `${(to - from) / DAY_MINUTES * 100}%`, minWidth: 0, padding: 0, cursor: 'pointer',
              overflow: 'hidden', whiteSpace: 'nowrap', border: 0, borderInlineEnd: '1px solid var(--paper-surface)',
              backgroundColor: `var(--status-${slot.needsReview ? 'warn' : tone}-bg)`,
              backgroundImage: slot.dnd || slot.needsReview ? `repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in srgb, ${stripes} 22%, transparent) 5px 7px)` : undefined,
              boxShadow: active ? 'inset 0 -3px var(--accent-strong)' : undefined,
              color: 'var(--ink-primary)', fontSize: 'var(--text-sm)', fontWeight: 600,
            }}>{slot.isSleep ? '☾ ' : ''}{(to - from) > 75 ? slot.activity : ''}</button>
        })}
      </div>
      <div aria-label={`当前时间 ${clockLabel(minute)}`} style={{ position: 'absolute', pointerEvents: 'none',
        left: `${percent}%`, top: -6, bottom: -3, width: 2, background: 'var(--ink-primary)', boxShadow: '0 0 0 1px var(--paper-surface)' }}>
        <span style={{ position: 'absolute', top: -2, left: -3, width: 8, height: 8, borderRadius: '50%', background: 'var(--ink-primary)' }} />
      </div>
    </div>
    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, ...clock, ...muted, fontSize: 'var(--text-xs)' }}>
      {['00:00', '06:00', '12:00', '18:00', '24:00'].map(time => <span key={time}>{time}</span>)}
    </div>
  </section>
}
