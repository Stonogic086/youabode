// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { blueprintBootstrap, blueprintDraft, preparePublication, publishBlueprint, putSchedule } from '../src/house/core-blueprints.ts'
import { normalizeBlueprintCoords } from '../src/house/geometry.ts'
import { computeLiveAgentPoint } from '../src/house-web/views/LiveDebugPopover.tsx'
import { newHouseData } from '../src/house/storage.ts'
import { starterOneBedroom } from '../src/house/templates.ts'
import { createHouseApiClient, HOUSE_API_ROUTES as routes } from '../src/house-web/core/api-client.ts'
import { houseViewportFetch } from '../src/house-web/app/viewport.ts'

import * as editorViewport from '../src/house-web/core/editor-viewport.ts'
import '../src/house-web/main.tsx'

// Capture the entry's element once, then mount it into a fresh real React root per scenario.
const entry = vi.hoisted(() => ({ render: vi.fn<(element: ReactNode) => void>() }))
vi.mock('react-dom/client', () => ({ createRoot: () => entry }))
const client = await vi.importActual<typeof import('react-dom/client')>('react-dom/client')
let root: Root | undefined

function viewport(initialWidth: number) {
  let width = initialWidth
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      const [, direction, number] = /\((min|max)-width: (\d+)px\)/.exec(query)!
      return direction === 'min' ? width >= Number(number) : width <= Number(number)
    },
    addEventListener: (_: string, handler: () => void) => listeners.add(handler),
    removeEventListener: (_: string, handler: () => void) => listeners.delete(handler),
  }))
  return { listeners, resize: (next: number) => act(() => { width = next; for (const listener of listeners) listener() }) }
}

