import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { floodFillRooms } from '../../house/flood-fill.ts'
import type { Blueprint, Point, Rotation, ValidationIssue } from '../../house/types.ts'
import { buildFloorplanRooms } from '../canvas/floorplan-renderer.ts'
import type { HouseApiClient } from '../core/api-client.ts'
import { nextRotation } from '../core/editor-entities.ts'
import {
  type createEditorStore, fitToHouse, screenToWorld, zoomViewportAt, type EditorSelection, type EditorTool,
} from '../core/editor-state.ts'
import { FINE_WALL_SNAP, type WallSnap } from '../core/editor-walls.ts'
import { isReadOnlyViewport } from '../app/viewport.ts'
import { drawFocusPulse, EditInspectorPanel, useEditFocus, type InspectorTab } from './EditInspectorPanel.tsx'
import { EditPropertyCard } from './EditPropertyCard.tsx'
import { EditToolIsland } from './EditToolIsland.tsx'
import { computeEditPreviews, findEraseSelection, paintRoom, resolveEraseTarget, type ToolOpts, type ToolOutcome } from './edit-gestures.ts'
import { renderEditScene, selectionHandleBox } from './edit-scene.ts'
import { PaintCatalogDrawer } from './PaintCatalogDrawer.tsx'
import { eventPoint, useEditPointer } from './useEditPointer.ts'
import { EditTopBar } from './EditTopBar.tsx'
import { FurnitureCatalogDrawer, placeCatalogItem, rotateEntitySelection } from './FurnitureCatalogDrawer.tsx'
import { usePublishFlow } from './PublishPreviewModal.tsx'

export interface EditViewProps {
  api: HouseApiClient; publishedBlueprint: Blueprint | null
  store: ReturnType<typeof createEditorStore>; publicationBase: [number, (revision: number) => void]
  onExit: () => void; onNotify: (tone: 'ok' | 'warn' | 'danger' | 'neutral', text: string) => void
  onPublished?: () => void; onPublishClick?: (draft: Blueprint) => void
}

