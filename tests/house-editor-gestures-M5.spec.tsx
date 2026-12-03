// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { starterOneBedroom } from '../src/house/templates.ts'
import type { Point } from '../src/house/types.ts'
import { computeHandleCenters } from '../src/house-web/canvas/rotate-handles.ts'
import * as handles from '../src/house-web/canvas/rotate-handles.ts'
import { applyEntityPlacement } from '../src/house-web/core/editor-entities.ts'
import { beginCanvasDown, trackDrag } from '../src/house-web/views/edit-gestures.ts'
import { createHouseApiClient } from '../src/house-web/core/api-client.ts'
import { createEditorStore, worldToScreen } from '../src/house-web/core/editor-state.ts'
import { EditView } from '../src/house-web/views/EditView.tsx'
import * as scene from '../src/house-web/views/edit-scene.ts'
import { selectionHandleBox } from '../src/house-web/views/edit-scene.ts'

let root: Root, store: ReturnType<typeof createEditorStore>, canvas: HTMLCanvasElement, resizeStage: () => void
const notify = vi.fn()
const ground = { x: 8.5, y: 10.5 }, furniture = { x: 2.5, y: 10.5 }, outside = { x: 26, y: 20 }
const room = { type: 'room', id: 'r_14' }, table = { type: 'entity', id: 'coffee_table_2' }
const state = () => store.getState()
const screen = (pt: Point) => worldToScreen(pt, state().viewport)
const button = (name: string) => [...document.querySelectorAll('button')].find(b => b.title === name || b.textContent === name)!
const click = (name: string) => act(() => button(name).click())
function pointer(type: string, pt: Point, init: MouseEventInit = {}) {
  const event = new MouseEvent(`pointer${type}`, { bubbles: true, button: 0, clientX: pt.x, clientY: pt.y, ...init })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  act(() => canvas.dispatchEvent(event))
}
function drag(pt: Point, dx = 0, dy = 0) {
  const from = screen(pt), to = { x: from.x + dx, y: from.y + dy }
  pointer('down', from); pointer('move', to); pointer('up', to)
}
function key(key: string, options: KeyboardEventInit = {}, target: EventTarget = canvas) {
  act(() => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options })))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe(el: HTMLElement) {
      resizeStage = () => {
        Object.defineProperties(el, { clientWidth: { value: 960 }, clientHeight: { value: 720 } })
        this.callback([{ target: el }])
      }
    }
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  document.body.replaceChildren(document.createElement('div'))
  root = createRoot(document.body.firstElementChild!)
  store = createEditorStore(starterOneBedroom())
  act(() => root.render(<EditView api={createHouseApiClient()} store={store} publishedBlueprint={null}
    publicationBase={[0, vi.fn()]} onExit={vi.fn()} onNotify={notify} />))
  canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="装修画布"]')!
  canvas.setPointerCapture = vi.fn()
})
afterEach(() => {
  act(() => root.unmount()); store.dispose(); notify.mockClear()
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})

it.each(['选择 (V)', '门窗 (2)', '涂装 (3)', '家具 (4)'])('%s pans from inside and outside only past 5 CSS pixels', tool => {
  click(tool)
  const draft = state().draft, offset = state().viewport.offset
  drag(ground, 3, 4)
  expect(state().viewport.offset).toEqual(offset)
  expect(state().selection).toEqual(room)
  for (const pt of [ground, outside]) drag(pt, 4, 4)
  expect(state().viewport.offset).toEqual({ x: offset.x + 8, y: offset.y + 8 })
  expect(state().selection).toEqual(room)
  expect(state().draft).toBe(draft)
  drag(furniture)
  expect(state().selection).toEqual(table)
  expect(notify).not.toHaveBeenCalled()
})

it('defers wall drawing and wall/empty selection, and suppresses pending clicks after returning from a drag', () => {
  const edge = { x: 0, y: 13.5 }
  drag(edge); expect(state().selection).toEqual({ type: 'edge', id: 'e_29' })
  const from = screen(outside), to = { x: from.x + 8, y: from.y }
  pointer('down', from); pointer('move', to); pointer('up', from)
  expect(state().selection?.type).toBe('edge')
  drag(outside); expect(state().selection).toBeNull()
  click('结构 (1)')
  const draft = state().draft
  drag(ground, 5); expect(state().selection).toEqual(room)
  drag(furniture); expect(state().selection).toEqual(table)
  expect(state().draft).toBe(draft)
  drag(outside, 96); expect(state().draft.floors[0].edges.length).toBeGreaterThan(draft.floors[0].edges.length)
})

