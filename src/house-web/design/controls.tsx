import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, InputHTMLAttributes, TextareaHTMLAttributes, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'

// ── Shared popover layer (single authority for Select / TimePicker) ─────────
export interface PopoverAnchor { open: boolean; setOpen: (v: boolean) => void; triggerRef: RefObject<HTMLElement>; popRef: RefObject<HTMLDivElement> }

/** Open state + outside click / Esc / resize close for a trigger-anchored popover. */
export function usePopover<T extends HTMLElement>(): PopoverAnchor & { triggerRef: RefObject<T> } {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<T>(null)
  const popRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!triggerRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Dismiss the topmost control without also dismissing its inspector or modal.
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    const onResize = () => setOpen(false)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize) }
  }, [open])
  return { open, setOpen, triggerRef, popRef }
}

/** Portal into document.body wrapped in .hw-root (theme synced), flipping upward when the viewport bottom is too close. */
export function PopoverPortal({ anchor, children, maxHeight = 260, minWidth, role, id }: { anchor: PopoverAnchor; children: ReactNode; maxHeight?: number; minWidth?: number; role?: string; id?: string }) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })
  const theme = anchor.triggerRef.current?.closest('[data-theme]')?.getAttribute('data-theme') ?? undefined
  useLayoutEffect(() => {
    const el = anchor.triggerRef.current
    if (!anchor.open || !el) return
    const place = () => {
      const r = el.getBoundingClientRect()
      const below = window.innerHeight - r.bottom - 8
      const up = below < Math.min(maxHeight, 160) && r.top > below
      const h = Math.min(maxHeight, up ? r.top - 8 : below)
      setStyle({ left: Math.max(4, Math.min(r.left, window.innerWidth - Math.max(r.width, minWidth ?? 0) - 4)), width: Math.max(r.width, minWidth ?? 0), maxHeight: h, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    }
    place()
    window.addEventListener('scroll', place, true)
    return () => window.removeEventListener('scroll', place, true)
  }, [anchor.open, anchor.triggerRef, maxHeight, minWidth])
  if (!anchor.open) return null
  return createPortal(
    <div className="hw-root hw-popover-layer" data-theme={theme} style={{ background: 'transparent' }}>
      <div ref={anchor.popRef} className="hw-popover" role={role} id={id} style={style}>{children}</div>
    </div>,
    document.body,
  )
}

// ── Select ──────────────────────────────────────────────────────────────────
export interface SelectOption<T extends string> { value: T; label: ReactNode; hint?: string; warn?: boolean; disabled?: boolean }
export interface SelectProps<T extends string> {
  value: T | null; options: ReadonlyArray<SelectOption<T>>; onChange: (next: T) => void
  disabled?: boolean; ariaLabel?: string; placeholder?: string; size?: 'md' | 'sm'
}

export function Select<T extends string>({ value, options, onChange, disabled, ariaLabel, placeholder = '请选择', size = 'md' }: SelectProps<T>) {
  const anchor = usePopover<HTMLButtonElement>()
  const listId = useId()
  const [active, setActive] = useState(-1)
  const current = options.find(o => o.value === value)
  useEffect(() => { if (anchor.open) setActive(Math.max(0, options.findIndex(o => o.value === value))) }, [anchor.open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { anchor.popRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' }) }, [active, anchor.popRef])
  const pick = (o: SelectOption<T> | undefined) => {
    if (!o || o.disabled) return
    onChange(o.value); anchor.setOpen(false); anchor.triggerRef.current?.focus()
  }
  const step = (dir: 1 | -1) => {
    for (let i = 1; i <= options.length; i++) {
      const n = (active + dir * i + options.length) % options.length
      if (!options[n]?.disabled) { setActive(n); return }
    }
  }
  const onKey = (e: ReactKeyboardEvent) => {
    if (disabled) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!anchor.open) anchor.setOpen(true); else step(e.key === 'ArrowDown' ? 1 : -1) }
    else if ((e.key === 'Enter' || e.key === ' ') && anchor.open) { e.preventDefault(); pick(options[active]) }
  }
  return (
    <>
      <button
        ref={anchor.triggerRef} type="button" className={`hw-select-trigger${size === 'sm' ? ' hw-select-trigger--sm' : ''}`}
        aria-haspopup="listbox" aria-expanded={anchor.open} aria-controls={listId} aria-label={ariaLabel} disabled={disabled}
        onClick={() => anchor.setOpen(!anchor.open)} onKeyDown={onKey}
      >
        <span className={`hw-select-trigger__value${current ? '' : ' hw-select-trigger__value--placeholder'}`}>{current?.label ?? placeholder}</span>
        <span className="hw-select-trigger__caret" aria-hidden>▾</span>
      </button>
      <PopoverPortal anchor={anchor} role="listbox" id={listId}>
        {options.map((o, i) => (
          <button
            key={o.value} type="button" role="option" className="hw-option" data-idx={i} aria-selected={o.value === value}
            data-active={i === active} data-warn={o.warn || undefined} disabled={o.disabled}
            onMouseEnter={() => setActive(i)} onClick={() => pick(o)}
          >
            <span>{o.label}</span>{o.hint && <span className="hw-option__hint">{o.hint}</span>}
          </button>
        ))}
      </PopoverPortal>
    </>
  )
}

// ── Switch ──────────────────────────────────────────────────────────────────
export interface SwitchProps { checked: boolean; onChange: (next: boolean) => void; label: ReactNode; disabled?: boolean; lockedHint?: ReactNode }

export function Switch({ checked, onChange, label, disabled, lockedHint }: SwitchProps) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="hw-switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="hw-switch__track" aria-hidden><span className="hw-switch__thumb" /></span>
      <span>{label}</span>
      {disabled && lockedHint && <span className="hw-switch__hint">{lockedHint}</span>}
    </button>
  )
}

