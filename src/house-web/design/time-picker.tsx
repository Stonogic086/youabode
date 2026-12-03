import { useEffect, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import { PopoverPortal, usePopover } from './controls.tsx'

export interface TimePickerProps { value: string; onChange: (next: string) => void; disabled?: boolean; ariaLabel?: string }

const pad = (n: number) => String(n).padStart(2, '0')
const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 60 }, (_, i) => i)

function parse(value: string): { h: number; m: number } {
  const [h, m] = value.split(':').map(Number)
  return { h: Number.isFinite(h) ? Math.min(23, Math.max(0, h!)) : 0, m: Number.isFinite(m) ? Math.min(59, Math.max(0, m!)) : 0 }
}
const wrap = (n: number, mod: number) => ((n % mod) + mod) % mod

/** Non-passive wheel listener so preventDefault() keeps outer drawers from scrolling. */
function useWheel(ref: RefObject<HTMLElement>, handler: (e: WheelEvent) => void, active = true) {
  const cb = useRef(handler)
  cb.current = handler
  useEffect(() => {
    const el = ref.current
    if (!el || !active) return
    const fn = (e: WheelEvent) => { e.preventDefault(); cb.current(e) }
    el.addEventListener('wheel', fn, { passive: false })
    return () => el.removeEventListener('wheel', fn)
  }, [ref, active])
}

function WheelColumn({ title, items, current, onPick }: { title: string; items: number[]; current: number; onPick: (n: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'center' }) }, [current])
  useWheel(ref, e => { if (e.deltaY !== 0) onPick(wrap(current + Math.sign(e.deltaY), items.length)) })
  return (
    <div>
      <div className="hw-time-col__title">{title}</div>
      <div ref={ref} className="hw-time-col" role="listbox" aria-label={title}>
        {items.map(n => (
          <button key={n} type="button" role="option" className="hw-option" aria-selected={n === current} onClick={() => onPick(n)}>{pad(n)}</button>
        ))}
      </div>
    </div>
  )
}

export function TimePicker({ value, onChange, disabled, ariaLabel }: TimePickerProps) {
  const anchor = usePopover<HTMLDivElement>()
  const { h, m } = parse(value)
  const emit = (nh: number, nm: number) => onChange(`${pad(wrap(nh, 24))}:${pad(wrap(nm, 60))}`)
  // Collapsed: wheel over the left half nudges hours, right half nudges minutes.
  useWheel(anchor.triggerRef, e => {
    if (e.deltaY === 0) return
    const r = anchor.triggerRef.current!.getBoundingClientRect()
    const d = -Math.sign(e.deltaY)
    if (e.clientX < r.left + r.width / 2) emit(h + d, m)
    else emit(h, m + d)
  }, !disabled && !anchor.open)
  const onKey = (e: ReactKeyboardEvent) => {
    if (disabled) return
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); anchor.setOpen(!anchor.open) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); emit(h, m + 1) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); emit(h, m - 1) }
    else if (e.key === 'PageUp') { e.preventDefault(); emit(h + 1, m) }
    else if (e.key === 'PageDown') { e.preventDefault(); emit(h - 1, m) }
  }
  return (
    <>
      <div
        ref={anchor.triggerRef} className="hw-time-trigger" role="button" tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={anchor.open} aria-disabled={disabled || undefined}
        onClick={() => !disabled && anchor.setOpen(!anchor.open)} onKeyDown={onKey}
      >
        <span className="hw-time-trigger__part">{pad(h)}</span>
        <span className="hw-time-trigger__sep">:</span>
        <span className="hw-time-trigger__part">{pad(m)}</span>
      </div>
      <PopoverPortal anchor={anchor} role="dialog" maxHeight={260} minWidth={148}>
        <div className="hw-time-grid">
          <WheelColumn title="时" items={HOURS} current={h} onPick={n => emit(n, m)} />
          <WheelColumn title="分" items={MINUTES} current={m} onPick={n => emit(h, n)} />
        </div>
      </PopoverPortal>
    </>
  )
}