it('uses the 4px object threshold for furniture and openings while keeping the viewport still', () => {
  const opening = { x: 16, y: 5 }, initial = state().draft, offset = state().viewport.offset
  for (const pt of [opening, furniture]) {
    const { drag: active } = beginCanvasDown(initial, 'select', [], pt, { x: 0, y: 0 }, 1, null)
    trackDrag(active, { x: 4, y: 0 }); expect(active).toHaveProperty('moved', false)
    trackDrag(active, { x: 4.1, y: 0 }); expect(active).toHaveProperty('moved', true)
  }
  drag(opening, 0, 4); expect(state().selection).toEqual({ type: 'opening', id: 'op_45' })
  drag(furniture, 4); expect(state().selection).toEqual(table)
  expect(state().draft).toBe(initial)
  drag(furniture, 64)
  expect(state().draft.floors[0].entities.find(e => e.id === table.id)!.x).toBe(4)
  drag(opening, 0, -64)
  expect(state().draft.floors[0].openings.find(o => o.id === 'op_45')!.y).toBeLessThan(3)
  expect(state().viewport.offset).toEqual(offset)
})

it.each([
  ['结构 (1)', 'r', false, 180], ['门窗 (2)', 'R', true, 0], ['涂装 (3)', 'r', false, 180],
] as const)('%s selects furniture on a short press and commits its drag and rotation on release', (tool, rotationKey, shiftKey, rotation) => {
  click(tool)
  const { draft, viewport } = state(), initial = draft.floors[0]
  drag(furniture, 4)
  expect(state().selection).toEqual(table)
  expect(state().draft).toBe(draft)
  const from = screen(furniture), to = screen({ x: 8.5, y: 9.5 })
  pointer('down', from); pointer('move', to); key(rotationKey, { shiftKey })
  expect(state().draft).toBe(draft)
  pointer('up', to)
  const floor = state().draft.floors[0]
  expect(floor.entities.find(e => e.id === table.id)).toMatchObject({ x: 8, y: 8, rotation })
  expect(floor.entities).toHaveLength(initial.entities.length)
  expect(floor.edges).toEqual(initial.edges)
  expect(floor.openings).toEqual(initial.openings)
  expect(state().viewport).toEqual(viewport)
})

it('places an opening only on a short valid click and reports only a clicked invalid wall', () => {
  click('门窗 (2)'); click('窗')
  const target = { x: -2, y: 8 }, n = state().draft.floors[0].openings.length
  drag(target, 6); expect(state().draft.floors[0].openings).toHaveLength(n)
  drag(outside); expect(notify).not.toHaveBeenCalled()
  drag(target); expect(state().draft.floors[0].openings).toHaveLength(n + 1)
  drag(target); expect(notify).toHaveBeenCalledWith('danger', expect.any(String))
})

it('keeps a chosen catalog item through panning, places it on a short click, and can then move it', () => {
  click('家具 (4)'); click('小件落地')
  const stool = document.querySelector<HTMLButtonElement>('[data-catalog-id="stool"]')!
  act(() => stool.click())
  const n = state().draft.floors[0].entities.length
  drag(ground, 6); expect(state().draft.floors[0].entities).toHaveLength(n)
  expect(stool.getAttribute('aria-pressed')).toBe('true')
  drag(ground, 5); expect(state().draft.floors[0].entities).toHaveLength(n + 1)
  expect(stool.getAttribute('aria-pressed')).toBe('false')
  const placed = state().selection!.id
  drag(ground, 32); expect(state().draft.floors[0].entities.find(e => e.id === placed)!.x).toBe(9)
})

it('places the selected vase on the clicked table', () => {
  click('家具 (4)'); click('桌面摆件'); click('带花花瓶 (vase_flower)')
  const initial = state().draft.floors[0].entities
  drag(furniture)
  const placed = state().draft.floors[0].entities
  expect(placed).toHaveLength(initial.length + 1)
  expect(placed.find(e => e.id === table.id)).toEqual(initial.find(e => e.id === table.id))
  expect(placed.find(e => e.id === state().selection?.id)).toMatchObject({ catalogId: 'vase_flower', parentId: table.id })
})

it('follows selected room materials, applies immediate changes, and consumes a preselected bare-floor brush before a furniture hit', () => {
  click('涂装 (3)'); drag(ground)
  expect(document.body.textContent).toContain('当前房间：客厅')
  expect(button('白墙').getAttribute('aria-pressed')).toBe('true')
  click('蓝墙'); expect(state().draft.floors[0].roomSeeds.find(s => s.id === room.id)?.wallStyle).toBe('blue')
  click('地板'); expect(button('浅木地板').getAttribute('aria-pressed')).toBe('true')
  drag({ x: -2, y: 6 }); expect(button('地毯').getAttribute('aria-pressed')).toBe('true')
  drag(outside); click('未铺设')
  const { draft, viewport } = state()
  drag(furniture, 6); expect(state().draft).toBe(draft)
  expect(state().viewport.offset).toEqual({ x: viewport.offset.x + 6, y: viewport.offset.y })
  drag(furniture); expect(state().selection).toEqual(room)
  expect(state().draft.floors[0].flooring.some(f => f.roomId === room.id)).toBe(false)
  expect(button('未铺设').getAttribute('aria-pressed')).toBe('true')
  drag(furniture); expect(state().selection).toEqual(table)
  click('墙壁'); click('红墙'); click('收起图鉴'); click('选择 (V)'); click('涂装 (3)')
  expect(button('收起图鉴').getAttribute('aria-pressed')).toBe('true')
  drag(furniture); expect(state().selection).toEqual(table)
})

