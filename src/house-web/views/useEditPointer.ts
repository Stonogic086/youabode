import { useRef, useState, type PointerEvent } from 'react'
import type { Point, Rotation } from '../../house/types.ts'
import type { FloorplanRoom } from '../canvas/floorplan-renderer.ts'
import { hitTestRotateHandle, type RotateHandleBox } from '../canvas/rotate-handles.ts'
import { panViewport, screenToWorld, type EditorAction, type EditorState } from '../core/editor-state.ts'
import type { WallSnap } from '../core/editor-walls.ts'
import { beginCanvasDown, commitDragFinish, trackDrag, type EditDragState, type ToolOpts, type ToolOutcome } from './edit-gestures.ts'

export function eventPoint(event: { currentTarget: EventTarget | null; clientX: number; clientY: number }): Point {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

interface PointerOptions {
  get: () => EditorState; dispatch: (action: EditorAction) => void
  rooms: readonly FloorplanRoom[]; opts: ToolOpts; snap: WallSnap; space: boolean
  catalogId: string | null; rotation: Rotation; handles: RotateHandleBox | null
  apply: (outcome: ToolOutcome, keepCatalog: boolean) => void; erase: (point: Point) => void
  redraw: () => void
}

export function useEditPointer({ get, dispatch, rooms, opts, snap, space, catalogId, rotation, handles, apply, erase, redraw }: PointerOptions) {
  const drag = useRef<EditDragState | null>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [panning, setPanning] = useState(false)
  const hovered = handles && cursor && !drag.current && !space ? hitTestRotateHandle(cursor, handles) : null

  function reset() {
    drag.current = null
    setPanning(false)
    redraw()
  }

  function pointer(event: PointerEvent<HTMLCanvasElement>, phase: 'down' | 'move' | 'up' | 'cancel') {
    const id = event.pointerId, active = drag.current
    if (active && (active.ptrId !== id || phase === 'down')) return
    if (phase === 'cancel') { if (active) reset(); setCursor(null); return }
    const screen = eventPoint(event), state = get(), world = screenToWorld(screen, state.viewport)
    setCursor(screen)
    function start(next: EditDragState) {
      event.currentTarget.setPointerCapture(id)
      drag.current = next
      redraw()
    }
    if (phase === 'down') {
      event.currentTarget.focus({ preventScroll: true })
      if (event.button === 1 || (event.button === 0 && space)) {
        event.preventDefault()
        start({ mode: 'pan', ptrId: id, down: screen, last: screen, moved: true })
        setPanning(true)
        return
      }
      const dir = event.button === 0 && handles && hitTestRotateHandle(screen, handles)
      if (dir && state.selection?.type === 'entity') {
        start({ mode: 'rotate', ptrId: id, id: state.selection.id, dir })
        return
      }
      if (event.button === 2 || (event.button === 0 && state.tool === 'erase')) {
        event.preventDefault()
        start({ mode: 'erase', ptrId: id })
        erase(world)
        return
      }
      if (event.button !== 0) return
      const next = beginCanvasDown(state.draft, state.tool, rooms, world, screen, id, catalogId, Boolean(opts.brush))
      if (next.outcome) apply(next.outcome, event.shiftKey)
      start(next.drag)
      return
    }
    if (!active) return
    trackDrag(active, screen)
    if (active.mode === 'pan' && active.moved) {
      const delta = { x: screen.x - active.last.x, y: screen.y - active.last.y }
      if (delta.x || delta.y) dispatch({ type: 'viewport', viewport: panViewport(state.viewport, delta) })
      active.last = screen
      setPanning(true)
    }
    if (phase === 'up') {
      reset()
      apply(commitDragFinish(state.draft, active, world, rooms, opts, snap, rotation), event.shiftKey)
    } else if (active.mode === 'erase') erase(world)
    else if (active.mode === 'wall') active.end = world
  }

  return { pointer, reset, drag, cursor, setCursor, hovered, panning }
}
