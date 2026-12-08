import {
  DEFAULT_COMMAND_ALIASES, INVALID_COMMAND_ALIAS, distinctCommandAliases, effectiveCommandAliases,
  validCommandAlias, type CommandAliases,
} from '../../house/command-aliases.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Switch, TextField } from '../design/controls.tsx'
import { Button, Chip, EmptyStateCard, SegmentedTabs } from '../design/primitives.tsx'
import type { ToastItem } from '../design/primitives.tsx'
import type { HouseLogEntry } from '../core/log-protocol.ts'
import { SidecarUpdateRow, type SidecarUpdateRowProps } from './SidecarUpdateSection.tsx'
export type { HouseLogEntry } from '../core/log-protocol.ts'
export { DEFAULT_COMMAND_ALIASES, type CommandAliases } from '../../house/command-aliases.ts'

// ── Props contract (Phase 1 logs / Phase 2 command aliases) ────────────────
export type LogStreamState = 'live' | 'reconnecting' | 'core_offline'
export type SettingsTab = 'general' | 'logs'

export interface SettingsViewProps {
  isMobile: boolean
  onNotify: (tone: ToastItem['tone'], text: string) => void
  /** Push content below the "module disabled" banner. */
  hasTopBanner?: boolean
  initialTab?: SettingsTab
  // 日志
  logs: readonly HouseLogEntry[]
  streamState: LogStreamState
  /** False in standalone console mode: hides the 适配层 filter and shows the standalone hint. */
  hasAdapterLogs: boolean
  debugEnabled: boolean
  /** Epoch ms at which debug tracing auto-disables; drives the {mm} countdown. */
  debugExpiresAt?: number | null
  /** Resolve once the download is triggered; reject to show the failure toast. */
  onDownloadDiagnostics: () => Promise<void>
  /** Resolve after the server accepted the switch (parent then updates debugEnabled); reject to show the failure toast. */
  onToggleDebug: (next: boolean) => Promise<void>
  // 更新（Managed 宿主可选注入；独立与 external 模式不传）
  update?: SidecarUpdateRowProps | null
  // 通用
  /** Phase 1 passes false (form preview + notice); Phase 2 flips to true with zero layout change. */
  commandsEditable?: boolean
  commands?: CommandAliases
  onSaveCommands?: (next: CommandAliases) => Promise<void>
}

// ── Authoritative copy (verbatim from the Step 0 brief) ────────────────────
const T = {
  subtitle: '用于排查插件与宿主连接异常。日志已自动脱敏，不含聊天内容与密钥。',
  download: '下载诊断日志', downloading: '正在打包…', downloadOk: '诊断日志已下载', downloadFail: '诊断日志导出失败，请稍后重试',
  copy: '复制当前视图', copied: '已复制当前筛选日志', clear: '清屏',
  debugTitle: '详细追踪（Debug）',
  debugOff: '默认仅记录关键状态与异常；排查偶发问题时可临时开启（30 分钟后自动关闭）。',
  debugOn: (mm: number) => `已开启详细追踪，将在 ${mm} 分钟后自动关闭`,
  debugFail: '切换详细追踪失败，请检查服务连接',
  standalone: '当前为独立控制台模式，仅显示主仓日志',
  follow: '跟随最新',
  emptyAll: '暂无符合条件的日志记录', emptyWarn: '当前无警告或错误，运行状态正常',
  noticeTitle: '命令与通用设置', noticeBody: '聊天命令自定义（如修改 /状态、/强制唤醒 名称）将在下一阶段接入。',
  cmdTitle: '聊天命令别名', cmdBody: '可为常用指令设置更顺手的触发词，须以 / 开头且不含空格；留空或重置将恢复默认命令。',
  statusLabel: '查看状态', wakeLabel: '强制唤醒', wakeHint: '免打扰作息生效时，使用该命令可强制让 Ta 回复',
  save: '保存设置', reset: '恢复默认',
  cmdInvalid: INVALID_COMMAND_ALIAS,
  cmdSaved: '命令设置已保存，新指令立即生效',
} as const

const STREAM_LABEL: Record<LogStreamState, string> = {
  live: '实时接收中', reconnecting: '日志流重连中', core_offline: '主仓离线 · 仅显示适配层日志',
}
type SourceFilter = 'all' | HouseLogEntry['source']
type LevelFilter = 'all' | 'warnError'
const SOURCE_OPTIONS: ReadonlyArray<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: '全部' }, { key: 'core', label: '主仓' }, { key: 'adapter', label: '适配层' },
]
const LEVEL_OPTIONS: ReadonlyArray<{ key: LevelFilter; label: string }> = [
  { key: 'all', label: '全部级别' }, { key: 'warnError', label: '仅警告与错误' },
]

