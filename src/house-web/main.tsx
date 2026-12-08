import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { normalizeBlueprintCoords } from '../house/geometry.ts'
import type { BakedHouse, Blueprint } from '../house/types.ts'
import { AuthGate } from './app/AuthGate.tsx'
import { ColdStartView } from './app/ColdStartView.tsx'
import { DesktopEditor } from './app/DesktopEditor.tsx'
import { createHouseViewportFetch, houseViewportFetch, useReadOnlyViewport } from './app/viewport.ts'
import { buildFloorplanRooms, renderFloorplan } from './canvas/floorplan-renderer.ts'
import { createHouseApiClient, HouseApiError } from './core/api-client.ts'
import type { HouseApiClientOptions, HouseConnectionState } from './core/api-client.ts'
import type { DraftSnapshot, HouseBootstrap, HouseEvent, SaveAgentProfileRequest, SaveBakedPromptsRequest } from './core/http-protocol.ts'
import { buildL3ExportLayout, exportL3Png } from './core/l3-export-layout.ts'
import { Button, EmptyStateCard, SegmentedTabs, ToastBanner } from './design/primitives.tsx'
import type { ToastItem } from './design/primitives.tsx'
import controlsCss from './design/controls.css?raw'
import settingsCss from './design/settings.css?raw'
import shellCss from './design/shell.css?raw'
import { L3_PRINT_TOKENS } from './design/theme-tokens.ts'
import tokensCss from './design/tokens.css?raw'
import { DesignGallery } from './gallery/DesignGallery.tsx'
import { L1PromptModal } from './views/LiveDebugPopover.tsx'
import { LiveView } from './views/LiveView.tsx'
import { ScheduleView, type ScheduleDraft } from './views/ScheduleView.tsx'
import type { AdapterLogTransport } from './core/log-protocol.ts'
import type { SidecarUpdateTransport } from './core/sidecar-update.ts'
import { useSettingsLogs } from './core/use-settings-logs.ts'
import { useSidecarUpdate } from './core/use-sidecar-update.ts'
import { SettingsView, type CommandAliases } from './views/SettingsView.tsx'
import { SidecarUpdateModal } from './views/SidecarUpdateSection.tsx'

const STYLE_ID = 'hw-design-styles'

function ensureHouseStyles(): void {
  document.body.style.margin = '0'
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `${tokensCss}\n${shellCss}\n${controlsCss}\n${settingsCss}`
  document.head.appendChild(style)
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function exportHouseL3Png(rawBp: Blueprint, baked: BakedHouse): Promise<boolean> {
  const layout = buildL3ExportLayout(normalizeBlueprintCoords(rawBp))
  if (!layout) return false
  const rooms = buildFloorplanRooms(layout.blueprint.floors[0], baked.roomCells)
  const blob = await exportL3Png(document.createElement('canvas'), layout, (ctx, l) => {
    renderFloorplan(ctx, {
      mode: 'l3-export',
      tokens: L3_PRINT_TOKENS,
      floor: l.blueprint.floors[0],
      rooms,
      viewport: l.viewport,
      width: l.size.width,
      height: l.size.height,
    })
  })
  saveBlob(blob, `${rawBp.meta.houseName || 'house'}-平面图.png`)
  return true
}

function CenterCard(props: ComponentProps<typeof EmptyStateCard>) {
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 'var(--space-6)' }}>
      <EmptyStateCard {...props} />
    </div>
  )
}

export type HouseConsoleTransport = Pick<HouseApiClientOptions, 'fetch' | 'eventSource'> & {
  adapterLogs?: AdapterLogTransport
  sidecarUpdate?: SidecarUpdateTransport
}

