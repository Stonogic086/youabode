// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { getFurniture } from '../src/house/catalog.ts'
import { floodFillRooms } from '../src/house/flood-fill.ts'
import { starterOneBedroom } from '../src/house/templates.ts'
import type { Entity } from '../src/house/types.ts'
import * as floorplanRenderer from '../src/house-web/canvas/floorplan-renderer.ts'
import { buildFloorplanRooms, renderFloorplan } from '../src/house-web/canvas/floorplan-renderer.ts'
import { drawFurnitureLabel, withFurnitureFrame } from '../src/house-web/canvas/furniture/types.ts'
import { createHouseApiClient } from '../src/house-web/core/api-client.ts'
import { createEditorStore } from '../src/house-web/core/editor-state.ts'
import { Select } from '../src/house-web/design/controls.tsx'
import { L3_PRINT_TOKENS, LIGHT_PAPER_TOKENS } from '../src/house-web/design/theme-tokens.ts'
import { TimePicker } from '../src/house-web/design/time-picker.tsx'
import { EditView } from '../src/house-web/views/EditView.tsx'
import { LiveView } from '../src/house-web/views/LiveView.tsx'
import { usePublishFlow } from '../src/house-web/views/PublishPreviewModal.tsx'
import { blueprintBootstrap } from '../src/house/core-blueprints.ts'
import { newHouseData } from '../src/house/storage.ts'
import { publishBlueprint } from '../src/house/core-blueprints.ts'
import { fixture, floorItem, rectangle, room } from './house-baker-l2-M1.fixtures.ts'

function mount(ui: ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  act(() => root.render(ui))
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() })
  return host
}

function stubOptionScrolling() {
  // jsdom has no layout; Chrome covers real scrolling in the fixture smoke test.
  const previous = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  onTestFinished(() => {
    if (previous) Object.defineProperty(Element.prototype, 'scrollIntoView', previous)
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })
}

