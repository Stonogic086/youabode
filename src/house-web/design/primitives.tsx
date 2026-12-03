import { useEffect } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

/** Locked UI primitives. Pure presentation, zero business state; styles live in shell.css. */

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export type Tone = 'ok' | 'warn' | 'danger' | 'dnd' | 'sleep' | 'neutral'

// ── SegmentedTabs ──────────────────────────────────────────
export interface SegmentedTab<K extends string> { key: K; label: ReactNode; badgeCount?: number }
export interface SegmentedTabsProps<K extends string> {
  tabs: ReadonlyArray<SegmentedTab<K>>
  value: K
  onChange: (key: K) => void
  ariaLabel?: string
  className?: string
}

export function SegmentedTabs<K extends string>({ tabs, value, onChange, ariaLabel, className }: SegmentedTabsProps<K>) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cx('hw-tabs hw-glass', className)}>
      {tabs.map(tab => (
        <button key={tab.key} type="button" role="tab" className="hw-tab" aria-selected={tab.key === value}
          onClick={() => onChange(tab.key)}>
          {tab.label}
          {tab.badgeCount ? <span className="hw-tab__badge">{tab.badgeCount > 99 ? '99+' : tab.badgeCount}</span> : null}
        </button>
      ))}
    </div>
  )
}

// ── FloatingBar ────────────────────────────────────────────
export function FloatingBar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('hw-floating-bar hw-glass', className)}>{children}</div>
}

// ── ToolIsland (with sub-bar slot) ─────────────────────────
export interface ToolIslandItem<K extends string> { key: K; label: string; glyph: ReactNode; separatorBefore?: boolean }
export interface ToolIslandProps<K extends string> {
  items: ReadonlyArray<ToolIslandItem<K>>
  active: K | null
  onSelect: (key: K) => void
  subbar?: ReactNode
  className?: string
}

export function ToolIsland<K extends string>({ items, active, onSelect, subbar, className }: ToolIslandProps<K>) {
  return (
    <div className={cx('hw-tool-dock hw-desktop-only', className)}>
      {subbar ? <div className="hw-subbar hw-glass">{subbar}</div> : null}
      <div className="hw-tool-island hw-glass" role="toolbar">
        {items.map(item => [
          item.separatorBefore ? <span key={`${item.key}-sep`} className="hw-tool-island__sep" aria-hidden /> : null,
          <button key={item.key} type="button" className="hw-tool" aria-pressed={item.key === active}
            title={item.label} onClick={() => onSelect(item.key)}>
            <span className="hw-tool__glyph" aria-hidden>{item.glyph}</span>
            <span>{item.label}</span>
          </button>,
        ])}
      </div>
    </div>
  )
}

export interface ChipProps { pressed?: boolean; swatch?: string; children: ReactNode; onClick?: () => void }
/** Sub-bar option chip. `swatch` must be a token value (CSS var or theme token), never a literal. */
export function Chip({ pressed, swatch, children, onClick }: ChipProps) {
  return (
    <button type="button" className="hw-chip" aria-pressed={pressed} onClick={onClick}>
      {swatch ? <span className="hw-swatch" style={{ background: swatch }} aria-hidden /> : null}
      {children}
    </button>
  )
}

// ── SideDrawer ─────────────────────────────────────────────
export interface SideDrawerProps { title: ReactNode; open: boolean; onClose?: () => void; children: ReactNode; className?: string }

export function SideDrawer({ title, open, onClose, children, className }: SideDrawerProps) {
  return (
    <aside className={cx('hw-drawer-left hw-glass', className)} data-open={open} aria-hidden={!open}>
      <div className="hw-drawer__head">
        <span>{title}</span>
        {onClose ? <CloseButton onClick={onClose} label="收起" /> : null}
      </div>
      <div className="hw-drawer__body">{children}</div>
    </aside>
  )
}

// ── InspectorCard ──────────────────────────────────────────
export interface InspectorCardProps { title: ReactNode; subtitle?: ReactNode; onClose?: () => void; children: ReactNode; inline?: boolean }

export function InspectorCard({ title, subtitle, onClose, children, inline }: InspectorCardProps) {
  return (
    <section className={cx('hw-inspector hw-glass', inline && 'hw-inspector--inline')}>
      <header className="hw-inspector__head">
        <div>
          <div className="hw-inspector__title">{title}</div>
          {subtitle ? <div className="hw-kv">{subtitle}</div> : null}
        </div>
        {onClose ? <CloseButton onClick={onClose} /> : null}
      </header>
      <div className="hw-inspector__body">{children}</div>
    </section>
  )
}