function App({ transport }: { transport: HouseConsoleTransport }) {
  const isMobile = useReadOnlyViewport()
  const [tab, setTab] = useState<'house' | 'schedule' | 'settings'>('house')
  const [authMode, setAuthMode] = useState<'loading' | 'page' | 'unlocked'>('loading')
  const [reauthOpen, setReauthOpen] = useState(false)
  const [l1Open, setL1Open] = useState(false)
  const [exportingL3, setExportingL3] = useState(false)
  const [bootError, setBootError] = useState<string | null>(null)
  const [bootstrap, setBootstrap] = useState<HouseBootstrap | null>(null)
  const [editDraft, setEditDraft] = useState<DraftSnapshot | null>(null)
  const [scheduleDraft, setScheduleDraft] = useState<ScheduleDraft | null>(null)
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const [connState, setConnState] = useState<HouseConnectionState>('connecting')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [commands, setCommands] = useState<CommandAliases>()
  const commandsRevision = useRef(0)
  const updateCommands = useCallback((next: CommandAliases) => {
    commandsRevision.current++
    setCommands(next)
  }, [])

  const bootstrappedRef = useRef(false)
  const bootSeqRef = useRef(0)
  const editingRef = useRef(false)
  editingRef.current = editDraft !== null

  const notify = useCallback((tone: ToastItem['tone'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setToasts(prev => [...prev.slice(-3), { id, tone, text }])
    setTimeout(() => setToasts(prev => prev.filter(item => item.id !== id)), 4000)
  }, [])

  const api = useMemo(() => createHouseApiClient({
    fetch: transport.fetch ? createHouseViewportFetch(transport.fetch) : houseViewportFetch,
    eventSource: transport.eventSource,
    onUnauthorized() {
      if (bootstrappedRef.current) setReauthOpen(true)
      else setAuthMode('page')
    },
  }), [transport])

  const coreOffline = (!!transport.adapterLogs || !!transport.sidecarUpdate) && !!bootError && authMode !== 'page'
  const offlineSettings = coreOffline && !bootstrap
  const { props: logProps, onCoreEntry } = useSettingsLogs(api, transport.adapterLogs, tab === 'settings' || offlineSettings,
    coreOffline, connState, saveBlob)
  const coreEntryRef = useRef(onCoreEntry)
  coreEntryRef.current = onCoreEntry

  useEffect(() => {
    if (authMode !== 'unlocked' || tab !== 'settings' || coreOffline || connState === 'locked') return
    const abort = new AbortController()
    const revision = commandsRevision.current
    void api.getSettings(abort.signal).then(result => {
      if (!abort.signal.aborted && revision === commandsRevision.current) updateCommands(result.commands)
    }).catch(() => {})
    return () => abort.abort()
  }, [api, authMode, connState, coreOffline, tab, updateCommands])

  async function saveCommands(next: CommandAliases) {
    try {
      updateCommands((await api.saveSettings({ commands: next })).commands)
    } catch (error) {
      notify('danger', '保存失败，请重试。')
      throw error
    }
  }

  const loadBootstrap = useCallback(async () => {
    const seq = ++bootSeqRef.current
    try {
      const data = await api.bootstrap()
      if (seq !== bootSeqRef.current) return true
      bootstrappedRef.current = true
      setBootstrap(data)
      setBootError(null)
      setAuthMode('unlocked')
      return true
    } catch (err) {
      if (seq !== bootSeqRef.current) return false
      if (err instanceof HouseApiError && err.status === 401) {
        if (!bootstrappedRef.current) setAuthMode('page')
      } else setBootError(err instanceof Error ? err.message : '加载房屋数据失败')
      return false
    }
  }, [api])

  useEffect(() => { void loadBootstrap() }, [loadBootstrap])
  const update = useSidecarUpdate(transport.sidecarUpdate, {
    suppressed: authMode !== 'unlocked' || reauthOpen || editDraft !== null || scheduleDraft !== null || offlineSettings,
    onNotify: notify, onRecovered: () => { void loadBootstrap() },
  })
  useEffect(() => {
    if (!coreOffline) return
    if (offlineSettings) setTab('settings')
    const timer = setInterval(() => void loadBootstrap(), 5_000)
    return () => clearInterval(timer)
  }, [coreOffline, offlineSettings, loadBootstrap])

  useEffect(() => {
    if (authMode !== 'unlocked') return
    const sub = api.subscribe({
      onConnectionChange: setConnState,
      onEvent(event: HouseEvent) {
        if (event.type === 'log') {
          coreEntryRef.current(event.data)
        } else if (event.type === 'state.mutated') {
          setBootstrap(prev => prev ? {
            ...prev, worldState: event.data.worldState, recentActivityLog: event.data.recentActivityLog,
          } : prev)
        } else if (event.type === 'baked.updated') {
          setBootstrap(prev => prev ? { ...prev, bakedHouse: event.data.bakedHouse } : prev)
        } else if (event.type === 'schedule.updated') {
          setBootstrap(prev => prev ? { ...prev, schedule: event.data.schedule } : prev)
        } else if (event.type === 'config.updated') {
          if (event.data.commands) updateCommands(event.data.commands)
          setBootstrap(prev => prev ? {
            ...prev, hostMeta: event.data.hostMeta ?? { ...prev.hostMeta, houseModuleEnabled: event.data.houseModuleEnabled },
          } : prev)
        } else if (event.type === 'blueprint.saved') {
          if (editingRef.current) notify('warn', `线上图纸已更新（第 ${event.data.revision} 版）`)
          void loadBootstrap()
        }
      },
      onPoll(snapshot) {
        setBootstrap(prev => {
          if (!prev) return prev
          if ((prev.publishedBlueprint?.revision ?? 0) !== snapshot.publishedRevision) void loadBootstrap()
          return {
            ...prev, worldState: snapshot.worldState, recentActivityLog: snapshot.recentActivityLog,
            hostMeta: { ...prev.hostMeta, houseModuleEnabled: snapshot.houseModuleEnabled },
          }
        })
      },
      onReconnect() { void loadBootstrap() },
    })
    return () => sub.close()
  }, [api, authMode, loadBootstrap, notify, updateCommands])

  const enterEditWithDraft = useCallback((draft: DraftSnapshot) => {
    setEditDraft(draft)
    setBootstrap(prev => prev ? { ...prev, hasUnpublishedDraft: true } : prev)
  }, [])

  const openDraftEditor = useCallback(async () => {
    try {
      const draft = await api.getDraft()
      setEditDraft(draft)
    } catch (err) {
      notify('danger', err instanceof Error ? err.message : '读取编辑草稿失败')
    }
  }, [api, notify])

  const leaveEdit = useCallback(() => {
    setEditDraft(null)
    void loadBootstrap()
  }, [loadBootstrap])

  async function handleExportL3() {
    if (exportingL3 || !bootstrap?.publishedBlueprint || !bootstrap.bakedHouse) return
    setExportingL3(true)
    try {
      const ok = await exportHouseL3Png(bootstrap.publishedBlueprint, bootstrap.bakedHouse)
      notify(ok ? 'ok' : 'warn', ok ? '已导出高清平面图 PNG' : '当前图纸为空，无法导出平面图')
    } catch {
      notify('danger', '高清平面图导出失败')
    } finally {
      setExportingL3(false)
    }
  }

  async function handleSaveAgentProfile(request: SaveAgentProfileRequest) {
    const { hostMeta } = await api.saveAgentProfile(request)
    setBootstrap(prev => prev ? { ...prev, hostMeta } : prev)
  }

  async function handleSaveBakedPrompts(request: SaveBakedPromptsRequest) {
    const { bakedHouse } = await api.saveBakedPrompts(request)
    setBootstrap(prev => prev ? { ...prev, bakedHouse } : prev)
    notify('ok', request.kind === 'l1' ? '已保存房屋总览文案' : '已保存视角文案')
  }

  function handleExportJson() {
    const bp = bootstrap?.publishedBlueprint
    if (!bp) return
    const baked = bootstrap.bakedHouse
    const payload = baked ? {
      ...bp,
      bakedPrompts: {
        l1StaticPrompt: baked.l1StaticPrompt,
        roomViews: baked.roomViews,
        furnitureViews: baked.furnitureViews,
        ...(baked.promptOverrides ? { promptOverrides: baked.promptOverrides } : {}),
      },
    } : bp
    saveBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${bp.meta.houseName || 'blueprint'}.json`)
    notify('ok', baked ? '已导出房屋 JSON（含文案）' : '已导出房屋 JSON')
  }

  if (authMode === 'page') {
    return (
      <div className="hw-root">
        <SidecarUpdateModal {...update.modalProps} />

        <AuthGate mode="page" onVerify={passcode => api.verifyPasscode(passcode)} onUnlocked={() => { void loadBootstrap() }} />
      </div>
    )
  }

  if (offlineSettings) {
    return (
      <div className="hw-root">
        <main className="hw-stage">
          <ToastBanner toasts={toasts} onDismiss={id => setToasts(prev => prev.filter(t => t.id !== id))} />
          <SettingsView {...logProps} update={update.rowProps} isMobile={isMobile} onNotify={notify} />
        </main>
      </div>
    )
  }

  if (authMode === 'loading' || !bootstrap) {
    return (
      <div className="hw-root">
        <main className="hw-stage" style={{ display: 'grid', placeItems: 'center', padding: 'var(--space-6)' }}>
          <EmptyStateCard
            title={bootError ? '连接房屋服务失败' : '正在加载房屋控制台…'}
            hint={bootError ?? '正在初始化户型图纸与实时状态'}
            action={bootError ? <Button variant="primary" onClick={() => { setBootError(null); void loadBootstrap() }}>重试</Button> : undefined}
          />
        </main>
      </div>
    )
  }

  const showEditor = !!editDraft && tab === 'house' && !isMobile
  const needsReviewCount = bootstrap.schedule?.slots.filter(slot => slot.needsReview).length ?? 0
  const houseName = bootstrap.publishedBlueprint?.meta.houseName ?? '未配置房屋'
  const dotStyle = connState === 'reconnecting'
    ? { background: 'var(--status-warn)', boxShadow: '0 0 0 3px var(--status-warn-bg)' }
    : undefined
  const dotClass = connState === 'online' || connState === 'reconnecting' ? 'hw-online-dot' : 'hw-online-dot hw-online-dot--off'
  const connLabel = connState === 'online' ? '实时同步中' : connState === 'reconnecting' ? '重连中' : connState === 'locked' ? '已锁定' : '连接中'

  return (
    <div className="hw-root">
      <main className="hw-stage" data-house-ready="true">
        <ToastBanner toasts={toasts} onDismiss={id => setToasts(prev => prev.filter(t => t.id !== id))} />

        {!bootstrap.hostMeta.houseModuleEnabled && (
          <div role="status" style={{
            position: 'absolute', top: 'calc(var(--edge-gap) * 2 + var(--control-h))', left: '50%',
            transform: 'translateX(-50%)', zIndex: 'var(--z-hud)', maxWidth: 'calc(100vw - 32px)',
            padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-pill)',
            background: 'var(--status-warn-bg)', border: '1px solid var(--status-warn)',
            fontSize: 'var(--text-sm)', fontWeight: 500, whiteSpace: 'nowrap',
          }}>
            房屋模块当前已停用，仅可查看与编辑，暂不向对话生效
          </div>
        )}

        {editDraft && (
          <DesktopEditor
            active={showEditor}
            api={api}
            draft={editDraft}
            publishedBlueprint={bootstrap.publishedBlueprint}
            onExit={leaveEdit}
            onNotify={notify}
            onPublished={leaveEdit}
          />
        )}
        {!showEditor && (
          <>
            <header className="hw-topbar">
              <div className="hw-topbar__left">
                <SegmentedTabs
                  ariaLabel="主导航"
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { key: 'house', label: '房屋' },
                    { key: 'schedule', label: '作息安排', badgeCount: needsReviewCount || undefined },
                    { key: 'settings', label: '设置' },
                  ]}
                />
              </div>
              <div className="hw-topbar__center hw-glass" title={connLabel}>
                <span className={dotClass} style={dotStyle} />
                <span>{houseName}</span>
                {connState === 'reconnecting' && (
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--status-warn)' }}>重连中</span>
                )}
              </div>
              <div className="hw-topbar__right" ref={setToolbar} />
            </header>

            {tab === 'house' ? (
              bootstrap.hasPublishedBlueprint && bootstrap.publishedBlueprint && bootstrap.bakedHouse && bootstrap.worldState ? (
                <LiveView
                  data={bootstrap}
                  isMobile={isMobile}
                  exportingL3={exportingL3}
                  onEnterEdit={() => { void openDraftEditor() }}
                  onOpenL1={() => setL1Open(true)}
                  onExportL3={() => { void handleExportL3() }}
                  onSaveAgentProfile={handleSaveAgentProfile}
                  onSaveBakedPrompts={isMobile ? undefined : handleSaveBakedPrompts}
                  onExportJson={handleExportJson}
                />
              ) : (
                <ColdStartView
                  api={api}
                  hasUnpublishedDraft={bootstrap.hasUnpublishedDraft}
                  isMobile={isMobile}
                  onEnterEdit={enterEditWithDraft}
                  onNotify={notify}
                />
              )
            ) : tab === 'settings' ? (
              <SettingsView {...logProps} update={update.rowProps} isMobile={isMobile} hasTopBanner={!bootstrap.hostMeta.houseModuleEnabled} onNotify={notify}
                commandsEditable={!!commands && !coreOffline && connState !== 'locked'} commands={commands} onSaveCommands={saveCommands} />
            ) : !bootstrap.hasPublishedBlueprint ? (
              <CenterCard
                title="作息安排暂未解锁"
                hint="请先在『房屋』中绘制并发布有效户型，系统将自动匹配床位生成默认作息表"
                action={<Button variant="primary" onClick={() => setTab('house')}>前往「房屋」配置户型</Button>}
              />
            ) : bootstrap.schedule && bootstrap.publishedBlueprint && bootstrap.bakedHouse ? (
              <ScheduleView schedule={bootstrap.schedule} blueprint={bootstrap.publishedBlueprint} baked={bootstrap.bakedHouse}
                actualDnd={bootstrap.worldState?.agent.dnd ?? false} enabled={bootstrap.hostMeta.houseModuleEnabled} isMobile={isMobile} api={api} toolbar={toolbar}
                draft={scheduleDraft} setDraft={setScheduleDraft} onRefresh={loadBootstrap} onNotify={notify}
                onSaved={result => setBootstrap(prev => prev ? { ...prev, ...result } : prev)} />
            ) : <CenterCard title="作息数据暂未就绪" action={<Button onClick={() => void loadBootstrap()}>重新加载</Button>} />}
          </>
        )}

        <L1PromptModal open={l1Open} text={bootstrap.bakedHouse?.l1StaticPrompt ?? ''} onClose={() => setL1Open(false)}
          onSave={isMobile ? undefined : text => handleSaveBakedPrompts({ kind: 'l1', text })} />

        <SidecarUpdateModal {...update.modalProps} />

        <AuthGate
          mode="modal"
          open={reauthOpen}
          onVerify={passcode => api.verifyPasscode(passcode)}
          onUnlocked={() => { setReauthOpen(false); void loadBootstrap() }}
        />
      </main>
    </div>
  )
}

export function mountHouseConsole(container: HTMLElement, transport: HouseConsoleTransport = {}) {
  ensureHouseStyles()
  const root = createRoot(container)
  root.render(<App transport={transport} />)
  return () => root.unmount()
}

const standaloneRoot = document.getElementById('root')
if (standaloneRoot) {
  if (new URLSearchParams(window.location.search).get('gallery') === '1') {
    ensureHouseStyles()
    createRoot(standaloneRoot).render(<DesignGallery />)
  } else {
    mountHouseConsole(standaloneRoot)
  }
}