it('selects through the custom listbox; Escape closes only the list and restores focus', () => {
  stubOptionScrolling()
  function Field() {
    const [value, setValue] = useState('a')
    return <Select ariaLabel="入口视角" value={value} onChange={setValue} options={[
      { value: 'a', label: '入户大门' }, { value: 'b', label: '拱门' },
    ]} />
  }
  const host = mount(<Field />), trigger = host.querySelector('button')!
  expect(host.querySelector('select')).toBeNull()
  act(() => trigger.click())
  const options = document.querySelectorAll<HTMLButtonElement>('[role=listbox] [role=option]')
  expect(options).toHaveLength(2)
  act(() => options[1]!.click())
  expect(trigger.textContent).toContain('拱门')
  act(() => trigger.click())
  const dismissInspector = vi.fn()
  window.addEventListener('keydown', dismissInspector)
  onTestFinished(() => window.removeEventListener('keydown', dismissInspector))
  act(() => { trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(document.querySelector('[role=listbox]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(dismissInspector).not.toHaveBeenCalled()
})

it('opens the time picker from its body and consumes hour and minute wheel events', () => {
  stubOptionScrolling()
  function Field() {
    const [value, setValue] = useState('23:00')
    return <TimePicker value={value} onChange={setValue} ariaLabel="起始时间" />
  }
  const host = mount(<Field />), trigger = host.querySelector<HTMLElement>('[aria-label="起始时间"]')!
  expect(host.querySelector('input[type=time]')).toBeNull()
  act(() => trigger.click())
  const wheel = (label: string, deltaY: number) => {
    const column = document.querySelector(`[role=dialog] [role=listbox][aria-label="${label}"]`)!
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY })
    act(() => { column.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
  }
  wheel('时', 100); wheel('分', -100)
  expect(trigger.textContent).toBe('00:59')
})

it.each(['客厅铺上了地毯', '你的房屋被重新装修了：客厅铺上了地毯'])('previews the actual diff with exactly one introductory sentence: %s', async diffSummary => {
  const draft = starterOneBedroom()
  const api = createHouseApiClient({ fetch: async () => Response.json({ ok: true, blockingErrors: [], warnings: [],
    affectedScheduleSlots: [], willImmediatelyEnterDnd: false, diffSummary, l1StaticPromptPreview: '一间小屋' }) })
  function Preview() {
    const flow = usePublishFlow({ api, publicationBase: [1, () => {}], publishedBlueprint: draft, dispatch: () => {},
      getDraft: () => draft, onFit: () => {}, onBlockingErrors: () => {}, onPublished: () => {}, onNotify: () => {} })
    return <><button onClick={() => flow.startPublish(draft)}>预览</button>{flow.ui}</>
  }
  const host = mount(<Preview />)
  await act(async () => host.querySelector('button')!.click())
  const dialog = host.querySelector('[role=dialog]')!
  expect(dialog.textContent).toContain('应用后，AI会收到：')
  expect(dialog.querySelector('pre')?.textContent).toBe('你的房屋被重新装修了：客厅铺上了地毯')
  expect(dialog.textContent).toContain('房屋总览文案预览')
})

function mockCanvasCtx() {
  const fills: Array<{ text: string; x: number; y: number; maxW?: number }> = []
  const rects: Array<[number, number, number, number]> = []
  const rotations: number[] = []
  const translates: Array<[number, number]> = []
  let font = '12px sans-serif'
  const ctx = new Proxy({
    get font() { return font },
    set font(v: string) { font = v },
    measureText: (s: string) => {
      const m = /\b(\d+)px\b/.exec(font)
      const px = m ? Number(m[1]) : 12
      return { width: Array.from(s).reduce((sum, ch) => sum + (/[\x00-\x7f]/.test(ch) ? px * 0.6 : px), 0) }
    },
    fillText: (text: string, x: number, y: number, maxW?: number) => { fills.push({ text, x, y, maxW }) },
    rect: (x: number, y: number, w: number, h: number) => { rects.push([x, y, w, h]) },
    rotate: (rad: number) => { rotations.push(rad) },
    translate: (x: number, y: number) => { translates.push([x, y]) },
  }, {
    get: (target, prop) => (prop in target ? Reflect.get(target, prop) : () => {}),
    set: (target, prop, val) => Reflect.set(target, prop, val),
  }) as unknown as CanvasRenderingContext2D
  return { ctx, fills, rects, rotations, translates }
}

it('adapts drawFurnitureLabel for tall narrow boxes while keeping wide/short labels horizontal', () => {
  const narrow = mockCanvasCtx()
  drawFurnitureLabel(narrow.ctx, '挂墙电视', 100, 200, 30, LIGHT_PAPER_TOKENS, { w: 30, h: 120 })
  expect(narrow.rotations).toEqual([])
  expect(narrow.fills.map(f => f.text)).toEqual(['挂', '墙', '电', '视'])
  expect(narrow.fills.every(f => f.x === 100)).toBe(true)
  expect(narrow.fills[0]!.y).toBeLessThan(narrow.fills[1]!.y)

  const ascii = mockCanvasCtx()
  drawFurnitureLabel(ascii.ctx, 'SonyTV', 50, 80, 30, LIGHT_PAPER_TOKENS, { w: 30, h: 120 })
  expect(ascii.rotations).toEqual([-Math.PI / 2])
  expect(ascii.translates).toContainEqual([50, 80])
  expect(ascii.fills).toEqual([{ text: 'SonyTV', x: 0, y: 0, maxW: 120 * 0.92 }])

  const shortVertical = mockCanvasCtx()
  drawFurnitureLabel(shortVertical.ctx, '马桶', 40, 80, 46, LIGHT_PAPER_TOKENS, { w: 46, h: 92 })
  expect(shortVertical.rotations).toEqual([])
  expect(shortVertical.fills).toEqual([{ text: '马桶', x: 40, y: 80, maxW: undefined }])

  const framed = mockCanvasCtx()
  withFurnitureFrame(framed.ctx, {
    x: 10, y: 20, cellPx: 30, baseW: 4, baseH: 1, rotation: 90, tokens: LIGHT_PAPER_TOKENS, label: '挂墙电视',
  }, () => {})
  expect(framed.fills.map(f => f.text)).toEqual(['挂', '墙', '电', '视'])
  expect(framed.fills.every(f => f.x === 25)).toBe(true)
})

it.each([false, true])('画布保留组名与独立表面物件标签，吸收的配件不重复标注（选中：%s）', selected => {
  vi.stubGlobal('Path2D', class { rect() {} })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const seed = room('r_main', '起居室', 0, 0), cells = rectangle(16, 14)
  const surface = (id: string, catalogId: string, parentId: string, localX = 0): Entity => ({
    id, catalogId, parentId, localX, localY: 0, rotation: 0, name: getFurniture(catalogId)!.defaultName,
  })
  const { floors: [floor] } = fixture([{ seed, cells }], [], [
    floorItem('counter_a', 'kitchen_counter', seed.id, 2, 3), floorItem('counter_b', 'kitchen_counter', seed.id, 4, 3),
    floorItem('desk', 'desk_wood', seed.id, 4, 6), floorItem('chair', 'chair_desk', seed.id, 4, 7),
    floorItem('solo_desk', 'desk_wood', seed.id, 9, 6),
    surface('stove', 'gas_stove', 'counter_a'), surface('coffee', 'coffee_machine', 'counter_b'),
    surface('laptop', 'laptop', 'desk'), surface('vase', 'vase_flower', 'desk', 1),
    { ...surface('solo_laptop', 'laptop', 'solo_desk'), name: '备用笔记本电脑' },
    surface('lamp', 'table_lamp', 'solo_desk', 1),
  ])
  const { ctx, fills } = mockCanvasCtx()
  renderFloorplan(ctx, {
    mode: 'edit', tokens: LIGHT_PAPER_TOKENS, floor, rooms: buildFloorplanRooms(floor, { [seed.id]: cells }),
    viewport: { scale: 36, offset: { x: 20, y: 20 } }, width: 640, height: 560, cornerMarks: false,
    selectedIds: selected ? new Set(['stove', 'laptop']) : undefined,
  })

  const labels = fills.map(f => f.text)
  expect(labels).not.toContain('煤气灶')
  expect(labels).not.toContain('笔记本电脑')
  expect(labels).toEqual(expect.arrayContaining([
    '带煤气灶的成组橱柜台面', '带笔记本电脑、办公椅的书桌', '胶囊咖啡机', '带花花瓶', '台灯', '备用笔记本电脑',
  ]))
})

it('keeps top-right 1m square in l3-export and renders inset-aware compact corner marks in live/edit', () => {
  vi.stubGlobal('Path2D', class { rect() {} })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const bp = starterOneBedroom()
  const floor = bp.floors[0]
  const rooms = buildFloorplanRooms(floor, floodFillRooms(floor).roomCells)

  const l3 = mockCanvasCtx()
  renderFloorplan(l3.ctx, {
    mode: 'l3-export', tokens: L3_PRINT_TOKENS, floor, rooms,
    viewport: { scale: 24, offset: { x: 40, y: 40 } }, width: 600, height: 500,
    cornerInset: { top: 60, left: 296, right: 352 },
  })
  expect(l3.rects).toContainEqual([600 - 16 - 48 + 0.5, 16 + 14 + 0.5, 48, 48])
  expect(l3.fills.some(f => f.text === '1m' && f.x === 600 - 16)).toBe(true)

  const editDefault = mockCanvasCtx()
  renderFloorplan(editDefault.ctx, {
    mode: 'edit', tokens: LIGHT_PAPER_TOKENS, floor, rooms,
    viewport: { scale: 46, offset: { x: 40, y: 90 } }, width: 1440, height: 900,
    cornerInset: { top: 60, left: 296, right: 352 },
  })
  const north = editDefault.fills.find(f => f.text === '北')!
  const scale = editDefault.fills.find(f => f.text === '1m')!
  expect(north.x).toBeGreaterThanOrEqual(296)
  expect(north.y).toBeGreaterThanOrEqual(60)
  expect(north.y).toBeLessThanOrEqual(82)
  expect(scale.x + 46).toBeLessThanOrEqual(1440 - 352)

  const downgraded = mockCanvasCtx()
  renderFloorplan(downgraded.ctx, {
    mode: 'edit', tokens: LIGHT_PAPER_TOKENS, floor, rooms,
    viewport: { scale: 46, offset: { x: 40, y: 90 } }, width: 768, height: 700,
    cornerInset: { top: 60, left: 296, right: 352 },
  })
  expect(downgraded.fills.some(f => f.text === '0.5m')).toBe(true)

  const skipped = mockCanvasCtx()
  renderFloorplan(skipped.ctx, {
    mode: 'live', tokens: LIGHT_PAPER_TOKENS, floor, rooms,
    viewport: { scale: 46, offset: { x: 40, y: 90 } }, width: 700, height: 700,
    cornerInset: { top: 60, left: 296, right: 352 },
  })
  expect(skipped.fills.some(f => f.text === '北' || f.text === '1m' || f.text === '0.5m')).toBe(false)
})

it('wires dynamic cornerInset from EditView drawers/panels and LiveView rail fold state', () => {
  vi.stubGlobal('Path2D', class { rect() {} })
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (entries: unknown[]) => void) {}
    observe(el: HTMLElement) {
      Object.defineProperties(el, { clientWidth: { value: 1440 }, clientHeight: { value: 900 } })
      this.cb([{ target: el }])
    }
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const mock = mockCanvasCtx()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mock.ctx)
  onTestFinished(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  const spy = vi.spyOn(floorplanRenderer, 'renderFloorplan')
  const lastInset = () => spy.mock.lastCall?.[1].cornerInset
  const store = createEditorStore(starterOneBedroom())
  onTestFinished(() => store.dispose())
  const host = mount(<EditView api={createHouseApiClient()} store={store} publishedBlueprint={null}
    publicationBase={[0, vi.fn()]} onExit={vi.fn()} onNotify={vi.fn()} />)
  const lastNorthX = () => mock.fills.filter(f => f.text === '北').at(-1)!.x
  expect(lastNorthX()).toBeLessThan(60)
  expect(lastInset()).toEqual({ top: 60, left: 20, right: 20 })

  act(() => { [...host.querySelectorAll('button')].find(b => b.title === '家具 (4)')!.click() })
  expect(lastNorthX()).toBeGreaterThanOrEqual(296)
  expect(lastInset()).toEqual({ top: 60, left: 296, right: 20 })

  act(() => { [...host.querySelectorAll('button')].find(b => b.textContent?.includes('无问题'))!.click() })
  expect(lastInset()).toEqual({ top: 60, left: 296, right: 352 })

  act(() => { store.dispatch({ type: 'select', selection: { type: 'room', id: 'r_14' } }) })
  expect(lastInset()).toEqual({ top: 60, left: 296, right: 312 })

  act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === '收起图鉴')!.click() })
  expect(lastNorthX()).toBeLessThan(60)
  expect(lastInset()).toEqual({ top: 60, left: 20, right: 312 })

  act(() => { [...host.querySelectorAll('button')].find(b => b.title === '涂装 (3)')!.click() })
  expect(lastNorthX()).toBeGreaterThanOrEqual(296)
})

