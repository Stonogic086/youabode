import { useCallback, useEffect, useRef, useState } from 'react'
import type { ToastItem } from '../design/primitives.tsx'
import type { SidecarUpdateModalProps, SidecarUpdateRowProps } from '../views/SidecarUpdateSection.tsx'
import {
  isActiveUpdatePhase, newUpdateRequestId,
  type ManagedSidecarUpdateStatus, type SidecarUpdateStatus, type SidecarUpdateTransport,
} from './sidecar-update.ts'

export type UpdateActionBusy = 'check' | 'apply' | 'recover' | 'dismiss' | 'ignore' | null

export interface SidecarUpdateControl {
  rowProps: SidecarUpdateRowProps | null
  modalProps: SidecarUpdateModalProps
}

interface UseSidecarUpdateOptions {
  suppressed: boolean
  onNotify: (tone: ToastItem['tone'], text: string) => void
  onRecovered: () => void
}

const POLL_MS = 1_200

export function useSidecarUpdate(
  transport: SidecarUpdateTransport | undefined,
  { suppressed, onNotify, onRecovered }: UseSidecarUpdateOptions,
): SidecarUpdateControl {
  const [rawStatus, setRawStatus] = useState<SidecarUpdateStatus | null>(null)
  const [busy, setBusy] = useState<UpdateActionBusy>(null)
  const [closedCandidateId, setClosedCandidateId] = useState<string | null>(null)
  const [manualSuppressedCandidateId, setManualSuppressedCandidateId] = useState<string | null>(null)

  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const inflightRef = useRef(false)
  const pendingRefreshRef = useRef(false)
  const manualCheckPendingRef = useRef(false)
  const manualCheckOpRef = useRef<string | null>(null)
  const lastTerminalOpRef = useRef<string | null>(null)
  const notifyRef = useRef(onNotify)
  notifyRef.current = onNotify
  const recoveredRef = useRef(onRecovered)
  recoveredRef.current = onRecovered

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const applyStatus = useCallback((next: SidecarUpdateStatus) => {
    if (!mountedRef.current || next?.contractVersion !== 1) return
    setRawStatus(next)
    if (next.mode !== 'managed') return

    // 一旦服务端已确认非 eligible（或候选变化），清空本地防闪烁关闭态，确保暂缓到期或新版本到来时能正常重开弹窗。
    setClosedCandidateId(prev => {
      if (!prev) return null
      if (!next.candidate || next.candidate.id !== prev || next.notice !== 'eligible') return null
      return prev
    })
    setManualSuppressedCandidateId(prev => (prev && next.candidate?.id !== prev ? null : prev))

    const op = next.operation
    if (!op || isActiveUpdatePhase(op.phase)) return
    const terminalKey = `${op.id}:${op.phase}`
    if (lastTerminalOpRef.current === terminalKey) return
    lastTerminalOpRef.current = terminalKey

    if (op.kind === 'check') {
      const isManual = manualCheckPendingRef.current || manualCheckOpRef.current === op.id
      if (isManual) {
        manualCheckPendingRef.current = false
        manualCheckOpRef.current = null
        if (op.phase === 'succeeded') {
          if (next.candidate) {
            setManualSuppressedCandidateId(next.candidate.id)
            notifyRef.current('ok', `发现新版本 v${next.candidate.version}`)
          } else {
            notifyRef.current('ok', '当前已是最新兼容版本')
          }
        } else {
          notifyRef.current('danger', '检查更新失败，请稍后重试')
        }
      }
      return
    }

    if (op.kind === 'apply') {
      if (op.phase === 'succeeded') {
        notifyRef.current('ok', next.runningVersion ? `已更新至 v${next.runningVersion}` : '更新完成')
        recoveredRef.current()
      } else if (op.phase === 'rolled_back') {
        notifyRef.current('warn', '更新失败，已恢复至原版本')
        recoveredRef.current()
      } else if (op.phase === 'failed') {
        notifyRef.current('danger', '更新失败，请查看诊断日志或重试恢复')
      }
      return
    }

    if (op.kind === 'recover') {
      if (op.phase === 'succeeded') {
        notifyRef.current('ok', next.runningVersion ? `房屋服务已恢复（v${next.runningVersion}）` : '房屋服务已恢复')
        recoveredRef.current()
      } else {
        notifyRef.current('danger', '恢复启动失败，请下载诊断日志排查')
      }
    }
  }, [])

  const refresh = useCallback(async () => {
    if (!transport || !mountedRef.current) return
    if (inflightRef.current) {
      pendingRefreshRef.current = true
      return
    }
    inflightRef.current = true
    const seq = ++seqRef.current
    try {
      const next = await transport.getStatus()
      if (mountedRef.current && seq === seqRef.current) applyStatus(next)
    } catch {
      /* Preserve last known snapshot during transient bridge interruptions. */
    } finally {
      inflightRef.current = false
      if (pendingRefreshRef.current && mountedRef.current) {
        pendingRefreshRef.current = false
        void refresh()
      }
    }
  }, [transport, applyStatus])

  useEffect(() => {
    if (!transport) {
      setRawStatus(null)
      return
    }
    let closed = false
    const safeRefresh = () => { if (!closed) void refresh() }
    safeRefresh()
    const unsubscribe = transport.subscribe?.(safeRefresh)
    return () => { closed = true; unsubscribe?.() }
  }, [transport, refresh])

  const managed: ManagedSidecarUpdateStatus | null = rawStatus?.mode === 'managed' ? rawStatus : null
  const activeOp = !!(managed?.operation && isActiveUpdatePhase(managed.operation.phase))
  const shouldPoll = !!transport && (activeOp || managed?.service === 'restarting')

  useEffect(() => {
    if (!shouldPoll) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [shouldPoll, refresh])

  const onCheck = useCallback(async () => {
    if (!transport || busy) return
    setBusy('check')
    manualCheckPendingRef.current = true
    try {
      const accepted = await transport.check({ requestId: newUpdateRequestId() })
      manualCheckOpRef.current = accepted.operationId
      await refresh()
    } catch {
      manualCheckPendingRef.current = false
      manualCheckOpRef.current = null
      notifyRef.current('danger', '无法发起检查更新，请稍后重试')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [transport, busy, refresh])

  const onApply = useCallback(async (fromModal = false) => {
    if (!transport || busy || !managed?.candidate) return
    const candidateId = managed.candidate.id
    setBusy('apply')
    try {
      await transport.apply({ candidateId, requestId: newUpdateRequestId() })
      if (fromModal) {
        setClosedCandidateId(candidateId)
        notifyRef.current('neutral', '正在准备更新，切换时房屋功能会短暂重连')
      }
      await refresh()
    } catch {
      notifyRef.current('danger', '发起更新失败，请稍后重试')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [transport, busy, managed, refresh])

  const onRecover = useCallback(async () => {
    if (!transport?.recover || busy) return
    setBusy('recover')
    try {
      await transport.recover({ requestId: newUpdateRequestId() })
      await refresh()
    } catch {
      notifyRef.current('danger', '发起恢复启动失败，请稍后重试')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [transport, busy, refresh])

  const onDismiss = useCallback(async () => {
    if (!transport || busy || !managed?.candidate) return
    const candidateId = managed.candidate.id
    setClosedCandidateId(candidateId)
    setBusy('dismiss')
    try {
      await transport.dismiss({ candidateId })
      await refresh()
    } catch {
      if (mountedRef.current) setClosedCandidateId(null)
      notifyRef.current('danger', '暂缓提醒失败，请稍后重试')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [transport, busy, managed, refresh])

  const onIgnore = useCallback(async () => {
    if (!transport || busy || !managed?.candidate) return
    const candidateId = managed.candidate.id
    setClosedCandidateId(candidateId)
    setBusy('ignore')
    try {
      await transport.ignoreVersion({ candidateId })
      notifyRef.current('neutral', `已跳过 v${managed.candidate.version} 的更新提醒`)
      await refresh()
    } catch {
      if (mountedRef.current) setClosedCandidateId(null)
      notifyRef.current('danger', '保存跳过设置失败，请稍后重试')
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [transport, busy, managed, refresh])

  const modalOpen = Boolean(
    managed
    && !suppressed
    && managed.notice === 'eligible'
    && managed.candidate
    && !activeOp
    && managed.service !== 'restarting'
    && closedCandidateId !== managed.candidate.id
    && manualSuppressedCandidateId !== managed.candidate.id,
  )

  return {
    rowProps: managed ? {
      status: managed,
      busy,
      onCheck,
      onApply: () => onApply(false),
      onRecover: transport?.recover ? onRecover : undefined,
    } : null,
    modalProps: {
      open: modalOpen,
      status: managed,
      busy,
      onDismiss,
      onIgnore,
      onApply: () => onApply(true),
    },
  }
}