async function mount(width: number, published = true, configure?: (data: ReturnType<typeof newHouseData>) => void) {
  const media = viewport(width)
  const now = Date.now(), blueprint = starterOneBedroom()
  const data = newHouseData({ enabled: true })
  if (published) publishBlueprint(data, { blueprint, expectedPublishedRevision: 0 }, now, () => {})
  else data.draft = blueprint
  configure?.(data)
  let events: EventTarget | undefined
  vi.stubGlobal('EventSource', class extends EventTarget {
    constructor() { super(); events = this }
    close() {}
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === routes.bootstrap.path) return Response.json(blueprintBootstrap(data))
    if (url === routes.getDraft.path && init?.method === 'GET') return Response.json(blueprintDraft(data, now))
    if (url === routes.templates.path) return Response.json({ templates: [] })
    if (url === routes.previewPublish.path) return Response.json(preparePublication(data, JSON.parse(String(init?.body)), now).preview)
    if (url === routes.saveSchedule.path && init?.method === 'PUT') return Response.json(putSchedule(data, JSON.parse(String(init.body)), now, () => {}))
    if (url === routes.verifyPasscode.path) return new Response(null, { status: 204 })
    throw new Error(`Unexpected ${init?.method} ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  document.body.innerHTML = '<div id="root"></div>'
  root = client.createRoot(document.getElementById('root')!)
  await act(async () => { root!.render(entry.render.mock.calls[0]![0]) })
  expect(document.querySelector('[data-house-ready]')).toBeTruthy()
  return { media, fetch, data, events: events! }
}

afterEach(() => {
  act(() => root?.unmount()); root = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const findButton = (name: string) => [...document.querySelectorAll('button')].find(button =>
  button.textContent?.trim() === name || button.getAttribute('aria-label') === name)
async function click(name: string) {
  const button = findButton(name)
  expect(button, name).toBeDefined()
  await act(async () => button!.click())
}
const input = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
async function type(label: string, value: string) {
  const field = input(label)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('starts read-only at phone width even with an existing cold-start draft, then exposes desktop actions at 768', async () => {
  const { media, fetch } = await mount(390, false)
  expect(document.body.textContent).toContain('请在桌面端完成首次建房')
  expect(document.querySelector('input[type=file]')).toBeNull()
  expect(findButton('继续编辑上次未发布的图纸草稿')).toBeUndefined()
  media.resize(768)
  expect(findButton('继续编辑上次未发布的图纸草稿')).toBeDefined()
  expect(input('房屋名称')).toBeNull()
  expect(fetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
  expect(media.listeners.size).toBe(1)
  act(() => root!.unmount()); root = undefined
  expect(media.listeners.size).toBe(0)
})

it('unmounts the editor and its publish modal, preserving dirty history and CAS across mobile navigation and an SSE update', async () => {
  const { media, fetch, data, events } = await mount(1440)
  const original = data.blueprint!.meta.houseName
  await click('装修编辑'); await type('房屋名称', '桌面未保存'); await click('发布并应用')
  expect(findButton('确认发布并应用')).toBeDefined()
  const beforeResize = fetch.mock.calls.length
  media.resize(390)
  expect(input('房屋名称')).toBeNull()
  expect(document.querySelector('[role=dialog]')).toBeNull()
  for (const label of ['装修编辑', '← 返回实况', '保存草稿', '发布并应用', '更多操作']) expect(findButton(label)).toBeUndefined()
  expect(document.body.textContent).toContain(original)
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })) })
  await click('作息安排'); await click('房屋')
  data.blueprint = { ...data.blueprint!, revision: 2 }
  await act(async () => { events.dispatchEvent(new MessageEvent('blueprint.saved', { data: JSON.stringify({ revision: 2 }) })) })
  media.resize(768)
  expect(input('房屋名称')?.value).toBe('桌面未保存')
  expect(document.body.textContent).toContain('有未保存修改')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(fetch.mock.calls.slice(beforeResize).every(([, init]) => init?.method === 'GET')).toBe(true)
  await click('撤销'); expect(input('房屋名称')?.value).toBe(original)
  await click('重做'); await click('发布并应用')
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toMatchObject({ expectedPublishedRevision: 1, blueprint: { meta: { houseName: '桌面未保存' } } })
  expect(media.listeners.size).toBe(1)
})

it('shows published schedule cards, removes an open picker and restores the local schedule draft on desktop', async () => {
  const { media, fetch } = await mount(1024)
  await click('作息安排'); await type('活动名', '桌面稿'); await click('从平面图点选位置')
  expect(document.querySelector('[role=dialog]')).toBeTruthy()
  media.resize(767.5)
  expect(input('活动名')).toBeNull()
  expect(document.body.textContent).not.toContain('桌面稿')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  for (const label of ['＋ 新增时段', '删除此时段', '保存并立即生效']) expect(findButton(label)).toBeUndefined()
  media.resize(768)
  expect(input('活动名')?.value).toBe('桌面稿')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(fetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
})

it('maps a legacy null location to the first room and persists it on explicit desktop save', async () => {
  const { media, data, fetch } = await mount(390, true, house => {
    const baked = house.baked!, rooms = Object.entries(baked.rooms)
    baked.rooms = Object.fromEntries([...rooms.filter(([id]) => id !== baked.mainEntranceRoomId), ...rooms.filter(([id]) => id === baked.mainEntranceRoomId)])
    Object.assign(house.schedule!.slots.find(s => s.slotId === 'slot_default_idle')!, {
      roomId: null, roomName: null, needsReview: true, reviewReason: '原落脚点已删除，已回退至房间空地',
    })
  })
  const baked = data.baked!, [roomId, room] = Object.entries(baked.rooms)[0]!
  const expectedUpdatedAt = data.schedule!.updatedAt
  expect(roomId).not.toBe(baked.mainEntranceRoomId)
  await click('作息安排1')
  expect(document.querySelector('[data-slot-id="slot_default_idle"]')?.textContent).toContain(`${room.name}地板`)
  expect(fetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
  media.resize(1024)
  expect(findButton('目标房间')?.textContent).toContain(room.name)
  expect(findButton('落脚点')?.disabled).toBe(false)
  expect(findButton('落脚点')?.textContent).toContain(`${room.name}地板`)
  await click('从平面图点选位置')
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(`${room.name}地板`)
  expect(document.querySelector('[role=dialog]')?.textContent).not.toContain('跟随入户大门')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(findButton('保存并立即生效')?.disabled).toBe(false)
  await click('保存并立即生效')
  if (findButton('确认保存并生效')) await click('确认保存并生效')
  const request = fetch.mock.calls.find(([url, init]) => url === routes.saveSchedule.path && init?.method === 'PUT')
  expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ expectedUpdatedAt })
  expect(data.schedule!.slots.find(s => s.slotId === 'slot_default_idle')).toMatchObject({
    roomId, roomName: room.name, anchorId: null, anchorName: null, needsReview: true, reviewReason: `原落脚点已删除，已回退至${room.name}地板`,
  })
  expect(findButton('保存并立即生效')?.disabled).toBe(true)
})

it('exports HD floorplan PNG without internal l3 suffix in the download filename', async () => {
  await mount(1440)
  vi.stubGlobal('Path2D', class { rect() {} })
  const ctx = new Proxy({ measureText: () => ({ width: 12 }) }, {
    get: (target, prop) => (prop in target ? Reflect.get(target, prop) : () => {}),
  }) as unknown as CanvasRenderingContext2D
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(ctx)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => cb(new Blob(['png'], { type: 'image/png' })))
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:house-floorplan')
  let downloaded = ''
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloaded = this.download
  })
  await click('导出高清平面图')
  expect(downloaded).toBe('温暖一居室-平面图.png')
  expect(downloaded).not.toContain('-l3')
})

it('adds a floor-anchored slot next to the daily heading and locks DND only while the slot is sleep', async () => {
  const { data } = await mount(1024)
  const roomName = Object.values(data.baked!.rooms)[0]!.name
  // jsdom does not lay out or scroll cards. Keep the actual state update synchronous here.
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  await click('作息安排')
  expect(findButton('＋ 新增时段')?.previousElementSibling?.textContent).toBe('每日时段')
  await click('＋ 新增时段')
  expect(findButton('目标房间')?.textContent).toContain(roomName)
  expect(findButton('目标房间')?.textContent).not.toContain('默认')
  expect(findButton('落脚点')?.disabled).toBe(false)
  expect(document.querySelector('[data-slot-id] [aria-pressed="true"]')?.textContent).toContain(`${roomName}地板`)
  expect(document.querySelector('[aria-label="时段编辑"] select, input[type=time], input[type=checkbox]')).toBeNull()
  const dnd = findButton('免打扰')!
  await click('属于睡眠')
  expect(dnd.getAttribute('aria-checked')).toBe('true')
  expect(dnd.disabled).toBe(true)
  expect(dnd.textContent).toContain('睡眠时段强制开启免打扰')
  await click('属于睡眠')
  expect(dnd.disabled).toBe(false)
  await click('免打扰')
  expect(dnd.getAttribute('aria-checked')).toBe('false')

  const sleep = data.schedule!.slots.find(slot => !slot.deletable)!
  await act(async () => document.querySelector<HTMLButtonElement>(`[data-slot-id="${sleep.slotId}"] button`)!.click())
  const optionScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  try {
    await click('目标房间')
    const selected = document.querySelector<HTMLButtonElement>('[role=option][aria-selected=true]')!
    await act(async () => selected.click())
    expect(findButton('落脚点')?.textContent).toContain(sleep.anchorName!)
  } finally {
    if (optionScroll) Object.defineProperty(Element.prototype, 'scrollIntoView', optionScroll)
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  }
})

it('checks the actual viewport when sending a request, including deferred writes, and permits unlocking', async () => {
  const { media, fetch } = await mount(1440, false)
  const api = createHouseApiClient({ fetch: houseViewportFetch })
  const blueprint = starterOneBedroom(), publish = { blueprint, expectedPublishedRevision: 0 }
  const before = fetch.mock.calls.length
  const delayedImport = Promise.resolve().then(() => api.saveDraft({ blueprint }))
  media.resize(390)
  for (const result of await Promise.allSettled([delayedImport, api.deleteDraft(), api.previewPublish(publish), api.publish(publish), api.saveSchedule({ slots: [] })])) {
    expect(result.status).toBe('rejected')
  }
  expect(fetch.mock.calls).toHaveLength(before)
  await api.verifyPasscode('passcode')
  expect(fetch.mock.calls.at(-1)?.[0]).toBe(routes.verifyPasscode.path)
})

it('saves a phone profile, then replaces the name and clears the avatar on cross-tab config updates', async () => {
  const { data, events, fetch } = await mount(390)
  const canvas = document.querySelector('canvas')!
  canvas.setPointerCapture = vi.fn()
  const at = computeLiveAgentPoint(normalizeBlueprintCoords(data.blueprint!).floors[0], data.baked!, data.world!.agent)
  const { x, y } = editorViewport.worldToScreen(at, { scale: editorViewport.DEFAULT_GRID_PIXELS, offset: { x: 40, y: 40 } })
  const open = () => {
    act(() => {
      for (const kind of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(kind, {
        pointerType: 'touch', pointerId: 1, clientX: x, clientY: y, bubbles: true,
      }))
    })
    return document.querySelector<HTMLElement>('[role=dialog]')!
  }
  expect(open()).toBeTruthy()
  expect(input('显示名称')?.value).toBe('肥鱼')
  await type('显示名称', '金鱼')
  const avatarUrl = 'https://example.test/fish.png'
  fetch.mockResolvedValueOnce(Response.json({ hostMeta: { agentName: '金鱼', avatarUrl, houseModuleEnabled: true } }))
  await click('保存')
  expect(fetch.mock.calls.at(-1)).toMatchObject([routes.saveAgentProfile.path, { method: 'PUT' }])
  expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body)).agentName).toBe('金鱼')
  const saved = open()
  expect(input('显示名称')?.value).toBe('金鱼')
  expect(saved.querySelector('img')?.getAttribute('src')).toBe(avatarUrl)
  await click('取消')
  await act(async () => { events.dispatchEvent(new MessageEvent('config.updated', { data: JSON.stringify({
    houseModuleEnabled: true, hostMeta: { houseModuleEnabled: true, agentName: '小鲸' },
  }) })) })
  const synced = open()
  expect(input('显示名称')?.value).toBe('小鲸')
  expect(synced.querySelector('img')).toBeNull()
})

it('pinches outward and inward around the moving midpoint with multiple pointer events batched into one render', async () => {
  await mount(390)
  const canvas = document.querySelector('canvas')!
  canvas.setPointerCapture = vi.fn()
  const sample = vi.spyOn(editorViewport, 'screenToWorld')
  function pointer(type: string, id: number, x: number, y: number) {
    canvas.dispatchEvent(new PointerEvent(`pointer${type}`, { pointerType: 'touch', pointerId: id, clientX: x, clientY: y, bubbles: true }))
  }
  // A tap resolves its world position through the actual live canvas hit test.
  function measure(x: number, y: number) {
    sample.mockClear()
    act(() => { pointer('down', 3, x, y); pointer('up', 3, x, y) })
    expect(sample).toHaveBeenCalledTimes(1)
    return { scale: sample.mock.calls[0]![1].scale, world: sample.mock.results[0]!.value }
  }
  function pinch(from: [number, number, number], to: [number, number, number]) {
    act(() => {
      pointer('down', 1, from[0], from[2]); pointer('down', 2, from[1], from[2])
      pointer('move', 1, to[0], to[2]); pointer('move', 2, to[1], to[2])
      pointer('up', 1, to[0], to[2]); pointer('up', 2, to[1], to[2])
    })
  }
  const initial = measure(190, 480)
  pinch([155, 225, 480], [135, 275, 460])
  const expanded = measure(205, 460)
  expect(expanded.scale).toBeCloseTo(initial.scale * 2)
  expect(expanded.world.x).toBeCloseTo(initial.world.x)
  expect(expanded.world.y).toBeCloseTo(initial.world.y)
  pinch([135, 275, 460], [155, 225, 480])
  const restored = measure(190, 480)
  expect(restored.scale).toBeCloseTo(initial.scale)
  expect(restored.world.x).toBeCloseTo(initial.world.x)
  expect(restored.world.y).toBeCloseTo(initial.world.y)
})