// ── Formatting helpers (plain text only; never inject HTML) ────────────────
const pad = (n: number, w = 2) => String(n).padStart(w, '0')
function formatTs(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}
const formatMeta = (meta: HouseLogEntry['meta']) => Object.entries(meta ?? {}).map(([k, v]) => `${k}=${String(v)}`).join(' ')
function toPlainLine(e: HouseLogEntry): string {
  return [
    formatTs(e.ts), e.level.toUpperCase().padEnd(5), `[${e.source}/${e.module}]`,
    e.req && `req=${e.req.slice(0, 8)}`, e.scope && `scope=${e.scope.slice(0, 8)}`, e.msg, formatMeta(e.meta),
  ].filter(Boolean).join(' ')
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = Object.assign(document.createElement('textarea'), { value: text })
    Object.assign(area.style, { position: 'fixed', opacity: '0' })
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

function useMinutesLeft(expiresAt: number | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [expiresAt])
  return expiresAt ? Math.max(1, Math.ceil((expiresAt - now) / 60_000)) : null
}

function FilterGroup<K extends string>({ options, value, onChange, label }: {
  options: ReadonlyArray<{ key: K; label: string }>; value: K; onChange: (k: K) => void; label: string
}) {
  return (
    <div className="hw-filter-group" role="group" aria-label={label}>
      {options.map(o => <Chip key={o.key} pressed={o.key === value} onClick={() => onChange(o.key)}>{o.label}</Chip>)}
    </div>
  )
}

function LogLine({ entry }: { entry: HouseLogEntry }) {
  const meta = formatMeta(entry.meta)
  return (
    <div className="hw-logline" data-level={entry.level} role="listitem">
      <span className="hw-logline__ts">{formatTs(entry.ts)}</span>
      <span className="hw-logline__level" data-level={entry.level}>{entry.level.toUpperCase()}</span>
      <span className="hw-logline__module" data-source={entry.source}>[{entry.source}/{entry.module}]</span>
      <span className="hw-logline__body">
        {entry.req && <span className="hw-logline__tag">req={entry.req.slice(0, 8)}</span>}
        {entry.scope && <span className="hw-logline__tag">scope={entry.scope.slice(0, 8)}</span>}
        {entry.msg}
        {meta && <span className="hw-logline__meta">{meta}</span>}
      </span>
    </div>
  )
}

// ── 日志 ────────────────────────────────────────────────────────────────────
function LogsPanel(props: SettingsViewProps) {
  const { logs, streamState, hasAdapterLogs, debugEnabled, debugExpiresAt, onDownloadDiagnostics, onToggleDebug, onNotify } = props
  const [source, setSource] = useState<SourceFilter>('all')
  const [level, setLevel] = useState<LevelFilter>('all')
  const [follow, setFollow] = useState(true)
  const [clearedAt, setClearedAt] = useState<number | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [togglingDebug, setTogglingDebug] = useState(false)
  const viewRef = useRef<HTMLDivElement>(null)
  const minutesLeft = useMinutesLeft(debugEnabled ? debugExpiresAt : null)

  const sourceOptions = hasAdapterLogs ? SOURCE_OPTIONS : SOURCE_OPTIONS.filter(o => o.key !== 'adapter')
  const activeSource: SourceFilter = !hasAdapterLogs && source === 'adapter' ? 'all' : source
  const visible = useMemo(() => logs.filter(e =>
    (clearedAt === null || e.ts > clearedAt)
    && (activeSource === 'all' || e.source === activeSource)
    && (level === 'all' || e.level === 'warn' || e.level === 'error'),
  ), [logs, clearedAt, activeSource, level])

  useLayoutEffect(() => {
    const el = viewRef.current
    if (follow && el) el.scrollTop = el.scrollHeight
  }, [follow, visible])

  async function download() {
    if (downloading) return
    setDownloading(true)
    try {
      await onDownloadDiagnostics()
      onNotify('ok', T.downloadOk)
    } catch {
      onNotify('danger', T.downloadFail)
    } finally {
      setDownloading(false)
    }
  }

  async function toggleDebug(next: boolean) {
    if (togglingDebug) return
    setTogglingDebug(true)
    try {
      await onToggleDebug(next)
    } catch {
      onNotify('danger', T.debugFail)
    } finally {
      setTogglingDebug(false)
    }
  }

  async function copyView() {
    if (await copyText(visible.map(toPlainLine).join('\n'))) onNotify('ok', T.copied)
  }

  return (
    <section className="hw-card-paper hw-settings__panel" aria-label="日志与更新">
      {props.update && (
        <>
          <SidecarUpdateRow {...props.update} />
          <div className="hw-settings__divider" />
        </>
      )}
      <div className="hw-settings__row hw-settings__row--split">
        <p className="hw-settings__subtitle">{T.subtitle}</p>
        <span className={`hw-stream-pill hw-stream-pill--${streamState}`} role="status">
          <span className="hw-stream-pill__dot" aria-hidden />{STREAM_LABEL[streamState]}
        </span>
      </div>

      <div className="hw-settings__row hw-settings__row--split">
        <div className="hw-settings__row">
          <FilterGroup label="来源" options={sourceOptions} value={activeSource} onChange={setSource} />
          <FilterGroup label="级别" options={LEVEL_OPTIONS} value={level} onChange={setLevel} />
          {!hasAdapterLogs && <span className="hw-settings__hint">{T.standalone}</span>}
        </div>
        <div className="hw-settings__row">
          <Button variant="ghost" disabled={!visible.length} onClick={() => setClearedAt(logs.reduce((max, e) => Math.max(max, e.ts), clearedAt ?? 0))}>{T.clear}</Button>
          <Button disabled={!visible.length} onClick={() => void copyView()}>{T.copy}</Button>
          <Button variant="primary" disabled={downloading} onClick={() => void download()}>{downloading ? T.downloading : T.download}</Button>
        </div>
      </div>

      <div className="hw-settings__divider" />

      <div className="hw-settings__row hw-settings__row--split" style={{ alignItems: 'flex-start' }}>
        <div className="hw-settings__debug">
          <Switch checked={debugEnabled} disabled={togglingDebug} onChange={next => void toggleDebug(next)} label={T.debugTitle} />
          <span className={`hw-settings__hint${debugEnabled ? ' hw-settings__hint--active' : ''}`} style={{ paddingInlineStart: 42 }}>
            {debugEnabled ? T.debugOn(minutesLeft ?? 30) : T.debugOff}
          </span>
        </div>
        <Switch checked={follow} onChange={setFollow} label={T.follow} />
      </div>

      <div ref={viewRef} className="hw-logview" role="list" aria-live="off"
        onScroll={event => {
          const el = event.currentTarget
          if (follow && el.scrollHeight - el.scrollTop - el.clientHeight > 24) setFollow(false)
        }}>
        {visible.length ? visible.map((entry, i) => <LogLine key={`${entry.ts}-${i}`} entry={entry} />) : (
          <div className="hw-logview__empty">
            <EmptyStateCard glyph={level === 'warnError' ? '✓' : '◇'} title={level === 'warnError' ? T.emptyWarn : T.emptyAll} />
          </div>
        )}
      </div>
    </section>
  )
}

