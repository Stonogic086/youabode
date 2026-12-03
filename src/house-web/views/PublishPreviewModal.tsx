import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { AffectedScheduleSlot, Blueprint, ValidationIssue } from '../../house/types.ts'
import { validateBlueprint } from '../../house/validator.ts'
import { HouseApiConflict, type HouseApiClient, type HouseConflict, type PublishPreview } from '../core/api-client.ts'
import type { EditorAction } from '../core/editor-state.ts'
import { Badge, Button, CloseButton, Modal } from '../design/primitives.tsx'
import type { CascadePlan } from './EditToolIsland.tsx'

export interface ConflictPrompt {
  conflict: HouseConflict
  draft: Blueprint
  action: 'preview' | 'publish' | 'draft'
}

export interface PublishFlowOptions {
  publicationBase: [number, (revision: number) => void]
  api: HouseApiClient
  publishedBlueprint: Blueprint | null
  dispatch: (action: EditorAction) => void
  getDraft: () => Blueprint
  onFit: (blueprint: Blueprint) => void
  onBlockingErrors: (errors: ValidationIssue[]) => void
  onPublished: () => void
  onNotify: (tone: 'ok' | 'warn' | 'danger' | 'neutral', text: string) => void
}

const REMODEL_PREFIX = '你的房屋被重新装修了：'
const CHANGE: Record<AffectedScheduleSlot['changeType'], string> = {
  reanchored_room: '合房重映射', fallback_room_floor: '回退至房间地板', fallback_main_entrance: '回退至入户房间',
}

const col: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 }
const box: CSSProperties = {
  ...col, padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--hairline)', background: 'var(--paper-surface)',
}
const sm: CSSProperties = { fontSize: 'var(--text-sm)', color: 'var(--ink-primary)' }
const preCss: CSSProperties = {
  margin: 0, padding: '10px 12px', borderRadius: 'var(--radius-sm)', background: 'var(--paper-sunken)',
  border: '1px solid var(--hairline)', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)',
  lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 220, overflowY: 'auto',
}
const bannerCss: CSSProperties = {
  position: 'absolute', top: 'calc(var(--edge-gap) * 3 + var(--control-h) + 44px)', left: '50%', transform: 'translateX(-50%)',
  zIndex: 'var(--z-hud)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: '4px 10px 4px 14px',
  borderRadius: 'var(--radius-pill)', background: 'var(--status-warn-bg)', border: '1px solid var(--status-warn)',
  boxShadow: 'var(--shadow-float)', fontSize: 'var(--text-sm)', whiteSpace: 'nowrap',
}

/** Wrap `api.saveDraft` for EditTopBar so 409 draft conflicts open the conflict choice modal. */
export function withDraftConflictGuard(api: HouseApiClient, onConflict: (p: ConflictPrompt) => void): HouseApiClient {
  return {
    ...api,
    async saveDraft(body, signal) {
      try { return await api.saveDraft(body, signal) }
      catch (err) {
        if (err instanceof HouseApiConflict && err.conflict.kind === 'draft') {
          onConflict({ conflict: err.conflict, draft: body.blueprint, action: 'draft' })
        }
        throw err
      }
    },
  }
}

/** Non-blocking banner watching external SSE-triggered published revision changes. */
export function SseRevisionBanner({ publishedRevision, selfPublishedRevision, canSync, onSync }: {
  publishedRevision: number; selfPublishedRevision: number | null; canSync: boolean; onSync: () => void
}) {
  const prevRef = useRef(publishedRevision)
  const [noticeRev, setNoticeRev] = useState<number | null>(null)
  useEffect(() => {
    if (publishedRevision > prevRef.current) {
      prevRef.current = publishedRevision
      if (selfPublishedRevision !== publishedRevision) setNoticeRev(publishedRevision)
    }
  }, [publishedRevision, selfPublishedRevision])

  if (noticeRev === null) return null
  return (
    <div role="status" style={bannerCss}>
      <span>线上图纸已更新至第 {noticeRev} 版，当前草稿独立编辑中</span>
      {canSync && <Button size="sm" variant="secondary" onClick={() => { setNoticeRev(null); onSync() }}>同步线上新版</Button>}
      <CloseButton onClick={() => setNoticeRev(null)} label="忽略提示" />
    </div>
  )
}

