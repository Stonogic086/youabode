import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties } from 'react'
import { createEmptyBlueprint, parseImportedBlueprint } from '../../house/templates.ts'
import type { HouseApiClient } from '../core/api-client.ts'
import type { DraftSnapshot, HouseTemplate } from '../core/http-protocol.ts'
import { Badge, Button, EmptyStateCard } from '../design/primitives.tsx'

export interface ColdStartViewProps {
  api: HouseApiClient
  hasUnpublishedDraft: boolean
  isMobile: boolean
  onEnterEdit: (draft: DraftSnapshot) => void
  onNotify: (tone: 'ok' | 'warn' | 'danger' | 'neutral', text: string) => void
}

const bannerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 'var(--space-2)',
  padding: 'var(--space-3) var(--space-4)',
  borderRadius: 'var(--radius-md)',
  background: 'var(--status-warn-bg)',
  border: '1px solid var(--status-warn)',
  color: 'var(--ink-primary)',
  fontWeight: 500,
  textAlign: 'center',
}

/** Cold-start onboarding shown when no published blueprint exists yet. */
export function ColdStartView({ api, hasUnpublishedDraft, isMobile, onEnterEdit, onNotify }: ColdStartViewProps) {
  const [templates, setTemplates] = useState<HouseTemplate[] | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    void api.templates().then(
      res => { if (active) setTemplates(res.templates) },
      err => { if (active) setTemplateError(err instanceof Error ? err.message : '样板房加载失败') },
    )
    return () => { active = false }
  }, [api])

  async function resumeDraft() {
    if (busy) return
    setBusy('resume')
    try {
      const draft = await api.getDraft()
      onEnterEdit(draft)
    } catch (err) {
      onNotify('danger', err instanceof Error ? err.message : '读取未发布草稿失败')
    } finally {
      setBusy(null)
    }
  }

  async function startBlank() {
    if (busy) return
    setBusy('blank')
    try {
      const draft = await api.saveDraft({ blueprint: createEmptyBlueprint() })
      onEnterEdit(draft)
    } catch (err) {
      onNotify('danger', err instanceof Error ? err.message : '创建空白草稿失败')
    } finally {
      setBusy(null)
    }
  }

  async function applyTemplate(tpl: HouseTemplate) {
    if (busy) return
    setBusy(tpl.id)
    try {
      const draft = await api.saveDraft({ blueprint: tpl.blueprint })
      onEnterEdit(draft)
    } catch (err) {
      onNotify('danger', err instanceof Error ? err.message : '套用样板房失败')
    } finally {
      setBusy(null)
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    setImportError(null)
    setBusy('import')
    try {
      const text = await file.text()
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        throw new Error('JSON 解析失败：请确认选择的是合法的 JSON 文件')
      }
      const blueprint = parseImportedBlueprint(raw)
      const draft = await api.saveDraft({ blueprint })
      onEnterEdit(draft)
    } catch (err) {
      const message = err instanceof Error ? err.message : '导入 blueprint.json 失败'
      setImportError(message)
      onNotify('danger', message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div style={{
      height: '100%',
      overflowY: 'auto',
      padding: 'calc(var(--edge-gap) * 2 + var(--control-h) + var(--space-4)) var(--edge-gap) var(--space-8)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 'var(--space-5)',
    }}>
      <div style={{ width: 'min(960px, 100%)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div role="status" style={bannerStyle}>
          <Badge tone="warn">尚未启用</Badge>
          <span>发布第一张图纸后，即可查看房屋实况和作息安排。</span>
        </div>

        {!isMobile && hasUnpublishedDraft ? (
          <div className="hw-desktop-only" style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-3)',
            padding: 'var(--space-4) var(--space-5)', borderRadius: 'var(--radius-lg)',
            background: 'var(--accent-soft)', border: '1px solid var(--accent-ring)',
          }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <strong style={{ color: 'var(--ink-primary)' }}>检测到上次尚未发布的图纸草稿</strong>
              <span style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>可直接载入继续调整并发布生效。</span>
            </div>
            <Button variant="primary" disabled={busy !== null} onClick={() => { void resumeDraft() }}>
              {busy === 'resume' ? '正在载入…' : '继续编辑上次未发布的图纸草稿'}
            </Button>
          </div>
        ) : null}

        {isMobile ? (
          <EmptyStateCard
            title="请在桌面端完成首次建房"
            hint="移动端锁定为纯只读观察模式，请在桌面端绘制、套用样板或导入 blueprint.json 并发布。"
          />
        ) : (
          <div className="hw-desktop-only" style={{
            display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 'var(--space-4)',
          }}>
            <article className="hw-card-paper" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <Badge tone="neutral">方式一</Badge>
                <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>从空白画布开始绘图</h2>
                <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                  从零网格起手，自由绘制墙体、门窗、房间材质与家具布局。
                </p>
              </div>
              <Button variant="primary" disabled={busy !== null} onClick={() => { void startBlank() }}>
                {busy === 'blank' ? '正在创建…' : '从空白画布开始绘图'}
              </Button>
            </article>

            <article className="hw-card-paper" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <Badge tone="ok">推荐开箱</Badge>
                <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>套用基础样板房</h2>
                <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                  内置合法标准户型，带入户大门、闭合房间与基础家具，载入即可微调或发布。
                </p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                {templateError ? (
                  <span style={{ fontSize: 'var(--text-sm)', color: 'var(--status-danger)' }}>{templateError}</span>
                ) : !templates ? (
                  <span style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>正在加载样板房…</span>
                ) : (
                  <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                    {templates.map(tpl => (
                      <Button key={tpl.id} variant="secondary" style={{ flex: 1 }}
                        disabled={busy !== null} onClick={() => { void applyTemplate(tpl) }}>
                        {busy === tpl.id ? '载入中…' : tpl.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </article>

            <article className="hw-card-paper" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <Badge tone="neutral">方式三</Badge>
                <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>导入已有 blueprint.json</h2>
                <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                  选择本地导出图纸文件，初检结构合法后载入草稿并进入编辑态核对。
                </p>
                {importError ? (
                  <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--status-danger)' }}>{importError}</div>
                ) : null}
              </div>
              <div>
                <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }}
                  onChange={e => { void handleFileChange(e) }} />
                <Button variant="secondary" style={{ width: '100%' }} disabled={busy !== null}
                  onClick={() => fileRef.current?.click()}>
                  {busy === 'import' ? '正在校验并导入…' : '选择 blueprint.json'}
                </Button>
              </div>
            </article>
          </div>
        )}
      </div>
    </div>
  )
}
