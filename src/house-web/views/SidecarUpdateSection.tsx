import { Badge, Button, Modal, type Tone } from '../design/primitives.tsx'
import {
  isActiveUpdatePhase,
  type ManagedSidecarUpdateStatus, type SidecarUpdateOperation,
} from '../core/sidecar-update.ts'
import type { UpdateActionBusy } from '../core/use-sidecar-update.ts'

export interface SidecarUpdateRowProps {
  status: ManagedSidecarUpdateStatus
  busy: UpdateActionBusy
  onCheck: () => Promise<void>
  onApply: () => Promise<void>
  onRecover?: () => Promise<void>
}

export interface SidecarUpdateModalProps {
  open: boolean
  status: ManagedSidecarUpdateStatus | null
  busy: UpdateActionBusy
  onDismiss: () => Promise<void>
  onIgnore: () => Promise<void>
  onApply: () => Promise<void>
}

const pad = (n: number) => String(n).padStart(2, '0')
function formatCheckedAt(ts: number | null): string {
  if (!ts) return '尚未检查'
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function operationLabel(op: SidecarUpdateOperation): string {
  switch (op.phase) {
    case 'checking': return '正在检查新版本…'
    case 'downloading': {
      const done = op.progress?.bytesDone ?? 0
      const total = op.progress?.bytesTotal
      if (total && total > 0) {
        const pct = Math.min(100, Math.round((done / total) * 100))
        return `正在下载更新（${pct}% · ${formatBytes(done)} / ${formatBytes(total)}）…`
      }
      return done > 0 ? `正在下载更新（已下载 ${formatBytes(done)}）…` : '正在下载更新包…'
    }
    case 'verifying': return '正在校验安装包完整性…'
    case 'staging': return '正在准备新版本文件…'
    case 'draining': return '正在暂停旧版房屋服务…'
    case 'starting': return '正在启动新版本服务…'
    case 'switching': return '正在切换并验证服务…'
    case 'rolling_back': return '新版本启动异常，正在回滚至原版本…'
    case 'succeeded':
      return op.kind === 'check' ? '更新检查已完成' : op.kind === 'recover' ? '服务已恢复运行' : '已更新至新版本'
    case 'rolled_back': return '更新失败，已恢复至原版本'
    case 'failed':
      return op.kind === 'check' ? '本次检查更新失败，请稍后重试' : op.kind === 'recover' ? '恢复启动失败，请查看诊断日志' : '更新失败，请查看诊断日志'
  }
}

function statusBadge(status: ManagedSidecarUpdateStatus): { tone: Tone; text: string } {
  if (status.operation && isActiveUpdatePhase(status.operation.phase)) {
    return { tone: 'warn', text: status.operation.kind === 'check' ? '检查中' : '更新中' }
  }
  if (status.service === 'restarting') return { tone: 'warn', text: '正在重启' }
  if (status.service === 'offline') return { tone: 'danger', text: '服务离线' }
  if (status.operation?.phase === 'rolled_back') return { tone: 'warn', text: '已回滚' }
  if (status.candidate) {
    return {
      tone: 'ok',
      text: status.candidate.locallyVerified ? `已下载 v${status.candidate.version}` : `发现新版本 v${status.candidate.version}`,
    }
  }
  if (status.checkState === 'unavailable') return { tone: 'warn', text: '检查不可用' }
  if (status.checkState === 'fresh') return { tone: 'ok', text: '已是最新' }
  return { tone: 'neutral', text: '待检查' }
}

export function SidecarUpdateRow({ status, busy, onCheck, onApply, onRecover }: SidecarUpdateRowProps) {
  const op = status.operation
  const active = !!(op && isActiveUpdatePhase(op.phase))
  const locked = active || busy !== null || status.service === 'restarting'
  const badge = statusBadge(status)
  const pct = op?.phase === 'downloading' && op.progress?.bytesTotal
    ? Math.min(100, Math.round((op.progress.bytesDone / op.progress.bytesTotal) * 100))
    : null

  const runningText = status.runningVersion
    ? `v${status.runningVersion}`
    : status.lastHealthyVersion
      ? `离线（上次健康 v${status.lastHealthyVersion}）`
      : '未启动'
  const latestText = status.latestCompatibleVersion
    ? `v${status.latestCompatibleVersion}${status.checkState === 'stale' ? '（上次结果）' : ''}`
    : '未知'

  const feedbackText = op
    ? operationLabel(op)
    : status.blockedReason
      ? status.blockedReason
      : status.candidate && status.notice === 'ignored'
        ? `已跳过 v${status.candidate.version} 弹窗提醒，仍可在此手动更新`
        : null

  return (
    <div className="hw-update-row" role="region" aria-label="更新检测与下载">
      <div className="hw-update-row__info">
        <div className="hw-update-row__title">
          <strong>更新检测与下载</strong>
          <Badge tone={badge.tone}>{badge.text}</Badge>
        </div>
        <div className="hw-update-row__meta">
          <span>当前版本：{runningText}</span>
          <span>最新兼容：{latestText}</span>
          <span>上次检查：{formatCheckedAt(status.lastCheckedAt)}</span>
        </div>
        {feedbackText && (
          <div className="hw-update-row__feedback">
            <span className={`hw-settings__hint${active ? ' hw-settings__hint--active' : ''}`}>{feedbackText}</span>
            {pct !== null && (
              <div className="hw-update-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="hw-update-progress__bar" style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        )}
      </div>
      <div className="hw-settings__row">
        <Button disabled={locked || !status.can.check} onClick={() => void onCheck()}>
          {op?.phase === 'checking' || busy === 'check' ? '检查中…' : '立即检查'}
        </Button>
        {status.service === 'offline' && status.can.recover && onRecover && (
          <Button variant="primary" disabled={locked} onClick={() => void onRecover()}>
            {op?.kind === 'recover' && active ? '恢复中…' : '重试启动当前版本'}
          </Button>
        )}
        {status.candidate && status.can.apply && (
          <Button variant="primary" disabled={locked} onClick={() => void onApply()}>
            {op?.kind === 'apply' && active
              ? '更新中…'
              : status.candidate.locallyVerified ? '应用已下载版本' : '下载并更新'}
          </Button>
        )}
      </div>
    </div>
  )
}

export function SidecarUpdateModal({ open, status, busy, onDismiss, onIgnore, onApply }: SidecarUpdateModalProps) {
  const candidate = status?.candidate
  if (!open || !status || !candidate) return null
  const currentText = status.runningVersion
    ? `v${status.runningVersion}`
    : status.lastHealthyVersion ? `v${status.lastHealthyVersion}` : '未运行'
  const locked = busy !== null

  return (
    <Modal
      open={open}
      title="发现筑由新版本"
      onClose={() => { if (!locked) void onDismiss() }}
      footer={(
        <div className="hw-update-modal__foot">
          <Button variant="ghost" disabled={locked} onClick={() => void onIgnore()}>此版本不再提示</Button>
          <div className="hw-settings__row">
            <Button disabled={locked} onClick={() => void onDismiss()}>我知道了</Button>
            <Button variant="primary" disabled={locked || !status.can.apply} onClick={() => void onApply()}>更新</Button>
          </div>
        </div>
      )}
    >
      <div className="hw-update-modal__body">
        <div className="hw-update-modal__versions">
          <Badge tone="neutral">当前 {currentText}</Badge>
          <span aria-hidden>→</span>
          <Badge tone="ok">最新 v{candidate.version}</Badge>
        </div>
        <p className="hw-settings__subtitle">
          更新将先完成完整性校验再平滑重启本地房屋服务；切换期间房屋功能会短暂重连，若新版本启动异常将自动回滚至原版本。
        </p>
        {candidate.locallyVerified && (
          <p className="hw-settings__hint hw-settings__hint--active">
            新版本安装包已在本地校验就绪，点击「更新」即可快速切换。
          </p>
        )}
      </div>
    </Modal>
  )
}