it('wires dynamic cornerInset from LiveView rail fold and mobile viewport state', () => {
  vi.stubGlobal('Path2D', class { rect() {} })
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (entries: unknown[]) => void) {}
    observe(el: HTMLElement) {
      Object.defineProperties(el, { clientWidth: { value: 1440 }, clientHeight: { value: 900 } })
      this.cb([{ target: el }])
    }
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const mock = mockCanvasCtx()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mock.ctx)
  const spy = vi.spyOn(floorplanRenderer, 'renderFloorplan')
  const lastInset = () => spy.mock.lastCall?.[1].cornerInset
  onTestFinished(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  const data = newHouseData({ enabled: true })
  publishBlueprint(data, { blueprint: starterOneBedroom(), expectedPublishedRevision: 0 }, Date.now(), () => {})
  const bootstrap = blueprintBootstrap(data)
  const liveHost = mount(<LiveView data={bootstrap} isMobile={false} exportingL3={false}
    onEnterEdit={vi.fn()} onOpenL1={vi.fn()} onExportL3={vi.fn()} onExportJson={vi.fn()} />)
  expect(lastInset()).toEqual({ top: 60, left: 20, right: 344 })
  act(() => [...liveHost.querySelectorAll('button')].find(b => b.textContent === '收起')!.click())
  expect(lastInset()).toEqual({ top: 60, left: 20, right: 128 })
  const pill = liveHost.querySelector<HTMLButtonElement>('[aria-label="展开实况栏"]')!
  expect(pill.textContent).toBe(`正在${bootstrap.worldState!.agent.currentActivity || '发呆'}`)
  expect(pill.title).toBe('点击展开实况栏')
  expect(pill.style.fontSize).toBe('calc(var(--text-sm) * 2)')
  expect(pill.style.fontWeight).toBe('700')
  act(() => pill.click())
  expect(lastInset()).toEqual({ top: 60, left: 20, right: 344 })
})

it('wires mobile cornerInset in LiveView', () => {
  vi.stubGlobal('Path2D', class { rect() {} })
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (entries: unknown[]) => void) {}
    observe(el: HTMLElement) {
      Object.defineProperties(el, { clientWidth: { value: 390 }, clientHeight: { value: 844 } })
      this.cb([{ target: el }])
    }
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const mock = mockCanvasCtx()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mock.ctx)
  const spy = vi.spyOn(floorplanRenderer, 'renderFloorplan')
  onTestFinished(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  const data = newHouseData({ enabled: true })
  publishBlueprint(data, { blueprint: starterOneBedroom(), expectedPublishedRevision: 0 }, Date.now(), () => {})
  mount(<LiveView data={blueprintBootstrap(data)} isMobile exportingL3={false}
    onEnterEdit={vi.fn()} onOpenL1={vi.fn()} onExportL3={vi.fn()} onExportJson={vi.fn()} />)
  expect(spy.mock.lastCall?.[1].cornerInset).toEqual({ top: 60, left: 12, right: 12 })
})