export function CloseButton({ onClick, label = '关闭' }: { onClick: () => void; label?: string }) {
  return <button type="button" className="hw-close" aria-label={label} onClick={onClick}>×</button>
}

// ── EdgeBadgeButton (blocking / reminder / clear) ──────────
export type EdgeBadgeState = 'blocking' | 'reminder' | 'clear'
export interface EdgeBadgeButtonProps { state: EdgeBadgeState; count?: number; label?: string; onClick?: () => void; inline?: boolean }

const EDGE_BADGE: Record<EdgeBadgeState, { tone: string; glyph: string; text: string }> = {
  blocking: { tone: 'hw-edge-pill--danger', glyph: '!', text: '阻断问题' },
  reminder: { tone: 'hw-edge-pill--warn', glyph: '!', text: '提醒' },
  clear: { tone: 'hw-edge-pill--ok', glyph: '✓', text: '无问题' },
}

export function EdgeBadgeButton({ state, count, label, onClick, inline }: EdgeBadgeButtonProps) {
  const spec = EDGE_BADGE[state]
  return (
    <button type="button" className={cx('hw-edge-pill', spec.tone, inline && 'hw-edge-pill--inline')} onClick={onClick}>
      <span aria-hidden>{spec.glyph}</span>
      <span>{label ?? spec.text}{state !== 'clear' && count ? ` · ${count}` : ''}</span>
    </button>
  )
}

// ── Badge ──────────────────────────────────────────────────
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('hw-badge', `hw-badge--${tone}`)}>{children}</span>
}

// ── Button ─────────────────────────────────────────────────
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: ButtonVariant; size?: 'md' | 'sm' }

export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cx('hw-btn', `hw-btn--${variant}`, size === 'sm' && 'hw-btn--sm', className)} {...rest} />
}

// ── Modal ──────────────────────────────────────────────────
export interface ModalProps {
  open: boolean
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /** When false, backdrop click and Escape do nothing (for blocking confirmations). */
  dismissible?: boolean
  onClose?: () => void
  /** Render inside the nearest positioned ancestor instead of the viewport (gallery previews). */
  contained?: boolean
}

export function Modal({ open, title, children, footer, wide, dismissible = true, onClose, contained }: ModalProps) {
  useEffect(() => {
    if (!open || !dismissible || !onClose) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, dismissible, onClose])
  if (!open) return null
  return (
    <div className={cx('hw-modal-backdrop', contained && 'hw-modal-backdrop--contained')}
      onClick={event => { if (dismissible && event.target === event.currentTarget) onClose?.() }}>
      <div role="dialog" aria-modal="true" className={cx('hw-modal', wide && 'hw-modal--wide')}>
        <header className="hw-modal__head">
          <h2 className="hw-modal__title">{title}</h2>
          {dismissible && onClose ? <CloseButton onClick={onClose} /> : null}
        </header>
        <div className="hw-modal__body">{children}</div>
        {footer ? <footer className="hw-modal__foot">{footer}</footer> : null}
      </div>
    </div>
  )
}

// ── ToastBanner ────────────────────────────────────────────
export interface ToastItem { id: string; tone?: 'ok' | 'warn' | 'danger' | 'neutral'; text: ReactNode; action?: ReactNode }

export function ToastBanner({ toasts, onDismiss, contained }: { toasts: readonly ToastItem[]; onDismiss?: (id: string) => void; contained?: boolean }) {
  return (
    <div className={cx('hw-toast-stack', contained && 'hw-toast-stack--contained')} role="status" aria-live="polite">
      {toasts.map(toast => (
        <div key={toast.id} className={cx('hw-toast hw-glass', toast.tone && `hw-toast--${toast.tone}`)}>
          <span className="hw-toast__text">{toast.text}</span>
          {toast.action}
          {onDismiss ? <CloseButton onClick={() => onDismiss(toast.id)} /> : null}
        </div>
      ))}
    </div>
  )
}

// ── EmptyStateCard ─────────────────────────────────────────
export interface EmptyStateCardProps { glyph?: ReactNode; title: ReactNode; hint?: ReactNode; action?: ReactNode }

export function EmptyStateCard({ glyph = '◇', title, hint, action }: EmptyStateCardProps) {
  return (
    <div className="hw-empty">
      <span className="hw-empty__glyph" aria-hidden>{glyph}</span>
      <p className="hw-empty__title">{title}</p>
      {hint ? <p className="hw-empty__hint">{hint}</p> : null}
      {action}
    </div>
  )
}
