import { useState, type ReactNode } from 'react'
import { HOUSE_CATALOG } from '../../house/catalog.ts'
import type { FlooringMaterial, WallStyle } from '../../house/types.ts'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { MaterialSwatch } from '../canvas/material-swatch.tsx'
import { Badge, SegmentedTabs, SideDrawer } from '../design/primitives.tsx'
import type { PaintMaterial } from './edit-gestures.ts'

const tabs = [{ key: 'wall', label: '墙壁' }, { key: 'floor', label: '地板' }] as const
const walls = Object.entries(HOUSE_CATALOG.wallStyles) as [WallStyle, { label: string }][]
const floors: [FlooringMaterial | null, string][] = [
  [null, '未铺设'], ...Object.entries(HOUSE_CATALOG.flooringMaterials) as [FlooringMaterial, string][],
]

interface PaintCatalogDrawerProps {
  open: boolean
  room?: FloorplanRoom
  brush: PaintMaterial | null
  onClose: () => void
  onPaint: (material: PaintMaterial) => void
}

export function PaintCatalogDrawer({ open, room, brush, onClose, onPaint }: PaintCatalogDrawerProps) {
  const [tab, setTab] = useState<'wall' | 'floor'>('wall')
  const wall = room ? room.wallStyle : brush && 'wallStyle' in brush ? brush.wallStyle : undefined
  const floor = room ? room.flooring : brush && 'flooring' in brush ? brush.flooring : undefined

  function item(label: string, material: PaintMaterial, pressed: boolean, swatch: ReactNode) {
    return <button key={label} type="button" className="hw-chip" aria-pressed={pressed}
      style={{ display: 'flex', justifyContent: 'flex-start', gap: 'var(--space-2)', height: 'auto', padding: 'var(--space-1) var(--space-2)' }}
      onClick={() => onPaint(material)}>
      {swatch}{label}
    </button>
  }

  return <SideDrawer title="涂装图鉴" open={open} onClose={onClose}>
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      {room ? <Badge>当前房间：{room.name}</Badge> : <span className="hw-kv">点击画布中的房间，或先选材质再点房间涂刷</span>}
      <SegmentedTabs tabs={tabs} value={tab} onChange={setTab} ariaLabel="涂装类型" />
      {tab === 'wall' ? walls.map(([style, { label }]) => item(label, { wallStyle: style }, style === wall,
        <MaterialSwatch kind="wall" wallStyle={style} size={28} />))
        : floors.map(([material, label]) => item(label, { flooring: material }, material === floor,
          <MaterialSwatch kind="floor" flooring={material} size={28} />))}
    </div>
  </SideDrawer>
}
