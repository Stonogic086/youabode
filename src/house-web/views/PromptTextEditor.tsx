import { useState, type CSSProperties } from 'react'
import { TextArea } from '../design/controls.tsx'
import { Button, Modal } from '../design/primitives.tsx'

export const promptBoxStyle: CSSProperties = {
  margin: 0, padding: '8px 12px', borderRadius: 8, background: 'var(--paper-sunken)',
  border: '1px solid var(--hairline)', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)',
  lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 180, overflowY: 'auto',
}

type PromptProps = { text: string; onSave?: (text: string) => Promise<void> }

function PromptEditor({ title, text, onSave, onClose }: PromptProps & { title: string; onClose?: () => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const editing = draft !== null && !!onSave

  async function save() {
    if (!onSave || draft === null || saving) return
    setSaving(true)
    setError('')
    try {
      await onSave(draft)
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存文案失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const editButton = onSave && <Button size={onClose ? 'md' : 'sm'} variant={onClose ? 'secondary' : 'ghost'}
    onClick={() => { setDraft(text); setError('') }}>编辑</Button>
  const actions = editing && <>
    <Button variant="secondary" disabled={saving} onClick={() => { setDraft(null); setError('') }}>取消</Button>
    <Button variant="primary" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存'}</Button>
  </>
  const boxStyle = onClose ? { ...promptBoxStyle, maxHeight: '56vh', fontSize: 'var(--text-sm)', lineHeight: 1.6 } : promptBoxStyle
  const body = editing ? (
    <TextArea aria-label={title} value={draft} rows={6} autoFocus readOnly={saving} onChange={setDraft}
      error={error && <span role="alert">{error}</span>}
      style={{ fontFamily: 'var(--font-mono)', lineHeight: 1.6, resize: 'vertical', height: onClose ? '52vh' : undefined }} />
  ) : <pre style={boxStyle}>{text || '（无视角文本）'}</pre>

  if (onClose) return <Modal open wide dismissible={!saving} onClose={onClose}
    title={editing ? `编辑${title}（${draft.length} 字）` : `${title}预览（${text.length} 字）`}
    footer={editing ? actions : <>{editButton}<Button variant="primary" onClick={onClose}>关闭</Button></>}>
    {body}
  </Modal>
  return <div style={{ display: 'grid', gap: 4 }}>
    <div className="hw-kv" style={{ alignItems: 'center' }}>
      <span className="hw-rail__title">{title}</span>{!editing && editButton}
    </div>
    {body}
    {editing && <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>{actions}</div>}
  </div>
}

export function L1PromptModal({ open, ...props }: PromptProps & { open: boolean; onClose: () => void }) {
  return open ? <PromptEditor title="房屋总览文案" {...props} /> : null
}

export function EditablePromptBox({ resetKey, ...props }: PromptProps & { title: string; resetKey: string }) {
  return <PromptEditor key={resetKey} {...props} />
}