// ── Text fields ─────────────────────────────────────────────────────────────
interface FieldChrome { label?: ReactNode; hint?: ReactNode; error?: ReactNode; counter?: { value: number; max: number } }

function FieldShell({ label, hint, error, counter, children }: FieldChrome & { children: ReactNode }) {
  return (
    <label className="hw-field">
      {(label || counter) && (
        <span className="hw-field__label"><span>{label}</span>{counter && <span className="hw-field__counter">{counter.value}/{counter.max}</span>}</span>
      )}
      {children}
      {error ? <span className="hw-field__error">{error}</span> : hint && <span className="hw-field__hint">{hint}</span>}
    </label>
  )
}

type Base<E> = Omit<E, 'onChange' | 'value'> & FieldChrome
export interface TextFieldProps extends Base<InputHTMLAttributes<HTMLInputElement>> { value: string; onChange: (next: string) => void }
export function TextField({ label, hint, error, counter, value, onChange, className, ...rest }: TextFieldProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} counter={counter}>
      <input {...rest} type={rest.type ?? 'text'} className={`hw-input${className ? ` ${className}` : ''}`} aria-invalid={!!error} value={value} onChange={e => onChange(e.target.value)} />
    </FieldShell>
  )
}

export interface TextAreaProps extends Base<TextareaHTMLAttributes<HTMLTextAreaElement>> { value: string; onChange: (next: string) => void }
export function TextArea({ label, hint, error, counter, value, onChange, className, ...rest }: TextAreaProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} counter={counter}>
      <textarea {...rest} className={`hw-textarea${className ? ` ${className}` : ''}`} aria-invalid={!!error} value={value} onChange={e => onChange(e.target.value)} />
    </FieldShell>
  )
}

export interface NumberFieldProps extends Base<InputHTMLAttributes<HTMLInputElement>> { value: number; onChange: (next: number) => void }
export function NumberField({ label, hint, error, counter, value, onChange, className, ...rest }: NumberFieldProps) {
  return (
    <FieldShell label={label} hint={hint} error={error} counter={counter}>
      <input
        {...rest} type="number" inputMode="decimal" className={`hw-input hw-input--num${className ? ` ${className}` : ''}`} aria-invalid={!!error}
        value={Number.isFinite(value) ? value : ''} onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) onChange(n) }}
      />
    </FieldShell>
  )
}

export function FieldRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="hw-field-row"><span className="hw-field-row__label">{label}</span><div className="hw-field-row__control">{children}</div></div>
}

// ── InlineEditableTitle ─────────────────────────────────────────────────────
export interface InlineEditableTitleProps { value: string; onCommit: (next: string) => string | null | void; maxLength?: number; validate?: (v: string) => string | null; ariaLabel?: string }

export function InlineEditableTitle({ value, onCommit, maxLength, validate, ariaLabel }: InlineEditableTitleProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])
  const begin = () => { setDraft(value); setError(null); setEditing(true) }
  const cancel = () => { setEditing(false); setError(null) }
  const commit = useCallback(() => {
    const next = draft.trim()
    const msg = validate?.(next) ?? null
    if (msg) { setError(msg); return }
    const issue = next === value ? null : onCommit(next)
    if (issue) { setError(issue); return }
    setEditing(false)
  }, [draft, validate, value, onCommit])
  if (!editing) {
    return <span className="hw-inline-title"><span className="hw-inline-title__text" title="双击重命名" aria-label={ariaLabel} onDoubleClick={begin}>{value}</span></span>
  }
  return (
    <span className="hw-inline-title">
      <input
        ref={inputRef} className="hw-input" value={draft} maxLength={maxLength} aria-label={ariaLabel} aria-invalid={!!error}
        onChange={e => { setDraft(e.target.value); setError(null) }} onBlur={() => (error ? cancel() : commit())}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') { e.preventDefault(); cancel() }
        }}
      />
      {error && <span className="hw-inline-title__error">{error}</span>}
    </span>
  )
}