/** Cohesive publish gate, 409 conflict recovery, cascade delete modal, and SSE revision banner. */
export function usePublishFlow({
  api, publicationBase, publishedBlueprint, dispatch, getDraft, onFit, onBlockingErrors, onPublished, onNotify,
}: PublishFlowOptions) {
  const [baseRev, setBaseRev] = publicationBase
  const [selfPubRev, setSelfPubRev] = useState<number | null>(null)
  const [preview, setPreview] = useState<{ data: PublishPreview; blueprint: Blueprint; expectedRev: number } | null>(null)
  const [l1Open, setL1Open] = useState(false)
  const [busy, setBusy] = useState<'preview' | 'publish' | 'conflict' | null>(null)
  const [conflict, setConflict] = useState<ConflictPrompt | null>(null)
  const [cascade, setCascade] = useState<CascadePlan | null>(null)

  const topBarApi = useMemo(() => withDraftConflictGuard(api, setConflict), [api])

  const runPreview = useCallback(async (bp: Blueprint, expectedRev: number) => {
    const block = (errs: ValidationIssue[]) => {
      onNotify('danger', `存在 ${errs.length} 项阻断问题，无法发布：${errs[0]?.message ?? ''}`)
      onBlockingErrors(errs)
    }
    const local = validateBlueprint(bp)
    if (!local.ok) return block(local.blockingErrors)
    setBusy('preview')
    try {
      const res = await api.previewPublish({ blueprint: bp, expectedPublishedRevision: expectedRev })
      if (!res.ok || res.blockingErrors.length) return block(res.blockingErrors)
      setL1Open(false); setPreview({ data: res, blueprint: bp, expectedRev })
    } catch (err) {
      if (err instanceof HouseApiConflict) setConflict({ conflict: err.conflict, draft: bp, action: 'preview' })
      else onNotify('danger', err instanceof Error ? err.message : '预发布校验失败')
    } finally { setBusy(null) }
  }, [api, onBlockingErrors, onNotify])

  const runPublish = useCallback(async (bp: Blueprint, expectedRev: number) => {
    setBusy('publish'); setSelfPubRev(expectedRev + 1)
    try {
      const res = await api.publish({ blueprint: bp, expectedPublishedRevision: expectedRev })
      setPreview(null)
      const n = res.affectedScheduleSlots.length
      onNotify(n ? 'warn' : 'ok', n ? `发布成功：${n} 条作息位置受影响已标黄，请前往「作息安排」页复核 →` : `已发布第 ${res.blueprint.revision} 版图纸`)
      onPublished()
    } catch (err) {
      setSelfPubRev(null)
      if (err instanceof HouseApiConflict) { setPreview(null); setConflict({ conflict: err.conflict, draft: bp, action: 'publish' }) }
      else onNotify('danger', err instanceof Error ? err.message : '发布失败')
    } finally { setBusy(null) }
  }, [api, onNotify, onPublished])

  const resetSynced = useCallback((bp: Blueprint, draftUpdatedAt: string | null) => {
    dispatch({ type: 'reset', blueprint: bp, draftUpdatedAt })
    dispatch({ type: 'saved', snapshot: getDraft(), draftUpdatedAt })
    onFit(bp)
  }, [dispatch, getDraft, onFit])

  async function resolveConflict(item: ConflictPrompt, mode: 'refresh' | 'overwrite') {
    const c = item.conflict
    if (mode === 'overwrite' && c.kind === 'published') {
      const rev = c.latest.revision
      setBaseRev(rev); setConflict(null)
      return item.action === 'publish' ? runPublish(item.draft, rev) : runPreview(item.draft, rev)
    }
    setBusy('conflict')
    try {
      if (mode === 'refresh') {
        if (c.kind === 'draft') {
          resetSynced(c.latest.blueprint, c.latest.draftUpdatedAt)
          setConflict(null); onNotify('ok', '已加载最新草稿版本')
        } else if (c.kind === 'published') {
          const bp = c.latest.blueprint ?? (await api.getDraft()).blueprint
          resetSynced(bp, null)
          setBaseRev(c.latest.revision); setConflict(null)
          onNotify('ok', `已刷新加载最新线上版本（第 ${c.latest.revision} 版）`)
        }
      } else if (c.kind === 'draft') {
        const res = await api.saveDraft({ blueprint: item.draft, expectedDraftUpdatedAt: c.latest.draftUpdatedAt })
        dispatch({ type: 'saved', snapshot: item.draft, draftUpdatedAt: res.draftUpdatedAt })
        setConflict(null); onNotify('ok', '已覆盖保存草稿')
      }
    } catch (err) {
      onNotify('danger', err instanceof Error ? err.message : '冲突处理失败')
    } finally { setBusy(null) }
  }

  const pv = preview?.data
  const hasWarn = Boolean(pv && (pv.warnings.length || pv.affectedScheduleSlots.length || pv.willImmediatelyEnterDnd))
  const l1 = pv?.l1StaticPromptPreview ?? ''

  const ui = (
    <>
      <SseRevisionBanner
        publishedRevision={publishedBlueprint?.revision ?? 0} selfPublishedRevision={selfPubRev} canSync={Boolean(publishedBlueprint)}
        onSync={() => {
          if (!publishedBlueprint) return
          resetSynced(publishedBlueprint, null)
          setBaseRev(publishedBlueprint.revision)
          onNotify('ok', `已同步至第 ${publishedBlueprint.revision} 版线上图纸`)
        }}
      />

      <Modal open={preview !== null} wide dismissible={busy !== 'publish'}
        title={`发布前预览确认（将发布为第 ${(preview?.expectedRev ?? baseRev) + 1} 版）`}
        onClose={() => { if (busy !== 'publish') setPreview(null) }}
        footer={
          <>
            <Button variant="ghost" disabled={busy === 'publish'} onClick={() => setPreview(null)}>返回继续修改</Button>
            <Button variant="primary" disabled={busy === 'publish'} onClick={() => { if (preview) void runPublish(preview.blueprint, preview.expectedRev) }}>
              {busy === 'publish' ? '发布中…' : '确认发布并应用'}
            </Button>
          </>
        }>
        {pv && (
          <div style={{ ...col, gap: 'var(--space-3)' }}>
            {hasWarn ? (
              <div style={{ ...box, background: 'var(--status-warn-bg)', borderColor: 'var(--status-warn)' }}>
                <strong style={{ color: 'var(--ink-primary)' }}>注意：发布前提醒与作息影响</strong>
                {pv.willImmediatelyEnterDnd && <div style={{ ...sm, color: 'var(--status-dnd)', fontWeight: 600 }}>当前时间命中免打扰时段，发布后角色将立即进入免打扰状态。</div>}
                {pv.warnings.length > 0 && (
                  <div style={{ ...col, gap: 4 }}>
                    <span className="hw-rail__title">警告（{pv.warnings.length}，允许发布）</span>
                    {pv.warnings.map((w, i) => <div key={`${w.code}-${i}`} style={sm}>• {w.message}</div>)}
                  </div>
                )}
                {pv.affectedScheduleSlots.length > 0 && (
                  <div style={{ ...col, gap: 4 }}>
                    <span className="hw-rail__title">受影响作息时段（{pv.affectedScheduleSlots.length}，发布后将自动标黄待复核）</span>
                    {pv.affectedScheduleSlots.map(s => (
                      <div key={s.slotId} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, ...sm }}>
                        <Badge tone="warn">{CHANGE[s.changeType]}</Badge><strong>{s.startTime} · {s.activity}</strong><span>{s.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ ...box, background: 'var(--status-ok-bg)', borderColor: 'var(--status-ok)' }}>
                <strong style={{ color: 'var(--status-ok)' }}>✓ 无警告，所有作息时段位置未受影响</strong>
              </div>
            )}
            {pv.diffSummary && <div style={box}><strong style={sm}>应用后，AI会收到：</strong><pre style={preCss}>{pv.diffSummary.startsWith(REMODEL_PREFIX) ? pv.diffSummary : REMODEL_PREFIX + pv.diffSummary}</pre></div>}
            <div style={box}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={sm}>房屋总览文案预览（{l1.length} 字）</strong>
                <Button size="sm" variant="secondary" onClick={() => setL1Open(v => !v)}>{l1Open ? '收起预览' : '展开预览'}</Button>
              </div>
              {l1Open && <pre style={preCss}>{l1 || '（空）'}</pre>}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={conflict !== null} dismissible={busy !== 'conflict'}
        title={conflict?.conflict.kind === 'draft' ? '草稿并发冲突 (409)' : '线上图纸版本冲突 (409)'}
        onClose={() => { if (busy !== 'conflict') setConflict(null) }}
        footer={
          <>
            <Button variant="secondary" disabled={busy === 'conflict'} onClick={() => { if (conflict) void resolveConflict(conflict, 'refresh') }}>刷新加载最新版本</Button>
            <Button variant="danger" disabled={busy === 'conflict'} onClick={() => { if (conflict) void resolveConflict(conflict, 'overwrite') }}>仍以当前内容覆盖</Button>
          </>
        }>
        <p style={{ margin: 0 }}>
          {conflict?.conflict.kind === 'draft'
            ? '服务端草稿已被其他标签页更新，请选择加载服务端最新草稿，或仍以当前画布内容覆盖保存。'
            : conflict?.conflict.kind === 'published'
              ? `线上已发布版本已更新至第 ${conflict.conflict.latest.revision} 版，与当前编辑基准不一致。请选择加载最新线上版本，或仍以当前图纸覆盖发布。` : ''}
        </p>
      </Modal>

      <Modal open={cascade !== null} title={cascade?.title ?? ''} onClose={() => setCascade(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCascade(null)}>取消</Button>
            <Button variant="danger" onClick={() => { const fn = cascade?.confirm; setCascade(null); if (fn) dispatch(fn(getDraft())) }}>确认连带删除</Button>
          </>
        }>
        <p style={{ margin: 0 }}>{cascade?.message}</p>
      </Modal>
    </>
  )

  return { topBarApi, startPublish: (bp: Blueprint) => { void runPreview(bp, baseRev) }, openCascade: setCascade, ui }
}
