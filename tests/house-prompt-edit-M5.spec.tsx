// @vitest-environment jsdom
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act, type ReactNode } from 'react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { HouseCore } from '../src/house/core.ts'
import { blueprintBootstrap, publishBlueprint, putBakedPrompts } from '../src/house/core-blueprints.ts'
import { HouseHttpServer } from '../src/house/http-server.ts'
import { newHouseData } from '../src/house/storage.ts'
import { parseImportedBlueprint, starterOneBedroom } from '../src/house/templates.ts'
import type { BakedHouse } from '../src/house/types.ts'
import { DEFAULT_GRID_PIXELS } from '../src/house-web/core/editor-viewport.ts'
import { HOUSE_API_ROUTES, type SaveBakedPromptsRequest } from '../src/house-web/core/http-protocol.ts'
import '../src/house-web/main.tsx'

const entry = vi.hoisted(() => ({ render: vi.fn<(element: ReactNode) => void>() }))
vi.mock('react-dom/client', () => ({ createRoot: () => entry }))
const { createRoot } = await vi.importActual<typeof import('react-dom/client')>('react-dom/client')
const now = new Date(2026, 0, 1, 12).getTime()
const room = { kind: 'roomView', roomId: 'r_bedroom', entryKey: 'from_op_11' } as const
const furniture = { kind: 'furnitureView', anchorId: 'bed_double_1' } as const
const path = '/api/house/baked-prompts'
const l1Text = '【自定义总览】\n窗外有树。\n\n屋里很安静。'
const roomText = '【进门】\n抬头看见窗边的绿叶。'
const furnitureText = '【床边】\n被子叠好了。'