const KEYS: Record<string, EditorTool> = { v: 'select', '1': 'wall', '2': 'opening', '3': 'room', '4': 'furniture', e: 'erase' }
const clamp = (s: number) => Math.max(12, Math.min(96, s))
/** Tab 1B interactive floorplan editor. */
export function EditView({ api, store, publicationBase, publishedBlueprint, onExit, onNotify, onPublished, onPublishClick }: EditViewProps) {
  const get = store.getState, act = store.dispatch

  const state = useSyncExternalStore(store.subscribe, get)

  const stageRef = useRef<HTMLDivElement>(null), canvasRef = useRef<HTMLCanvasElement>(null)
  const fittedRef = useRef(false)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [opts, setOpts] = useState<ToolOpts>({ edge: 'solid_wall', opening: 'door', brush: null })
  const [furn, setFurn] = useState({ drawer: true, catId: null as string | null, dragCat: null as string | null, rot: 0 as Rotation })
  const [mods, setMods] = useState({ shift: false, space: false })
  const [tick, setTick] = useState(0)
  const [insp, setInsp] = useState<{ open: boolean; tab: InspectorTab }>({ open: false, tab: 'overview' })

  const pf = (p: Partial<typeof furn>) => setFurn(f => ({ ...f, ...p }))
  const sm = (k: keyof typeof mods, v: boolean) => setMods(m => (m[k] === v ? m : { ...m, [k]: v }))
  const bump = useCallback(() => setTick(t => t + 1), [])
  const toWorld = (p: Point) => screenToWorld(p, get().viewport)
  const { draft: bp, tool, selection: sel, viewport: vp, snap: stSnap, validation, validationPending } = state
  const snap: WallSnap = mods.shift ? FINE_WALL_SNAP : stSnap
  const { width: w, height: h } = size

  const fit = useCallback((next: Blueprint = get().draft) => {
    if (w <= 0 || h <= 0) return
    const f = fitToHouse(next, { width: w, height: h }, 84)
    act({ type: 'viewport', viewport: { ...f, scale: clamp(f.scale) } })
  }, [act, get, h, w])

  const zoom = (k: number, pt: Point = { x: w / 2, y: h / 2 }) => act({ type: 'viewport', viewport: zoomViewportAt(get().viewport, clamp(get().viewport.scale * k), pt) })

  useEffect(() => { if (!fittedRef.current && w > 0 && h > 0) { fittedRef.current = true; fit(get().draft) } })

  useEffect(() => {
    const el = stageRef.current, c = canvasRef.current
    if (!el || !c) return
    const obs = new ResizeObserver(([e]) => { if (e) setSize({ width: el.clientWidth, height: el.clientHeight }) })
    obs.observe(el)
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, eventPoint(e)) }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => { obs.disconnect(); c.removeEventListener('wheel', onWheel) }
  }, [])

  const floor = bp.floors[0]
  const topology = useMemo(() => floodFillRooms(floor), [floor])
  const rooms = useMemo(() => buildFloorplanRooms(floor, topology.roomCells, topology.structuralHoleByCell), [floor, topology])
  const { pulse, focusOn, focusIssue } = useEditFocus(size, get, rooms, act, bump)

  const onBlockingErrors = useCallback((errors: ValidationIssue[]) => {
    act({ type: 'select', selection: null })
    setInsp({ open: true, tab: 'issues' })
    if (errors[0]) focusIssue(errors[0])
  }, [act, focusIssue])

  const pub = usePublishFlow({
    api, publicationBase, publishedBlueprint, dispatch: act, getDraft: () => get().draft, onFit: fit, onNotify, onBlockingErrors,
    onPublished: onPublished ?? onExit,
  })

  function applyOutcome(res?: ToolOutcome, keepCatalog = false) {
    if (res?.clearBrush) setOpts(previous => ({ ...previous, brush: null }))
    if (res?.placedCatalog && !keepCatalog) pf({ catId: null })
    res?.actions?.forEach(act); if (res?.error) onNotify('danger', res.error); if (res?.warn) onNotify('warn', res.warn)
  }
  function selectTool(next: EditorTool) {
    act({ type: 'tool', tool: next }); pf({ drawer: next === 'room' || next === 'furniture' ? true : furn.drawer, catId: next === 'furniture' ? furn.catId : null })
    if (next !== 'room') setOpts(previous => previous.brush ? { ...previous, brush: null } : previous)
    reset()
  }
  function tryErase(target: NonNullable<EditorSelection>) {
    const plan = resolveEraseTarget(get().draft, target)
    if (plan.immediate) act(plan.immediate)
    else if (plan.cascade) { dragRef.current = null; pub.openCascade(plan.cascade) }
  }
  const eraseAt = (wp: Point) => { const s = findEraseSelection(get().draft.floors[0], wp); if (s) tryErase(s) }

  const selectedRoom = sel?.type === 'room' ? rooms.find(room => room.id === sel.id) : undefined
  const handles = useMemo(() => selectionHandleBox(state), [floor, sel, vp])
  const { pointer, drag: dragRef, reset, cursor, setCursor, hovered, panning } = useEditPointer({
    get, dispatch: act, rooms, opts, snap, space: mods.space, catalogId: furn.catId, rotation: furn.rot,
    handles, apply: applyOutcome, erase: eraseAt, redraw: bump,
  })
  const cursorWorld = cursor ? screenToWorld(cursor, vp) : null

  const keyRef = useRef<(e: KeyboardEvent) => void>()
  keyRef.current = e => {
    if (e.defaultPrevented || isReadOnlyViewport() || document.querySelector('[role="dialog"], [role="listbox"]')) return
    if (e.key === 'Shift') { sm('shift', true); return }
    const el = e.target
    if (el instanceof HTMLElement && (el.isContentEditable || el.closest('input, textarea, select, button, a[href], [role="combobox"], [role="switch"]'))) return
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
    if (mod && (k === 'z' || k === 'y')) { e.preventDefault(); act({ type: k === 'y' || e.shiftKey ? 'redo' : 'undo' }); return }
    if (mod || e.altKey) return
    if (e.code === 'Space') { e.preventDefault(); sm('space', true); return }
    if (KEYS[k]) return selectTool(KEYS[k]!)
    const cur = get()
    if (k === 'r') {
      const dir = e.shiftKey ? -1 : 1
      if (dragRef.current?.mode === 'move-entity') { dragRef.current.rotation = nextRotation(dragRef.current.rotation, dir); bump() }
      else if (cur.tool === 'furniture' && (furn.dragCat || furn.catId)) pf({ rot: nextRotation(furn.rot, dir) })
      else if (cur.selection?.type === 'entity') {
        const r = rotateEntitySelection(cur.draft, cur.selection.id, dir); if (r.action) act(r.action); if (r.error) onNotify('danger', r.error)
      }
    } else if (/^(Delete|Backspace)$/.test(e.key) && cur.selection && cur.selection.type !== 'room') {
      e.preventDefault(); tryErase(cur.selection)
    } else if (e.key === 'Escape') {
      if (dragRef.current) reset()
      else if (opts.brush) setOpts(previous => ({ ...previous, brush: null }))
      else if (furn.catId) pf({ catId: null })
      else if (cur.selection) act({ type: 'select', selection: null })
      else selectTool('select')
    }
  }

  useEffect(() => {
    const down = (e: KeyboardEvent) => keyRef.current?.(e)
    const up = (e: KeyboardEvent) => { if (e.key === 'Shift') sm('shift', false); if (e.code === 'Space') sm('space', false) }
    const blur = () => { setMods({ shift: false, space: false }); reset() }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur) }
  }, [])

  const activeCat = furn.dragCat ?? (tool === 'furniture' ? furn.catId : null)
  const previewPoint = hovered || panning || dragRef.current?.mode === 'rotate' ? null : cursorWorld
  const { entityPv, openingPv } = computeEditPreviews(bp, tool, opts, dragRef.current, previewPoint, snap, mods.space, activeCat, furn.rot)
  const wallDrag = dragRef.current?.mode === 'wall' ? { start: dragRef.current.start, end: dragRef.current.end } : null

  const leftDrawerOpen = (tool === 'furniture' || tool === 'room') && furn.drawer
  const cornerInset = {
    top: 60,
    left: leftDrawerOpen ? 296 : 20,
    right: sel ? 312 : insp.open ? 352 : 20,
  }

  useEffect(() => {
    const c = canvasRef.current
    if (!c || w <= 0 || h <= 0) return
    renderEditScene(c, size, state, rooms, cursorWorld, entityPv, openingPv, wallDrag, snap, opts.edge,
      dragRef.current?.mode === 'move-entity' ? null : handles, hovered, cornerInset, topology.structuralHoles)
    const ctx = c.getContext('2d')
    if (pulse && ctx) drawFocusPulse(ctx, floor, rooms, vp, pulse, Date.now())
  }, [activeCat, cornerInset.left, cornerInset.right, cursor, floor, furn.rot, h, handles, hovered, mods.space, opts, pulse, rooms, size, snap, state, tick, topology.structuralHoles, vp, w])

  function placeCatalog(id: string, pt: Point, keep: boolean) {
    const res = placeCatalogItem(get().draft, id, pt, furn.rot); applyOutcome(res); if (!res.error && !keep) pf({ catId: null })
  }

  const tip = (openingPv?.opening && !openingPv.allowed ? openingPv.issues[0]?.message : null)
    ?? (entityPv && !entityPv.allowed ? entityPv.issues[0]?.message : null)
  const cursorCss = panning ? 'grabbing' : mods.space ? 'grab' : hovered ? 'pointer'
    : tool === 'wall' || tool === 'opening' || (tool === 'furniture' && furn.catId) ? 'crosshair'
    : tool === 'room' ? 'cell' : 'default'

  return (
    <div ref={stageRef} className="hw-stage hw-stage--embedded">
      <canvas
        ref={canvasRef} tabIndex={0} aria-label="装修画布" className="hw-canvas" style={{ touchAction: 'none', cursor: cursorCss }}
        onContextMenu={e => e.preventDefault()} onPointerDown={e => pointer(e, 'down')} onPointerMove={e => pointer(e, 'move')}
        onPointerUp={e => pointer(e, 'up')} onPointerCancel={e => pointer(e, 'cancel')} onLostPointerCapture={e => { if (dragRef.current?.ptrId === e.pointerId) reset() }}
        onPointerLeave={() => { if (!dragRef.current) setCursor(null) }}
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setCursor(eventPoint(e)) }}
        onDrop={e => {
          e.preventDefault()
          const id = e.dataTransfer.getData('application/x-house-catalog') || e.dataTransfer.getData('text/plain') || furn.dragCat
          pf({ dragCat: null }); if (!id) return
          const sp = eventPoint(e); setCursor(sp); placeCatalog(id, toWorld(sp), false)
        }}
      />
      {tip && cursor && (
        <div role="status" className="hw-badge hw-badge--danger"
          style={{ position: 'absolute', zIndex: 'var(--z-panel)', pointerEvents: 'none', left: cursor.x + 14, top: cursor.y + 14, border: '1px solid var(--status-danger)' }}>
          {tip}
        </div>
      )}
      <EditTopBar
        api={pub.topBarApi} state={state} publishedBlueprint={publishedBlueprint} shiftHeld={mods.shift}
        dispatch={act} onZoom={zoom} onFit={fit} onExit={onExit} onNotify={onNotify}
        onPublishClick={next => { onPublishClick?.(next); pub.startPublish(act({ type: 'validate' }).draft) }}
      />
      <FurnitureCatalogDrawer
        open={tool === 'furniture' && furn.drawer} activeCatalogId={furn.catId}
        onClose={() => pf({ drawer: false })} onSelectCatalogId={id => pf({ catId: furn.catId === id ? null : id, rot: 0 })}
        onDragStartCatalog={id => pf({ dragCat: id, catId: null, rot: 0 })} onDragEndCatalog={() => pf({ dragCat: null })}
      />
      {tool === 'room' && <PaintCatalogDrawer open={furn.drawer} room={selectedRoom} brush={opts.brush}
        onClose={() => pf({ drawer: false })} onPaint={material => {
          if (selectedRoom) applyOutcome(paintRoom(get().draft, selectedRoom.id, material))
          else setOpts(previous => ({ ...previous, brush: material }))
        }} />}
      <EditToolIsland
        tool={tool} opts={opts} mainEntranceCount={floor.openings.filter(o => o.kind === 'main_entrance').length}
        drawerOpen={furn.drawer} activeCatalogId={furn.catId} placementRotation={furn.rot}
        onSelectTool={selectTool} onChangeOpts={setOpts} onToggleDrawer={() => pf({ drawer: !furn.drawer })}
        onClearCatalog={() => pf({ catId: null })} onRotatePlacement={() => pf({ rot: nextRotation(furn.rot) })}
      />
      {sel ? (
        <EditPropertyCard
          draft={bp} rooms={rooms} selection={sel} dispatch={act}
          onClose={() => act({ type: 'select', selection: null })} onEraseSelection={() => tryErase(sel)} onNotify={onNotify}
        />
      ) : (
        <EditInspectorPanel
          open={insp.open} tab={insp.tab} blueprint={bp} rooms={rooms} topology={topology}
          validation={validation} validationPending={validationPending} onChange={setInsp}
          onSelectRoom={room => { act({ type: 'select', selection: { type: 'room', id: room.id } }); focusOn('room', room.id, null, 'warning') }}
          onFocusIssue={focusIssue}
        />
      )}
      {pub.ui}
    </div>
  )
}
