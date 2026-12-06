export interface HouseLogEntry {
  ts: number
  level: 'debug' | 'info' | 'warn' | 'error'
  source: 'core' | 'adapter'
  module: string
  msg: string
  req?: string
  scope?: string
  meta?: Record<string, string | number | boolean>
}

export interface HouseDebugState { enabled: boolean; expiresAt: number | null }

export interface HouseDiagnosticSummary {
  version: string
  nodeVersion: string
  platform: string
  arch: string
  apiMajor: 1
  ready: boolean
  features: string[]
  publishedRev: number | null
  roomCount: number
  scheduleEnabled: boolean
  dnd: boolean
  activeSessions: number
  pendingCount: number
  debug: HouseDebugState
}

export interface HouseLogSnapshot { entries: HouseLogEntry[]; summary: HouseDiagnosticSummary }
export interface HouseRecentLogs extends HouseLogSnapshot { debug: HouseDebugState }

export interface AdapterDiagnosticInfo {
  adapterName: string
  adapterVersion: string
  hostMode: 'managed' | 'external'
}

export interface AdapterLogSnapshot extends AdapterDiagnosticInfo { entries: HouseLogEntry[] }
export interface AdapterLogTransport {
  fetchRecent(): Promise<AdapterLogSnapshot>
  subscribe?(onEntry: (entry: HouseLogEntry) => void): () => void
}

/** Merge overlapping snapshots while retaining identical events that occurred in the same millisecond. */
export function mergeLogSnapshots(history: readonly HouseLogEntry[], recent: readonly HouseLogEntry[]): HouseLogEntry[] {
  const remaining = new Map<string, number>()
  const key = (entry: HouseLogEntry) => JSON.stringify([entry.ts, entry.level, entry.source, entry.module, entry.msg,
    entry.req, entry.scope, Object.entries(entry.meta ?? {}).sort(([a], [b]) => a.localeCompare(b))])
  for (const entry of history) {
    const id = key(entry)
    remaining.set(id, (remaining.get(id) ?? 0) + 1)
  }
  const result = [...history]
  for (const entry of recent) {
    const id = key(entry)
    const count = remaining.get(id) ?? 0
    if (count) remaining.set(id, count - 1)
    else result.push(entry)
  }
  return result.sort((a, b) => a.ts - b.ts)
}
