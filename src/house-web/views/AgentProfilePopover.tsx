import { useEffect, useRef, useState } from 'react'
import { DEFAULT_HOUSE_AGENT_NAME, HOUSE_TEXT_LIMITS, houseTextLength } from '../../house/house-text.ts'
import type { SaveAgentProfileRequest } from '../core/http-protocol.ts'
import { TextField } from '../design/controls.tsx'
import { Button, CloseButton } from '../design/primitives.tsx'

export interface AgentProfilePopoverProps {
  agentName: string
  avatarUrl?: string
  onSaveAgentProfile?: (request: SaveAgentProfileRequest) => Promise<void>
  onClose: () => void
}

const formats = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const avatarSize = 160

async function cropAvatar(file: File): Promise<string> {
  if (!formats.includes(file.type)) throw new Error('请选择 PNG、JPEG、WebP 或 GIF 图片。')
  const src = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = src
    await image.decode()
    const w = image.naturalWidth, h = image.naturalHeight, side = Math.min(w, h)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = avatarSize
    const ctx = canvas.getContext('2d')
    if (!ctx || !side) throw new Error()
    ctx.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, avatarSize, avatarSize)
    // Browsers without a WebP encoder return PNG from toDataURL.
    const url = canvas.toDataURL('image/webp', 0.85)
    if (!/^data:image\/(?:webp|png);base64,/.test(url)) throw new Error()
    return url
  } catch {
    throw new Error('头像读取或转换失败，请重新选择图片。')
  } finally {
    URL.revokeObjectURL(src)
  }
}

export function AgentProfilePopover({ agentName, avatarUrl, onSaveAgentProfile, onClose }: AgentProfilePopoverProps) {
  const [nameDraft, setNameDraft] = useState<string>()
  const [imageDraft, setImageDraft] = useState<string | null>()
  const [failedPreview, setFailedPreview] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'image' | 'save' | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => { panel.current?.focus() }, [])
  const name = nameDraft ?? agentName
  const image = imageDraft === undefined ? avatarUrl : imageDraft
  const savedName = name.trim() || DEFAULT_HOUSE_AGENT_NAME
  const length = houseTextLength(name), max = HOUSE_TEXT_LIMITS.agentName
  const overLimit = length > max
  const editable = !!onSaveAgentProfile

  async function upload(file: File) {
    setError(''); setBusy('image')
    try { setImageDraft(await cropAvatar(file)); setFailedPreview(null) }
    catch (err) { setError(err instanceof Error ? err.message : '头像读取失败。') }
    finally { setBusy(null) }
  }
  async function save() {
    if (!onSaveAgentProfile || overLimit || busy) return
    setError(''); setBusy('save')
    try {
      await onSaveAgentProfile({ agentName: savedName, avatarUrl: image || null })
      if (panel.current) onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试。')
    } finally { setBusy(null) }
  }

  return (
    <section ref={panel} tabIndex={-1} role="dialog" aria-label="人格资料" className="hw-inspector hw-glass"
      style={{ left: 'var(--edge-gap)', right: 'auto', top: 'calc(var(--edge-gap) * 2 + var(--control-h))', bottom: 'auto',
        width: 'min(320px, calc(100% - var(--edge-gap) * 2))', maxHeight: 'calc(100% - var(--edge-gap) * 3 - var(--control-h))', overflowY: 'auto' }}
      onKeyDown={e => { if (e.key === 'Escape' && busy !== 'save') { e.stopPropagation(); onClose() } }}>
      <header className="hw-inspector__head"><strong className="hw-inspector__title">人格资料</strong>
        {busy !== 'save' && <CloseButton onClick={onClose} />}
      </header>
      <div className="hw-inspector__body">
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={{ display: 'grid', placeItems: 'center', overflow: 'hidden', width: 56, height: 56,
            borderRadius: '50%', background: 'var(--accent)', color: 'var(--ink-inverse)', fontSize: 24, fontWeight: 700 }}>
            {image && image !== failedPreview
              ? <img src={image} alt={`${savedName}的头像`} onError={() => setFailedPreview(image)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : Array.from(savedName)[0]}
          </span>
          {editable && <>
            <input ref={fileInput} type="file" accept={formats.join(',')} hidden onChange={e => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              if (file) void upload(file)
            }} />
            <Button size="sm" disabled={!!busy} onClick={() => fileInput.current?.click()}>{busy === 'image' ? '处理图片中…' : '上传头像'}</Button>
            <Button size="sm" variant="ghost" disabled={!image || !!busy} onClick={() => { setImageDraft(null); setError('') }}>恢复默认头像</Button>
          </>}
        </div>
        <TextField label="显示名称" aria-label="显示名称" value={name} onChange={setNameDraft} readOnly={!editable} disabled={busy === 'save'}
          counter={{ value: length, max }} error={overLimit ? `显示名称最多 ${max} 字` : undefined} hint={`留空恢复为「${DEFAULT_HOUSE_AGENT_NAME}」`} />
        {error && <span role="alert" className="hw-field__error">{error}</span>}
        {editable && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button disabled={busy === 'save'} onClick={onClose}>取消</Button>
          <Button variant="primary" disabled={overLimit || !!busy} onClick={() => void save()}>{busy === 'save' ? '保存中…' : '保存'}</Button>
        </div>}
      </div>
    </section>
  )
}
