import { useEffect, useState, type ComponentProps } from 'react'
import { createEditorStore } from '../core/editor-state.ts'
import type { DraftSnapshot } from '../core/http-protocol.ts'
import { EditView } from '../views/EditView.tsx'

type Props = Omit<ComponentProps<typeof EditView>, 'store' | 'publicationBase'> & {
  draft: DraftSnapshot
  active: boolean
}

/** Keep the desktop draft, history and conflict baseline while its interactive view is unmounted. */
export function DesktopEditor({ draft, active, ...props }: Props) {
  const [store] = useState(() => createEditorStore(draft.blueprint, draft.draftUpdatedAt))
  const publicationBase = useState(props.publishedBlueprint?.revision ?? 0)
  useEffect(() => () => store.dispose(), [store])
  return active ? <EditView {...props} store={store} publicationBase={publicationBase} /> : null
}
