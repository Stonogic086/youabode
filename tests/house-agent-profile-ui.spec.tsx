// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { blueprintBootstrap, publishBlueprint } from '../src/house/core-blueprints.ts'
import { newHouseData } from '../src/house/storage.ts'
import { starterOneBedroom } from '../src/house/templates.ts'
import * as renderer from '../src/house-web/canvas/floorplan-renderer.ts'
import { worldToScreen } from '../src/house-web/core/editor-viewport.ts'
import type { SaveAgentProfileRequest } from '../src/house-web/core/http-protocol.ts'
import { LiveView } from '../src/house-web/views/LiveView.tsx'

function mountLive() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('Path2D', class { rect() {} })
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (entries: unknown[]) => void) {}
    observe(el: HTMLElement) {
      Object.defineProperties(el, { clientWidth: { value: 1000 }, clientHeight: { value: 700 } })
      this.cb([{ target: el }])
    }
    disconnect() {}
  })
  const ink = { fillText: vi.fn(), strokeText: vi.fn(), clip: vi.fn(), drawImage: vi.fn(),
    measureText: (s: string) => ({ width: Array.from(s).length * 12 }) }
  const ctx = new Proxy(ink, { get: (o, k) => k in o ? Reflect.get(o, k) : () => {} }) as unknown as CanvasRenderingContext2D
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  const render = vi.spyOn(renderer, 'renderFloorplan')
  const model = newHouseData({ enabled: true })
  publishBlueprint(model, { blueprint: starterOneBedroom(), expectedPublishedRevision: 0 }, Date.now(), () => {})
  const data = blueprintBootstrap(model)
  Object.assign(data.worldState!.agent, { currentAnchorId: 'bed_double_1', currentActivity: '看书' })
  const save = vi.fn<(request: SaveAgentProfileRequest) => Promise<void>>().mockResolvedValue(undefined)
  function Harness() {
    const [meta, setMeta] = useState(data.hostMeta)
    return <LiveView data={{ ...data, hostMeta: meta }} isMobile={false} exportingL3={false}
      onEnterEdit={vi.fn()} onExportJson={vi.fn()} onExportL3={vi.fn()} onOpenL1={vi.fn()} onSaveAgentProfile={async req => {
        await save(req)
        setMeta({ ...meta, agentName: req.agentName!, avatarUrl: req.avatarUrl ?? undefined })
      }} />
  }
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
  act(() => root.render(<Harness />))
  const canvas = host.querySelector('canvas')!
  canvas.setPointerCapture = vi.fn()
  const scene = () => render.mock.lastCall![1]
  function pointer(type: string, dx = 0, dy = 0) {
    const { agent, viewport } = scene(), p = worldToScreen(agent!.at, viewport)
    act(() => { canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', pointerId: 1,
      clientX: p.x + dx, clientY: p.y + dy })) })
  }
  const tap = (dx = 0, dy = 0) => { pointer('pointerdown', dx, dy); pointer('pointerup', dx, dy) }
  const dialog = () => host.querySelector<HTMLElement>('[role=dialog][aria-label="人格资料"]')
  const button = (label: string) => [...dialog()!.querySelectorAll('button')].find(b => b.textContent === label)!
  const click = async (label: string) => { await act(async () => button(label).click()) }
  function typeName(value: string) {
    const field = dialog()!.querySelector('input[type=text]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  return { ink, canvas, scene, pointer, tap, dialog, button, click, typeName, save }
}

it('prioritizes the agent over furniture; ring, bubble and name hit areas follow screen-space geometry, not drag/cancel', async () => {
  const { canvas, pointer, tap, dialog, click, scene } = mountLive()
  const r = () => renderer.agentHitRadius(scene().viewport.scale)
  expect([10, 24, 96].map(renderer.agentHitRadius)).toEqual([10, 24 * 0.55, 17])
  pointer('pointermove', r() + 5)
  expect(canvas.style.cursor).toBe('pointer')
  pointer('pointerdown'); pointer('pointercancel')
  expect(dialog()).toBeNull()
  pointer('pointerdown'); pointer('pointermove', 16); pointer('pointerup')
  expect(dialog()).toBeNull()
  for (const [dx, dy] of [[r() + 5, 0], [0, -r() - 20], [0, r() + 11]]) {
    tap(dx, dy); expect(dialog()).toBeTruthy(); await click('取消')
  }
  tap(); tap(160, 160)
  expect(dialog()).toBeNull()
})

it('validates Unicode code points, retains failed drafts, and paints the saved name, initial and halo', async () => {
  const { ink, scene, tap, dialog, button, click, typeName, save } = mountLive()
  tap(); expect(dialog()!.querySelector('input[type=text]')).toHaveProperty('value', '肥鱼')
  typeName('🐳一二三四五'); expect(button('保存').disabled).toBe(true)
  expect(dialog()!.textContent).toContain('6/5'); expect(dialog()!.textContent).toContain('最多 5 字')
  typeName('🐳一二三四'); expect(button('保存').disabled).toBe(false)
  save.mockRejectedValueOnce(new Error('保存暂时失败'))
  await click('保存'); expect(dialog()!.querySelector('[role=alert]')?.textContent).toBe('保存暂时失败')
  await click('保存'); expect(dialog()).toBeNull()
  expect(save).toHaveBeenLastCalledWith({ agentName: '🐳一二三四', avatarUrl: null })
  const { agent, viewport } = scene(), { x, y } = worldToScreen(agent!.at, viewport)
  expect(ink.fillText).toHaveBeenCalledWith('🐳', x, y + 0.5)
  expect(ink.strokeText).toHaveBeenCalledWith('🐳一二三四', x, y + renderer.agentHitRadius(viewport.scale) + 11)
  tap(); typeName('  '); await click('保存'); expect(scene().agent?.name).toBe('肥鱼')
})

it('rejects unsupported files, crops the image centrally to 160px, previews and saves it, then restores the default', async () => {
  const { ink, tap, dialog, click, scene, save } = mountLive()
  const encoded = 'data:image/webp;base64,AAAA'
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(encoded)
  const blob = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:portrait')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.stubGlobal('Image', class {
    naturalWidth = 480; naturalHeight = 240
    onload?: () => void
    set src(_value: string) { queueMicrotask(() => this.onload?.()) }
    async decode() {}
  })
  tap()
  const fileInput = dialog()!.querySelector<HTMLInputElement>('input[type=file]')!
  const choose = async (type: string) => {
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [new File(['pixels'], 'portrait', { type })] })
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })) })
  }
  await choose('image/svg+xml')
  expect(dialog()!.querySelector('[role=alert]')?.textContent).toContain('请选择 PNG')
  expect(blob).not.toHaveBeenCalled()
  await choose('image/jpeg')
  expect(ink.drawImage).toHaveBeenCalledWith(expect.anything(), 120, 0, 240, 240, 0, 0, 160, 160)
  expect(encode.mock.contexts[0]).toMatchObject({ width: 160, height: 160 })
  expect(revoke).toHaveBeenCalledWith('blob:portrait')
  expect(dialog()!.querySelector('img')?.getAttribute('src')).toBe(encoded)
  await click('保存'); expect(save).toHaveBeenLastCalledWith({ agentName: '肥鱼', avatarUrl: encoded })
  expect(scene().agent?.avatar).toBeTruthy(); expect(ink.clip).toHaveBeenCalled()
  tap(); await click('恢复默认头像'); expect(dialog()!.querySelector('img')).toBeNull()
  await click('保存'); expect(save).toHaveBeenLastCalledWith({ agentName: '肥鱼', avatarUrl: null })
  expect(scene().agent?.avatar).toBeNull()
})
