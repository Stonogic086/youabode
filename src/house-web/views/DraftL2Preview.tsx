import { useMemo, useState } from 'react'
import { bakeDraftEntityPreview, bakeDraftRoomPreview } from '../../house/baker-preview.ts'
import type { Blueprint } from '../../house/types.ts'
import type { EditorSelection } from '../core/editor-state.ts'
import { Select } from '../design/controls.tsx'
import { ViewCopyBox } from './LiveDebugPopover.tsx'

export function useDraftPreview(draft: Blueprint, { type, id }: NonNullable<EditorSelection>) {
  return useMemo(() => {
    if (type === 'room') return bakeDraftRoomPreview(draft, id)
    if (type === 'entity') return bakeDraftEntityPreview(draft, id)
    return null
  }, [draft, type, id])
}

type Preview = ReturnType<typeof useDraftPreview>

export function DraftL2Preview({ preview, kind }: { preview: Preview; kind: 'room' | 'entity' }) {
  const [selected, setSelected] = useState<string | null>(null)
  const title = kind === 'room' ? '房间入口视角' : '家具局部视角'
  if (!preview) return (
    <section className="hw-card-paper" aria-label={title}>
      <span className="hw-rail__title">{title}</span>
      <small>暂未落入闭合房间，闭合后自动生成视角文案</small>
    </section>
  )
  if (preview.kind === 'entity') return (
    <section className="hw-card-paper" aria-label={title}>
      <ViewCopyBox title={title} text={preview.text} />
      {preview.owner && <small>归属{preview.targetAnchorId ? '家具' : '房间'}「{preview.owner}」，显示其{preview.targetAnchorId ? '局部' : '入口'}视角</small>}
    </section>
  )
  const entry = preview.views.find(view => view.id === selected) ??
    preview.views.find(view => view.id === preview.defaultEntryDoor) ?? preview.views[0]!
  return (
    <section className="hw-card-paper" aria-label={title}>
      {preview.views.length > 1 && <Select ariaLabel="切换入口视角" size="sm" value={entry.id}
        options={preview.views.map(({ id, label }, i) => ({ value: id!, label: `${i + 1} · ${label}` }))} onChange={setSelected} />}
      <ViewCopyBox title={title} text={entry.text} />
    </section>
  )
}