async function service() {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-prompt-m5-'))
  const options = { dataDir, now: () => now }
  const core = new HouseCore(options)
  const server = new HouseHttpServer(core, { staticDir: join(dataDir, 'static') })
  onTestFinished(async () => {
    await server.stop()
    await core.stop()
    await rm(dataDir, { recursive: true, force: true })
  })
  await core.start()
  await server.start({ ...core.getConfig().webUi, port: 0 })
  const origin = `http://127.0.0.1:${server.address()!.port}`
  const put = (body: SaveBakedPromptsRequest) => fetch(`${origin}${path}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  })
  const publish = () => core.publish({ blueprint: starterOneBedroom(), expectedPublishedRevision: 0 })
  return { core, server, dataDir, options, origin, put, publish }
}

it('saves all three HTTP edits only in baked data, streams them, and serves them to moves before and after restart', async () => {
  const { core, server, options, dataDir, origin, publish, put } = await service()
  const { blueprint } = await publish()
  const original = (await core.bootstrap()).bakedHouse!
  expect(original.l1StaticPrompt.startsWith('【你住在这样一间房子里】')).toBe(true)
  expect(original.l1StaticPrompt).not.toContain('【房屋总览：')
  const blueprintPath = join(dataDir, 'blueprint.json')
  const initialBytes = await readFile(blueprintPath, 'utf8')
  const initialStat = await stat(blueprintPath, { bigint: true })
  const stream = await fetch(`${origin}${HOUSE_API_ROUTES.events.path}`, { signal: AbortSignal.timeout(4500) })
  const responses: BakedHouse[] = []
  for (const body of [
    { kind: 'l1', text: '  【自定义总览】\r\n窗外有树。\r\r屋里\u0001很安\u200b静。 ' },
    { ...room, text: roomText }, { ...furniture, text: furnitureText },
  ] satisfies SaveBakedPromptsRequest[]) {
    const res = await put(body)
    expect(res.status).toBe(200)
    responses.push((await res.json()).bakedHouse)
  }
  await server.stop()
  const frames = (await stream.text()).split('\n\n').filter(frame => frame.startsWith('event:'))
  expect(frames.map(frame => frame.split('\n')[0])).toEqual(Array(3).fill('event: baked.updated'))
  expect(frames.map(frame => JSON.parse(frame.split('\ndata: ')[1]!))).toEqual(responses.map(bakedHouse => ({ bakedHouse })))
  const expected: BakedHouse = { ...original, l1StaticPrompt: l1Text,
    roomViews: { ...original.roomViews, [room.roomId]: { ...original.roomViews[room.roomId], [room.entryKey]: roomText } },
    furnitureViews: { ...original.furnitureViews, [furniture.anchorId]: furnitureText },
    promptOverrides: { l1StaticPrompt: l1Text, roomViews: { [room.roomId]: { [room.entryKey]: roomText } },
      furnitureViews: { [furniture.anchorId]: furnitureText } },
  }
  expect(responses.at(-1)).toEqual(expected)
  expect(JSON.parse(await readFile(join(dataDir, 'baked_house.json'), 'utf8'))).toEqual(expected)
  expect(await readFile(blueprintPath, 'utf8')).toBe(initialBytes)
  expect(await stat(blueprintPath, { bigint: true })).toMatchObject({ ino: initialStat.ino, mtimeNs: initialStat.mtimeNs })
  async function checkRuntime(runtime: HouseCore) {
    expect(await runtime.bootstrap()).toMatchObject({ publishedBlueprint: blueprint, bakedHouse: expected })
    expect(runtime.getL1StaticPrompt()).toBe(l1Text)
    await runtime.positionMove('reader', 1, { room: '客厅', activity: '散步' })
    expect(await runtime.positionMove('reader', 2, { room: '卧室', activity: '进屋' })).toMatchObject({ ok: true, feedbackText: roomText })
    expect(await runtime.positionMove('reader', 3, { anchor: '双人床', activity: '看书' })).toMatchObject({ ok: true, feedbackText: furnitureText })
  }
  await checkRuntime(core)
  await core.stop()
  const restarted = new HouseCore(options)
  try { await restarted.start(); await checkRuntime(restarted) } finally { await restarted.stop() }
})

it('rejects absent publication, invalid targets, empty and oversized text, and counts Unicode code points at the limits', async () => {
  const { put, publish, dataDir } = await service()
  async function rejects(body: SaveBakedPromptsRequest, code: string) {
    const res = await put(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code })
  }
  await rejects({ kind: 'l1', text: l1Text }, 'no_published_blueprint')
  await publish()
  const disk = () => readFile(join(dataDir, 'baked_house.json'), 'utf8')
  const before = await disk()
  const limits = [[{ kind: 'l1' }, 4000], [room, 2000], [furniture, 2000]] as const
  for (const [target, max] of limits) {
    for (const text of [' \n\u200B ', '🌿'.repeat(max + 1)]) await rejects({ ...target, text }, 'invalid_prompt_text')
  }
  for (const id of ['missing', 'constructor']) {
    await rejects({ ...room, roomId: id, text: roomText }, 'invalid_prompt_target')
    await rejects({ ...room, entryKey: id, text: roomText }, 'invalid_prompt_target')
    await rejects({ ...furniture, anchorId: id, text: furnitureText }, 'invalid_prompt_target')
  }
  expect(await disk()).toBe(before)
  for (const [target, max] of limits) {
    expect((await put({ ...target, text: '🌿'.repeat(max) })).status).toBe(200)
  }
})

async function mountLive() {
  const data = newHouseData({ enabled: true })
  publishBlueprint(data, { blueprint: starterOneBedroom(), expectedPublishedRevision: 0 }, now, () => {})
  let events: EventTarget | undefined
  vi.stubGlobal('EventSource', class extends EventTarget { constructor() { super(); events = this } close() {} })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const writes: SaveBakedPromptsRequest[] = []
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    if (url === HOUSE_API_ROUTES.bootstrap.path) return Response.json(blueprintBootstrap(data))
    if (url === path && init?.method === 'PUT') {
      const request = JSON.parse(String(init.body)) as SaveBakedPromptsRequest
      writes.push(request)
      return Response.json(putBakedPrompts(data, request))
    }
    throw new Error(`Unexpected ${init?.method} ${url}`)
  })
  vi.stubGlobal('fetch', transport)
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  onTestFinished(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals() })
  await act(async () => root.render(entry.render.mock.calls[0]![0]))
  return { data, writes, transport, events: events! }
}

afterEach(() => vi.restoreAllMocks())
const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)
async function click(label: string) {
  expect(button(label), label).toBeDefined()
  await act(async () => button(label)!.click())
}
const pre = () => document.querySelector('pre')?.textContent
async function typeDraft(label: string, value: string) {
  const textarea = document.querySelector(`textarea[aria-label="${label}"]`)
  expect(textarea, label).toBeTruthy()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value)
    textarea!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function tapCell(x: number, y: number) {
  const canvas = document.querySelector('canvas')!
  canvas.setPointerCapture = vi.fn()
  // Without layout jsdom keeps LiveView's initial camera offset and grid scale.
  act(() => {
    for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, pointerType: 'mouse', bubbles: true,
      clientX: 40 + (x + 0.5) * DEFAULT_GRID_PIXELS, clientY: 40 + (y + 0.5) * DEFAULT_GRID_PIXELS,
    }))
  })
}

it('edits and cancels each live view, sends its target through the API and downloads reimportable JSON with all edits', async () => {
  const { data, writes } = await mountLive()
  async function edit(label: string, request: SaveBakedPromptsRequest) {
    expect(button('复制全文')).toBeUndefined()
    expect(button('一键复制')).toBeUndefined()
    const original = pre(), count = writes.length
    expect(original).toBeTruthy()
    await click('编辑'); await typeDraft(label, '丢弃的草稿'); await click('取消')
    expect(pre()).toBe(original)
    expect(writes).toHaveLength(count)
    await click('编辑')
    expect(document.querySelector('textarea')?.value).toBe(original)
    await typeDraft(label, request.text); await click('保存')
    expect(writes.slice(count)).toEqual([request])
    expect(pre()).toBe(request.text)
  }
  await click('查看房屋总览文案')
  await edit('房屋总览文案', { kind: 'l1', text: l1Text })
  await click('关闭')
  tapCell(14, 7)
  await edit('房间入口视角', { ...room, text: roomText })
  tapCell(16, 4)
  await edit('家具局部视角', { ...furniture, text: furnitureText })
  const blob = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export')
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await click('导出 JSON')
  expect(download).toHaveBeenCalledOnce()
  const payload = JSON.parse(await (blob.mock.calls[0]![0] as Blob).text())
  expect(payload.bakedPrompts).toEqual({ l1StaticPrompt: l1Text, roomViews: data.baked!.roomViews,
    furnitureViews: data.baked!.furnitureViews, promptOverrides: data.baked!.promptOverrides })
  expect(parseImportedBlueprint(payload)).toEqual({ ...data.blueprint, revision: 0 })
})

it('retains a failed draft, resets it when the view target changes and receives another tab’s saved text', async () => {
  const { transport, events, data } = await mountLive()
  await click('查看房屋总览文案'); await click('编辑'); await typeDraft('房屋总览文案', l1Text)
  transport.mockResolvedValueOnce(Response.json({ message: '保存暂时失败' }, { status: 503 }))
  await click('保存')
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('保存暂时失败')
  expect(document.querySelector('textarea')?.value).toBe(l1Text)
  await click('取消')
  const bakedHouse = { ...data.baked!, l1StaticPrompt: '来自另一标签页' }
  await act(async () => events.dispatchEvent(new MessageEvent('baked.updated', { data: JSON.stringify({ bakedHouse }) })))
  expect(pre()).toBe(bakedHouse.l1StaticPrompt)
  await click('关闭')
  tapCell(12, 13); await click('编辑'); await typeDraft('房间入口视角', '未保存的入口草稿')
  if (!Element.prototype.scrollIntoView) {
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => {} })
    onTestFinished(() => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView') })
  }
  await click('入口视角')
  const option = document.querySelector<HTMLButtonElement>('[role=option][aria-selected=false]')!
  expect(option).toBeTruthy()
  await act(async () => option.click())
  expect(document.querySelector('textarea')).toBeNull()
  await click('编辑'); await typeDraft('房间入口视角', '未保存的房间草稿')
  tapCell(14, 7)
  expect(document.querySelector('textarea')).toBeNull()
  expect(pre()).toBe(data.baked!.roomViews[room.roomId]![room.entryKey])
  tapCell(16, 4); await click('编辑'); await typeDraft('家具局部视角', '未保存的家具草稿')
  tapCell(9, 12)
  expect(document.querySelector('textarea')).toBeNull()
  expect(pre()).toBe(data.baked!.furnitureViews.sofa_3seat_1)
})

it('disables L2 actions while saving and isolates a late failure from the next furniture draft', async () => {
  const { transport } = await mountLive()
  tapCell(16, 4); await click('编辑'); await typeDraft('家具局部视角', furnitureText)
  let finish!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await click('保存')
  expect(button('保存中…')?.disabled).toBe(true)
  expect(button('取消')?.disabled).toBe(true)
  tapCell(9, 12); await click('编辑'); await typeDraft('家具局部视角', '沙发草稿')
  await act(async () => finish(Response.json({ message: '床边文案写入失败' }, { status: 503 })))
  expect(document.querySelector('textarea')?.value).toBe('沙发草稿')
  expect(document.body.textContent).not.toContain('床边文案写入失败')
  expect(button('保存')?.disabled).toBe(false)
})
