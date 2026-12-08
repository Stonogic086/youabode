export type SidecarUpdatePhase =
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'staging'
  | 'draining'
  | 'starting'
  | 'switching'
  | 'rolling_back'
  | 'succeeded'
  | 'rolled_back'
  | 'failed'

export interface SidecarUpdateCandidate {
  id: string
  version: string
  locallyVerified: boolean
}

export interface SidecarUpdateOperation {
  id: string
  kind: 'check' | 'apply' | 'recover'
  phase: SidecarUpdatePhase
  progress?: { bytesDone: number; bytesTotal?: number }
  errorCode?: string
}

export interface ManagedSidecarUpdateStatus {
  contractVersion: 1
  mode: 'managed'
  service: 'online' | 'offline' | 'restarting'
  runningVersion: string | null
  lastHealthyVersion: string | null
  latestCompatibleVersion: string | null
  lastAttemptAt: number | null
  lastCheckedAt: number | null
  checkState: 'never' | 'fresh' | 'stale' | 'unavailable'
  candidate: SidecarUpdateCandidate | null
  notice: 'eligible' | 'snoozed' | 'ignored' | 'none'
  can: { check: boolean; apply: boolean; recover: boolean }
  blockedReason?: string
  operation: SidecarUpdateOperation | null
}

export type SidecarUpdateStatus =
  | { contractVersion: 1; mode: 'external' }
  | ManagedSidecarUpdateStatus

export interface SidecarUpdateAccepted {
  operationId: string
}

export interface SidecarUpdateTransport {
  getStatus(): Promise<SidecarUpdateStatus>
  check(input: { requestId: string }): Promise<SidecarUpdateAccepted>
  apply(input: { candidateId: string; requestId: string }): Promise<SidecarUpdateAccepted>
  dismiss(input: { candidateId: string }): Promise<void>
  ignoreVersion(input: { candidateId: string }): Promise<void>
  recover?(input: { requestId: string }): Promise<SidecarUpdateAccepted>
  subscribe?(onChange: () => void): () => void
}

const TERMINAL_PHASES = new Set<SidecarUpdatePhase>(['succeeded', 'rolled_back', 'failed'])

export function isActiveUpdatePhase(phase: SidecarUpdatePhase): boolean {
  return !TERMINAL_PHASES.has(phase)
}

export function newUpdateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