it('rotates from both handle centres on release, supports Shift+R, and ignores controls, open listboxes and canceled actions', () => {
  drag(furniture)
  const rotation = () => state().draft.floors[0].entities.find(e => e.id === table.id)!.rotation
  const offset = state().viewport.offset
  for (const [dir, expected] of [['ccw', 0], ['cw', 90]] as const) {
    const pt = computeHandleCenters(selectionHandleBox(state())!)[dir], before = rotation()
    pointer('move', pt); expect(canvas.style.cursor).toBe('pointer')
    pointer('down', pt); expect(rotation()).toBe(before)
    pointer('up', pt); expect(rotation()).toBe(expected)
    expect(state().selection).toEqual(table); expect(state().viewport.offset).toEqual(offset)
  }
  const pt = computeHandleCenters(selectionHandleBox(state())!).cw
  pointer('down', pt); pointer('cancel', pt); pointer('up', pt)
  expect(rotation()).toBe(90)
  key('R', { shiftKey: true }); expect(rotation()).toBe(0)
  key('r'); expect(rotation()).toBe(90)
  key('r', {}, button('选择 (V)'))
  const list = document.createElement('div'); list.setAttribute('role', 'listbox'); document.body.append(list)
  key('r'); list.remove()
  canvas.addEventListener('keydown', e => e.preventDefault(), { once: true }); key('r', { cancelable: true })
  expect(rotation()).toBe(90)
})

it('draws hovered arrows on floor and tabletop selections, and hides them during furniture drags or on wall mounts', () => {
  vi.stubGlobal('Path2D', class { rect() {} })
  const draw = vi.spyOn(handles, 'drawRotateHandles')
  const ctx = new Proxy({ measureText: () => ({ width: 14 }) }, {
    get: (target, name) => Reflect.get(target, name) ?? (() => {}),
  }) as unknown as CanvasRenderingContext2D
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(ctx)
  act(resizeStage)
  drag(furniture)
  expect(draw.mock.lastCall?.[1]).toEqual(selectionHandleBox(state()))
  pointer('move', computeHandleCenters(selectionHandleBox(state())!).cw)
  expect(draw.mock.lastCall?.[3]).toBe('cw')
  click('门窗 (2)')
  const render = vi.spyOn(scene, 'renderEditScene'), wall = screen({ x: 9, y: 14 })
  pointer('move', wall)
  expect(render.mock.lastCall?.[6]?.opening).toBeTruthy()
  draw.mockClear()
  const from = screen(furniture)
  pointer('down', from); pointer('move', wall)
  expect(render.mock.lastCall?.[5]?.entity?.id).toBe(table.id)
  expect(render.mock.lastCall?.[6]).toBeNull()
  expect(draw).not.toHaveBeenCalled(); pointer('cancel', from)
  const tabletop = applyEntityPlacement(state().draft, 'vase_flower', furniture)
  expect(tabletop.allowed).toBe(true)
  const mount = applyEntityPlacement(tabletop.blueprint, 'wall_art', { x: 15.9, y: 1.5 })
  expect(mount.allowed).toBe(true)
  act(() => { store.dispatch({ type: 'edit', blueprint: mount.blueprint }); store.dispatch({ type: 'select', selection: { type: 'entity', id: tabletop.entity!.id } }) })
  expect(selectionHandleBox(state())).toBeTruthy()
  expect(draw.mock.lastCall?.[1]).toEqual(selectionHandleBox(state()))
  draw.mockClear()
  act(() => { store.dispatch({ type: 'select', selection: { type: 'entity', id: mount.entity!.id } }) })
  expect(draw).not.toHaveBeenCalled(); expect(selectionHandleBox(state())).toBeNull()
})

it('reserves middle/space drag for immediate panning and preserves erase tool / right-click erasure', () => {
  click('结构 (1)'); const pt = screen(furniture), to = { x: pt.x + 2, y: pt.y }
  pointer('down', pt, { button: 1 }); pointer('up', to, { button: 1 })
  key(' ', { code: 'Space' }); drag(furniture, 2)
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' })))
  expect(state().viewport.offset.x).toBe(4); expect(state().selection).toBeNull()
  key('e'); drag(furniture); expect(state().draft.floors[0].entities.some(e => e.id === table.id)).toBe(false)
  click('选择 (V)'); pointer('down', screen({ x: 5.5, y: 10.5 }), { button: 2 }); pointer('up', pt, { button: 2 })
  expect(state().draft.floors[0].entities.some(e => e.id === 'sofa_3seat_1')).toBe(false)
})
