import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react'
import { parseBlueprintShape } from '../../house/blueprint-shape.ts'
import { normalizeBlueprintCoords } from '../../house/geometry.ts'
import { HOUSE_TEXT_LIMITS } from '../../house/house-text.ts'
import type { Blueprint } from '../../house/types.ts'
import { HouseApiConflict, type HouseApiClient } from '../core/api-client.ts'
import { DEFAULT_GRID_PIXELS, type EditorAction, type EditorState } from '../core/editor-state.ts'
import { COARSE_WALL_SNAP, FINE_WALL_SNAP } from '../core/editor-walls.ts'
import { Badge, Button, Modal } from '../design/primitives.tsx'

export interface EditTopBarProps {
  api: HouseApiClient
  state: EditorState
  publishedBlueprint: Blueprint | null
  shiftHeld: boolean
  dispatch: (action: EditorAction) => EditorState
  onZoom: (factor: number) => void
  onFit: (bp?: Blueprint) => void
  onExit: () => void
  onNotify: (tone: 'ok' | 'warn' | 'danger' | 'neutral', text: string) => void
  onPublishClick?: (draft: Blueprint) => void
}

interface BarDialog {
  title: string; body: string; confirmLabel: string; variant: 'primary' | 'danger'
  secondary?: { label: string; onClick: () => void }; onConfirm: () => void | Promise<void>
}

const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', whiteSpace: 'nowrap' }
const menuBox: CSSProperties = {
  position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 'var(--z-panel)',
  minWidth: 176, padding: 6, borderRadius: 'var(--radius-md)', display: 'flex', flexDirection: 'column', gap: 2,
}
const menuBtn: CSSProperties = { justifyContent: 'flex-start', width: '100%', borderRadius: 'var(--radius-sm)' }
const snapPill: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 2, padding: 2, flexShrink: 0, whiteSpace: 'nowrap',
  borderRadius: 'var(--radius-pill)', background: 'var(--paper-sunken)',
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .filter(([, v]) => v !== undefined).map(([k, v]) => [k, canonical(v)]),
    )
  }
  return value
}

function bpSignature(bp: Blueprint): string {
  const n = normalizeBlueprintCoords(bp)
  const { updatedAt: _u, entityIdHighWaterMarks: _e, ...meta } = n.meta
  return JSON.stringify(canonical({ meta, floors: n.floors.map(({ idHighWaterMarks: _f, ...f }) => f) }))
}

function downloadJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Tab 1B top bar: exit guard, house name, undo/redo, snap, zoom, more menu, save draft, publish. */
export function EditTopBar({
  api, state, publishedBlueprint, shiftHeld, dispatch, onZoom, onFit, onExit, onNotify, onPublishClick,
}: EditTopBarProps) {
  const [saving, setSaving] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialog, setDialog] = useState<BarDialog | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey) }
  }, [menuOpen])

  const snap = shiftHeld ? FINE_WALL_SNAP : state.snap
  const pct = Math.round((state.viewport.scale / DEFAULT_GRID_PIXELS) * 100)
  const synced = publishedBlueprint ? bpSignature(state.savedDraft) === bpSignature(publishedBlueprint) : false
  const badge = state.dirty
    ? { tone: 'warn' as const, label: '有未保存修改' }
    : !publishedBlueprint || !synced
      ? { tone: 'dnd' as const, label: '草稿未发布' }
      : { tone: 'ok' as const, label: '与线上一致' }

  async function saveDraft(): Promise<boolean> {
    if (saving) return false
    setSaving(true)
    const sent = state.draft
    try {
      const res = await api.saveDraft({ blueprint: sent, expectedDraftUpdatedAt: state.draftUpdatedAt })
      dispatch({ type: 'saved', snapshot: sent, draftUpdatedAt: res.draftUpdatedAt })
      onNotify('ok', '草稿已保存')
      return true
    } catch (err) {
      onNotify('danger', err instanceof HouseApiConflict ? '草稿版本冲突，请刷新或还原后再保存' : err instanceof Error ? err.message : '保存草稿失败')
      return false
    } finally {
      setSaving(false)
    }
  }

  function onExitClick() {
    if (!state.dirty) { onExit(); return }
    setDialog({
      title: '有未保存的修改',
      body: '自上次保存草稿后仍有未落盘改动，请选择处理方式：',
      confirmLabel: '保存草稿并返回',
      variant: 'primary',
      secondary: { label: '放弃未保存修改', onClick: () => { setDialog(null); onExit() } },
      onConfirm: async () => { if (await saveDraft()) { setDialog(null); onExit() } },
    })
  }

  async function onImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    setMenuOpen(false)
    if (!file) return
    try {
      const parsed = parseBlueprintShape(JSON.parse(await file.text()))
      if (!parsed.success) {
        const field = parsed.error.issues[0]?.path.map(String).join('.')
        onNotify('danger', field ? `图纸格式无效：${field}` : '图纸 JSON 结构不合法')
        return
      }
      const next: Blueprint = { ...parsed.data, revision: 0 }
      setDialog({
        title: '确认导入并覆盖草稿？',
        body: `载入「${next.meta.houseName}」（${next.floors[0].roomSeeds.length} 房间、${next.floors[0].entities.length} 件家具）覆盖当前草稿。`,
        confirmLabel: '确认导入',
        variant: 'primary',
        onConfirm: () => { setDialog(null); dispatch({ type: 'edit', blueprint: next }); onFit(next); onNotify('ok', '已导入图纸到草稿') },
      })
    } catch {
      onNotify('danger', 'JSON 解析失败：请选择有效的 blueprint.json')
    }
  }

  function confirmRevert() {
    setMenuOpen(false)
    setDialog({
      title: '确认从线上版本还原草稿？',
      body: '将删除草稿并丢弃所有未发布修改，恢复为当前线上版本。',
      confirmLabel: '确认还原',
      variant: 'danger',
      onConfirm: async () => {
        setDialog(null); setSaving(true)
        try {
          await api.deleteDraft()
          const fresh = await api.getDraft()
          dispatch({ type: 'reset', blueprint: fresh.blueprint, draftUpdatedAt: fresh.draftUpdatedAt })
          onFit(fresh.blueprint); onNotify('ok', '已从线上版本还原草稿')
        } catch (err) {
          onNotify('danger', err instanceof Error ? err.message : '还原草稿失败')
        } finally { setSaving(false) }
      },
    })
  }

  function confirmClear() {
    setMenuOpen(false)
    setDialog({
      title: '确认清空画布？',
      body: '将清空当前草稿的所有墙体、门窗、房间与家具（可用撤销恢复）。',
      confirmLabel: '确认清空',
      variant: 'danger',
      onConfirm: () => {
        setDialog(null)
        dispatch({ type: 'editFloor', floor: { level: 1, edges: [], openings: [], roomSeeds: [], flooring: [], entities: [] } })
        onNotify('ok', '已清空画布')
      },
    })
  }

  function onPublish() {
    if (onPublishClick) { onPublishClick(state.draft); return }
    const latest = dispatch({ type: 'validate' })
    if (!latest.validation.ok) {
      onNotify('danger', `存在 ${latest.validation.blockingErrors.length} 项阻断问题：${latest.validation.blockingErrors[0]?.message ?? ''}`)
      return
    }
    onNotify('ok', '图纸校验通过')
  }

  return (
    <>
      <header className="hw-topbar hw-topbar--edit">
        <div className="hw-topbar__left" style={row}>
          <Button size="sm" variant="secondary" onClick={onExitClick}>← 返回实况</Button>
          <input
            className="hw-input hw-edit-house-name" aria-label="房屋名称" value={state.draft.meta.houseName}
            onChange={e => {
              const houseName = Array.from(e.target.value).slice(0, HOUSE_TEXT_LIMITS.houseName).join('')
              dispatch({ type: 'edit', blueprint: { ...state.draft, meta: { ...state.draft.meta, houseName } } })
            }}
          />
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </div>

        <div className="hw-topbar__center hw-glass" style={{ gap: 'var(--space-1)', padding: '0 var(--space-2)' }}>
          <Button size="sm" variant="ghost" aria-label="撤销" title="撤销 (Ctrl+Z)" disabled={!state.undo.length} onClick={() => dispatch({ type: 'undo' })}>↶</Button>
          <Button size="sm" variant="ghost" aria-label="重做" title="重做 (Ctrl+Shift+Z)" disabled={!state.redo.length} onClick={() => dispatch({ type: 'redo' })}>↷</Button>
          <span className="hw-tool-island__sep" aria-hidden />
          <div style={snapPill} title={shiftHeld ? 'Shift 已按下：临时 0.5m' : '网格吸附（按住 Shift 临时 0.5m）'}>
            <span className="hw-snap-label" style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', paddingInline: 6, whiteSpace: 'nowrap', flexShrink: 0 }}>吸附</span>
            {([FINE_WALL_SNAP, COARSE_WALL_SNAP] as const).map(val => (
              <button key={val} type="button" className="hw-tab" aria-selected={snap === val}
                style={{ height: 22, paddingInline: 8, fontSize: 'var(--text-xs)' }}
                onClick={() => dispatch({ type: 'snap', snap: val })}>{val}m</button>
            ))}
          </div>
          <span className="hw-tool-island__sep" aria-hidden />
          <Button size="sm" variant="ghost" aria-label="缩小" onClick={() => onZoom(1 / 1.2)}>−</Button>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', minWidth: 38, textAlign: 'center' }}>{pct}%</span>
          <Button size="sm" variant="ghost" aria-label="放大" onClick={() => onZoom(1.2)}>+</Button>
          <Button size="sm" variant="ghost" onClick={() => onFit()}>居中适配</Button>
        </div>

        <div className="hw-topbar__right" style={{ ...row, position: 'relative' }}>
          <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={e => { void onImportFile(e) }} />
          <div ref={menuRef} style={{ position: 'relative' }}>
            <Button size="sm" variant="secondary" aria-label="更多操作" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}>···</Button>
            {menuOpen && (
              <div role="menu" className="hw-glass" style={menuBox}>
                <Button size="sm" variant="ghost" style={menuBtn} onClick={() => fileRef.current?.click()}>导入 blueprint.json</Button>
                <Button size="sm" variant="ghost" style={menuBtn} onClick={() => {
                  setMenuOpen(false); downloadJson(state.draft, `${state.draft.meta.houseName || 'draft'}-draft.json`); onNotify('ok', '已导出草稿 JSON')
                }}>导出草稿 JSON</Button>
                <Button size="sm" variant="ghost" style={menuBtn} disabled={!publishedBlueprint} onClick={confirmRevert}>从线上版本还原草稿</Button>
                <Button size="sm" variant="ghost" style={{ ...menuBtn, color: 'var(--status-danger)' }} onClick={confirmClear}>清空画布</Button>
              </div>
            )}
          </div>
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => { void saveDraft() }}>{saving ? '保存中…' : '保存草稿'}</Button>
          <Button size="sm" variant="primary" onClick={onPublish}>发布并应用</Button>
        </div>
      </header>

      <Modal
        open={dialog !== null} title={dialog?.title ?? ''} onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="ghost" disabled={saving} onClick={() => setDialog(null)}>{dialog?.secondary ? '留在编辑页' : '取消'}</Button>
            {dialog?.secondary ? <Button variant="danger" disabled={saving} onClick={dialog.secondary.onClick}>{dialog.secondary.label}</Button> : null}
            <Button variant={dialog?.variant ?? 'primary'} disabled={saving} onClick={() => { void dialog?.onConfirm() }}>{dialog?.confirmLabel}</Button>
          </>
        }
      >
        <p style={{ margin: 0 }}>{dialog?.body}</p>
      </Modal>
    </>
  )
}