// ── 通用 ────────────────────────────────────────────────────────────────────
function GeneralPanel({ commandsEditable = false, commands, onSaveCommands, onNotify }: SettingsViewProps) {
  const [draft, setDraft] = useState<CommandAliases>(commands ?? DEFAULT_COMMAND_ALIASES)
  const saved = useRef(commands ?? DEFAULT_COMMAND_ALIASES)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const prior = saved.current
    const next = commands ?? DEFAULT_COMMAND_ALIASES
    saved.current = next
    setDraft(current => current.status === prior.status && current.wake === prior.wake ? next : current)
  }, [commands])

  const statusBad = !validCommandAlias(draft.status)
  const wakeBad = !validCommandAlias(draft.wake) || !distinctCommandAliases(draft)
  const locked = !commandsEditable || saving

  async function save() {
    if (locked || statusBad || wakeBad || !onSaveCommands) return
    setSaving(true)
    try {
      await onSaveCommands(draft)
      setDraft(effectiveCommandAliases(draft))
      onNotify('ok', T.cmdSaved)
    } catch {
      // Failure copy is owned by the Phase 2 caller; keep the draft for retry.
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', flex: 1, minHeight: 0, overflowY: 'auto' }}>
      {!commandsEditable && (
        <div className="hw-settings__notice hw-settings__card" role="status">
          <b>{T.noticeTitle}</b><span>{T.noticeBody}</span>
        </div>
      )}
      <section className="hw-card-paper hw-settings__card" aria-label={T.cmdTitle}>
        <div>
          <h2 className="hw-settings__card-title">{T.cmdTitle}</h2>
          <p className="hw-settings__subtitle">{T.cmdBody}</p>
        </div>
        <fieldset className="hw-settings__fields" disabled={locked}>
          <TextField label={T.statusLabel} value={draft.status} placeholder={DEFAULT_COMMAND_ALIASES.status} maxLength={16}
            error={statusBad ? T.cmdInvalid : undefined} onChange={status => setDraft(d => ({ ...d, status }))} />
          <TextField label={T.wakeLabel} value={draft.wake} placeholder={DEFAULT_COMMAND_ALIASES.wake} maxLength={16}
            hint={T.wakeHint} error={wakeBad ? T.cmdInvalid : undefined} onChange={wake => setDraft(d => ({ ...d, wake }))} />
        </fieldset>
        <div className="hw-settings__row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="ghost" disabled={locked} onClick={() => setDraft(DEFAULT_COMMAND_ALIASES)}>{T.reset}</Button>
          <Button variant="primary" disabled={locked || statusBad || wakeBad || !onSaveCommands} onClick={() => void save()}>{T.save}</Button>
        </div>
      </section>
    </div>
  )
}

// ── Shell ───────────────────────────────────────────────────────────────────
export function SettingsView(props: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>(props.initialTab ?? 'logs')
  return (
    <div className="hw-settings" data-banner={props.hasTopBanner || undefined} data-mobile={props.isMobile || undefined}>
      <div className="hw-settings__column">
        <div className="hw-settings__head">
          <SegmentedTabs ariaLabel="设置分区" value={tab} onChange={setTab}
            tabs={[{ key: 'general', label: '通用' }, { key: 'logs', label: '日志与更新' }]} />
        </div>
        {tab === 'logs' ? <LogsPanel {...props} /> : <GeneralPanel {...props} />}
      </div>
    </div>
  )
}
