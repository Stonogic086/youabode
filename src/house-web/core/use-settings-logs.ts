import { useCallback, useEffect, useState } from 'react'
import type { SettingsViewProps } from '../views/SettingsView.tsx'
import { HouseApiError, type HouseApiClient, type HouseConnectionState } from './api-client.ts'
import { formatDiagnosticLog } from './diagnostic-export.mjs'
import { mergeLogSnapshots, type AdapterLogTransport, type HouseDebugState, type HouseLogEntry } from './log-protocol.ts'

const disabled = { enabled: false, expiresAt: null }
const coreLimit = 500
const adapterLimit = 300

type LogProps = Pick<SettingsViewProps, 'logs' | 'streamState' | 'hasAdapterLogs'
  | 'debugEnabled' | 'debugExpiresAt' | 'onDownloadDiagnostics' | 'onToggleDebug'>

export function useSettingsLogs(api: HouseApiClient, adapter: AdapterLogTransport | undefined, active: boolean,
  offline: boolean, connection: HouseConnectionState, saveBlob: (blob: Blob, filename: string) => void) {
  const [core, setCore] = useState<HouseLogEntry[]>([])
  const [host, setHost] = useState<HouseLogEntry[]>([])
  const [debug, setDebug] = useState<HouseDebugState>(disabled)
  const [loaded, setLoaded] = useState(false)

  const refreshCore = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await api.logs(signal)
      if (signal?.aborted) return
      setCore(current => mergeLogSnapshots(result.entries, current).slice(-coreLimit))
      setDebug(result.debug)
      setLoaded(true)
    } catch {
      if (!signal?.aborted) setLoaded(false)
    }
  }, [api])

  useEffect(() => {
    if (!active || offline || connection === 'locked') return
    const abort = new AbortController()
    void refreshCore(abort.signal)
    return () => abort.abort()
  }, [active, offline, connection, refreshCore])

  useEffect(() => {
    if (!active || !adapter) return
    let closed = false
    async function refresh() {
      try {
        const result = await adapter!.fetchRecent()
        if (!closed) setHost(current => mergeLogSnapshots(result.entries, current).slice(-adapterLimit))
      } catch { /* Keep the adapter entries already available during a temporary interruption. */ }
    }
    const unsubscribe = adapter.subscribe?.(entry => {
      if (!closed) setHost(current => [...current, entry].slice(-adapterLimit))
    })
    void refresh()
    const timer = setInterval(() => void refresh(), 15_000)
    return () => { closed = true; clearInterval(timer); unsubscribe?.() }
  }, [active, adapter])

  const onCoreEntry = useCallback((entry: HouseLogEntry) => {
    if (!active) return
    setCore(current => [...current, entry].slice(-coreLimit))
    if (entry.module === 'console' && typeof entry.meta?.enabled === 'boolean') {
      if (entry.meta.enabled) void refreshCore()
      else setDebug(disabled)
    }
  }, [active, refreshCore])

  const props: LogProps = {
    logs: (offline ? [...host] : [...core, ...host]).sort((a, b) => a.ts - b.ts),
    streamState: offline ? 'core_offline' : loaded && connection === 'online' ? 'live' : 'reconnecting',
    hasAdapterLogs: !!adapter,
    debugEnabled: !offline && debug.enabled,
    debugExpiresAt: offline ? null : debug.expiresAt,
    async onToggleDebug(enabled) {
      if (offline) throw new Error('core_offline')
      setDebug(await api.setLogDebug(enabled))
    },
    async onDownloadDiagnostics() {
      const [coreResult, adapterResult] = await Promise.allSettled([
        offline ? Promise.resolve(null) : api.exportLogs(), adapter?.fetchRecent(),
      ])
      const hostSnapshot = adapterResult.status === 'fulfilled' ? adapterResult.value : undefined
      if (coreResult.status === 'rejected' && (!hostSnapshot
        || (coreResult.reason instanceof HouseApiError && coreResult.reason.status < 500))) throw coreResult.reason
      const coreSnapshot = coreResult.status === 'fulfilled' ? coreResult.value : null
      if (!coreSnapshot && !hostSnapshot) throw new Error('diagnostics_unavailable')
      const output = formatDiagnosticLog({ summary: coreSnapshot?.summary ?? null, coreEntries: coreSnapshot?.entries ?? [],
        adapterInfo: hostSnapshot, adapterEntries: hostSnapshot ? mergeLogSnapshots(hostSnapshot.entries, host).slice(-adapterLimit) : host })
      saveBlob(new Blob([output.text], { type: 'text/plain;charset=utf-8' }), output.filename)
    },
  }
  return { props, onCoreEntry }
}
