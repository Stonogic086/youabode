// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { floodFillRooms } from '../src/house/flood-fill.ts'
import { createEmptyBlueprint } from '../src/house/templates.ts'
import type { Blueprint } from '../src/house/types.ts'
import { buildFloorplanRooms } from '../src/house-web/canvas/floorplan-renderer.ts'
import { createEditorStore, worldToScreen } from '../src/house-web/core/editor-state.ts'
import { drawFocusPulse, EditInspectorPanel, useEditFocus } from '../src/house-web/views/EditInspectorPanel.tsx'

const size = { width: 1200, height: 700 }
const initial = { scale: 96, offset: { x: 2000, y: -1000 } }

function fourWalls() {
  const draft = createEmptyBlueprint()
  draft.floors[0].edges.push(
    { id: 'north', kind: 'solid_wall', axis: 'h', x: -12, y: 7, span: 20 },
    { id: 'south', kind: 'solid_wall', axis: 'h', x: -12, y: 17, span: 20 },
    { id: 'west', kind: 'solid_wall', axis: 'v', x: -12, y: 7, span: 10 },
    { id: 'east', kind: 'solid_wall', axis: 'v', x: 8, y: 7, span: 10 },
  )
  draft.floors[0].roomSeeds.push({ id: 'room', name: '客厅', type: 'living_room', seedCell: { x: -5, y: 10 } })
  return draft
}

function mount(draft: Blueprint) {
  const store = createEditorStore(draft)
  store.dispatch({ type: 'viewport', viewport: initial })
  const floor = draft.floors[0], topology = floodFillRooms(floor), rooms = buildFloorplanRooms(floor, topology.roomCells)
  const container = document.createElement('div'), root = createRoot(container)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++id, cb); return id })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  let focus: ReturnType<typeof useEditFocus>
  const tick = () => {}
  function Inspector() {
    focus = useEditFocus(size, store.getState, rooms, store.dispatch, tick)
    return <EditInspectorPanel open tab="issues" blueprint={draft} rooms={rooms} topology={topology}
      validation={store.getState().validation} validationPending={false} onChange={tick} onSelectRoom={tick} onFocusIssue={focus.focusIssue} />
  }
  act(() => root.render(<Inspector />))
  onTestFinished(() => { act(() => root.unmount()); store.dispose(); vi.unstubAllGlobals() })
  const clickIssue = (message: string) => {
    const button = [...container.querySelectorAll('button')].find(item => item.querySelector('b')?.textContent === message)!
    expect(button, message).toBeTruthy()
    act(() => button.click())
    // Finish the pan after the click; the pulse continues on subsequent animation frames.
    const callbacks = [...frames.values()]; frames.clear()
    act(() => { for (const frame of callbacks) frame(performance.now() + 300) })
    return button.textContent
  }
  const pulseRect = () => {
    const ctx = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), stroke: vi.fn() }
    if (focus.pulse) drawFocusPulse(ctx as unknown as CanvasRenderingContext2D, floor, rooms, store.getState().viewport, focus.pulse, focus.pulse.t0)
    return ctx.roundRect.mock.calls[0]
  }
  return { store, clickIssue, pulseRect }
}

it('fits all four off-origin walls beside the inspector and pulses their full bounds for the missing entrance', () => {
  const { store, clickIssue, pulseRect } = mount(fourWalls())
  expect(clickIssue('全屋必须有一个入户大门')).toContain('已定位全屋范围')
  const { draft, viewport, dirty } = store.getState()
  const a = worldToScreen({ x: -12, y: 7 }, viewport), b = worldToScreen({ x: 8, y: 17 }, viewport)
  expect(a.x).toBeGreaterThan(0); expect(a.y).toBeGreaterThan(0)
  expect(b.x).toBeLessThan(size.width - 320); expect(b.y).toBeLessThan(size.height)
  expect(pulseRect()).toEqual([a.x, a.y, 20 * viewport.scale, 10 * viewport.scale, 6])
  expect(viewport.scale).toBeLessThan(initial.scale)
  expect(draft.floors[0].openings).toEqual([]); expect(dirty).toBe(false)
})

it('keeps focus on the precise opening when the validator supplies a target', () => {
  const draft = fourWalls()
  draft.floors[0].openings.push({ id: 'loose', kind: 'door', x: -5, y: 12, axis: 'h', span: 2 })
  const { store, clickIssue, pulseRect } = mount(draft)
  expect(clickIssue('洞口必须完整落于同一墙段上')).toContain('已定位到问题位置')
  const { viewport } = store.getState()
  expect(viewport.scale).toBe(initial.scale)
  expect(worldToScreen({ x: -4, y: 12 }, viewport)).toEqual({ x: (size.width - 336) / 2, y: size.height / 2 })
  const pad = viewport.scale * 0.22
  const a = worldToScreen({ x: -5, y: 12 }, viewport)
  expect(pulseRect()).toEqual([a.x - pad, a.y - pad, 2 * viewport.scale + 2 * pad, 2 * pad, 6])
})

it('centers on the validation cell when a closed room is missing its seed and target ID', () => {
  const draft = fourWalls()
  draft.floors[0].roomSeeds = []
  const { store, clickIssue, pulseRect } = mount(draft)
  const issue = store.getState().validation.blockingErrors.find(error => error.code === 'missing_room_seed')!
  expect(issue.targetId).toBeNull()
  expect(clickIssue(issue.message)).toContain('已定位到问题位置')
  const viewport = store.getState().viewport
  const a = worldToScreen(issue.focusCell!, viewport)
  expect(worldToScreen({ x: issue.focusCell!.x + 0.5, y: issue.focusCell!.y + 0.5 }, viewport))
    .toEqual({ x: (size.width - 336) / 2, y: size.height / 2 })
  expect(pulseRect()).toEqual([a.x, a.y, viewport.scale, viewport.scale, 6])
})

it('shows empty-drawing feedback without highlighting a made-up cell', () => {
  const { clickIssue, pulseRect } = mount(createEmptyBlueprint())
  expect(clickIssue('全屋必须有一个入户大门')).toContain('图纸为空，暂无可定位的图形')
  expect(pulseRect()).toBeUndefined()
})
