import type { CSSProperties } from 'react'
import { getFurniture, HOUSE_CATALOG } from '../../house/catalog.ts'
import type { EdgeKind, OpeningKind, Rotation } from '../../house/types.ts'
import type { EditorTool } from '../core/editor-state.ts'
import { Chip, ToolIsland, type ToolIslandItem } from '../design/primitives.tsx'
import type { ToolOpts } from './edit-gestures.ts'
export type { CascadePlan } from './edit-gestures.ts'

export interface EditToolIslandProps {
  tool: EditorTool; opts: ToolOpts; mainEntranceCount: number; drawerOpen: boolean
  activeCatalogId: string | null; placementRotation: Rotation
  onSelectTool: (tool: EditorTool) => void; onChangeOpts: (next: ToolOpts) => void
  onToggleDrawer: () => void; onClearCatalog: () => void; onRotatePlacement: () => void
}

const DOCK_ITEMS: ReadonlyArray<ToolIslandItem<'select' | 'wall' | 'opening' | 'room' | 'furniture'>> = [
  { key: 'select', label: '选择 (V)', glyph: '↖' },
  { key: 'wall', label: '结构 (1)', glyph: '▭', separatorBefore: true },
  { key: 'opening', label: '门窗 (2)', glyph: '◠' },
  { key: 'room', label: '涂装 (3)', glyph: '▦' },
  { key: 'furniture', label: '家具 (4)', glyph: '◫' },
]
const EDGES: ReadonlyArray<EdgeKind> = ['solid_wall', 'glass_partition', 'railing', 'virtual_divider']
const OPENINGS: ReadonlyArray<OpeningKind> = ['main_entrance', 'door', 'open_arch', 'window', 'floor_window']
const lblCss: CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', paddingInline: 6 }

/** Tab 1B bottom floating 5-mode dock with context sub-bar for structure/openings/rooms/furniture. */
export function EditToolIsland({
  tool, opts, mainEntranceCount, drawerOpen, activeCatalogId, placementRotation,
  onSelectTool, onChangeOpts, onToggleDrawer, onClearCatalog, onRotatePlacement,
}: EditToolIslandProps) {
  function renderSubbar() {
    if (tool === 'wall' || tool === 'erase') {
      return (
        <>
          {EDGES.map(k => (
            <Chip key={k} pressed={tool === 'wall' && opts.edge === k} onClick={() => { onChangeOpts({ ...opts, edge: k }); onSelectTool('wall') }}>
              {HOUSE_CATALOG.edges[k].label}
            </Chip>
          ))}
          <span className="hw-tool-island__sep" aria-hidden />
          <Chip pressed={tool === 'erase'} onClick={() => onSelectTool('erase')}>橡皮擦 (E)</Chip>
        </>
      )
    }
    if (tool === 'opening') {
      return OPENINGS.map(k => (
        <Chip key={k} pressed={opts.opening === k} onClick={() => { onChangeOpts({ ...opts, opening: k }); onSelectTool('opening') }}>
          {k === 'main_entrance' ? `${HOUSE_CATALOG.openings[k].label} ${mainEntranceCount}/1` : HOUSE_CATALOG.openings[k].label}
        </Chip>
      ))
    }
    if (tool === 'room') {
      return <>
        <span style={lblCss}>点选房间或从图鉴选取涂装</span>
        <Chip pressed={drawerOpen} onClick={onToggleDrawer}>{drawerOpen ? '收起图鉴' : '展开图鉴'}</Chip>
      </>
    }
    if (tool === 'furniture') {
      const entry = activeCatalogId ? getFurniture(activeCatalogId) : undefined
      return (
        <>
          <span style={lblCss}>点击或拖拽入画布 · R 旋转 90° · 右键快擦</span>
          {entry ? <><Chip pressed onClick={onRotatePlacement}>{entry.defaultName} · {placementRotation}°</Chip><Chip onClick={onClearCatalog}>取消放置 (Esc)</Chip></> : null}
          <Chip pressed={drawerOpen} onClick={onToggleDrawer}>{drawerOpen ? '收起图鉴' : '展开图鉴'}</Chip>
        </>
      )
    }
    return undefined
  }
  return <ToolIsland items={DOCK_ITEMS} active={tool === 'erase' ? 'wall' : tool} onSelect={onSelectTool} subbar={renderSubbar()} />
}
