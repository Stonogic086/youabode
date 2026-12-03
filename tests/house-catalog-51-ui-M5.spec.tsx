// @vitest-environment jsdom
import { act, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { HOUSE_CATALOG, getFurniture } from '../src/house/catalog.ts'
import { floodFillRooms } from '../src/house/flood-fill.ts'
import { getVisualFootprint } from '../src/house/geometry.ts'
import { createEmptyBlueprint, starterOneBedroom } from '../src/house/templates.ts'
import type { Entity, Floor, Rotation } from '../src/house/types.ts'
import { buildFloorplanRooms, renderFloorplan } from '../src/house-web/canvas/floorplan-renderer.ts'
import { FURNITURE_RENDERERS, renderFurnitureItem } from '../src/house-web/canvas/furniture/registry.ts'
import livingDiningSource from '../src/house-web/canvas/furniture/living-dining.ts?raw'
import studyLifestyleSource from '../src/house-web/canvas/furniture/study-lifestyle.ts?raw'
import { previewEntityPlacement } from '../src/house-web/core/editor-entities.ts'
import { createEditorState, createEditorStore } from '../src/house-web/core/editor-state.ts'
import { CANVAS_THEMES, LIGHT_PAPER_TOKENS } from '../src/house-web/design/theme-tokens.ts'
import { EditPropertyCard } from '../src/house-web/views/EditPropertyCard.tsx'
import { FurnitureCatalogDrawer } from '../src/house-web/views/FurnitureCatalogDrawer.tsx'
import { renderEditScene } from '../src/house-web/views/edit-scene.ts'

const addedIds = `gas_stove cookware_pot cookware_set knife_set sink_kitchen table_lamp flower_bed washing_machine
wall_mirror chair_desk_small gaming_chair gaming_chair_wide books sofa_2seat sofa_chaise coffee_table_small standing_ac
piano piano_big dining_table_round bar_counter bar_stool water_dispenser trash_bin oven_microwave rice_cooker kettle
cutting_board range_hood bed_queen tatami_bed bunk_bed nightstand vanity_table bathtub laundry_basket desk_large
bookshelf_wide desktop_pc laptop book_stack drying_rack lounge_chair balcony_tea_table flower_stand mop_sink
water_heater cat_tree pet_bed wall_clock tea_set speaker alarm_clock`.split(/\s+/)

const noop = () => {}
function canvasRecorder() {
  const fillText = vi.fn<CanvasRenderingContext2D['fillText']>()
  const paint = vi.fn()
  const ctx = {
    fillText, measureText: (text: string) => ({ width: Array.from(text).length * 13 }),
    fill: paint, stroke: paint, fillRect: paint, strokeRect: paint, strokeText: noop,
    save: noop, restore: noop, translate: noop, scale: noop, rotate: noop, setTransform: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, rect: noop, roundRect: noop,
    arc: noop, arcTo: noop, ellipse: noop, bezierCurveTo: noop, quadraticCurveTo: noop,
    clip: noop, setLineDash: noop, clearRect: noop,
  } as unknown as CanvasRenderingContext2D
  return { ctx, fillText, paint }
}

function furniture(catalogId: string, x: number, y: number, rotation: Rotation = 0): Entity {
  return { catalogId, id: `${catalogId}_${x}_${y}`, x, y, rotation, parentId: 'r_14',
    name: getFurniture(catalogId)!.defaultName }
}

function mount(ui: ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })
  act(() => root.render(ui))
  return host
}

afterEach(() => vi.restoreAllMocks())

it('图鉴 82 件与渲染注册一一对应，53 件新增 ID 齐全且标签及显著度合法', () => {
  const ids = Object.keys(HOUSE_CATALOG.furniture)
  expect(ids).toHaveLength(82)
  expect(ids).toEqual(expect.arrayContaining(['custom_object', ...addedIds]))
  expect(Object.keys(FURNITURE_RENDERERS).sort()).toEqual(ids.sort())
  for (const [id, item] of Object.entries(HOUSE_CATALOG.furniture)) {
    for (const tag of item.tags) expect(HOUSE_CATALOG.presetTags, `${id}: ${tag}`).toContain(tag)
  }
  expect(getFurniture('drying_rack')?.salience).toBe(60)
  expect(getFurniture('desktop_pc')?.salience).toBe(50)
})

it.each(['light-paper', 'dark-blueprint', 'l3-print'] as const)('%s 主题下每件注册家具均实际发出绘图调用', theme => {
  const tokens = CANVAS_THEMES[theme]
  for (const [id, entry] of Object.entries(HOUSE_CATALOG.furniture)) {
    const { ctx, paint } = canvasRecorder()
    expect(typeof FURNITURE_RENDERERS[id], id).toBe('function')
    expect(() => renderFurnitureItem(ctx, furniture(id, 0, 0), entry, tokens, { x: 0, y: 0, cellPx: 48 }), id).not.toThrow()
    expect(paint, id).toHaveBeenCalled()
  }
})

it('客餐厅与书房生活渲染器只引用主题颜色', () => {
  expect(livingDiningSource).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|color)\(/i)
  expect(studyLifestyleSource).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|color)\(/i)
})

it.each(Object.values(CANVAS_THEMES))('$id 主题用黑色琴体、独立盖色和细节线绘制两种钢琴', tokens => {
  expect(tokens.furnPianoBody).toBe(tokens.id === 'dark-blueprint' ? '#111827' : '#1c1917')
  expect(new Set([tokens.furnPianoBody, tokens.furnPianoLid, tokens.furnPianoDetail]).size).toBe(3)
  for (const id of ['piano', 'piano_big']) {
    const { ctx } = canvasRecorder()
    const fills: unknown[] = [], strokes: unknown[] = [], keys: unknown[] = []
    ctx.fill = () => { fills.push(ctx.fillStyle) }
    ctx.stroke = () => { strokes.push(ctx.strokeStyle) }
    ctx.fillRect = () => { keys.push(ctx.fillStyle) }
    renderFurnitureItem(ctx, furniture(id, 0, 0), getFurniture(id)!, tokens, { x: 0, y: 0, cellPx: 48 })
    expect(fills[0]).toBe(tokens.furnPianoBody)
    expect(fills).toEqual(expect.arrayContaining([tokens.furnPianoLid, tokens.furnPillow]))
    expect(strokes).toContain(tokens.furnPianoDetail)
    expect(new Set(keys)).toEqual(new Set([tokens.furnPianoBody]))
  }
})

const cellPx = 48
function editLabels(floor: Floor) {
  const { ctx, fillText } = canvasRecorder()
  vi.stubGlobal('Path2D', class { rect() {} })
  try {
    renderFloorplan(ctx, { floor, rooms: buildFloorplanRooms(floor, floodFillRooms(floor).roomCells),
      mode: 'edit', tokens: LIGHT_PAPER_TOKENS, viewport: { scale: cellPx, offset: { x: 0, y: 0 } },
      width: 1000, height: 700, cornerMarks: false })
    return fillText.mock.calls
  } finally {
    vi.unstubAllGlobals()
  }
}

it('编辑画布上的三个相邻橱柜台面只绘一条标签', () => {
  const floor = starterOneBedroom().floors[0]
  floor.entities = [0, 2, 4].map(x => furniture('kitchen_counter', x, 9))
  expect(editLabels(floor).filter(([text]) => text === '成组橱柜台面')).toHaveLength(1)
})

it('编辑画布只绘餐桌椅组标签，移走餐桌后六把餐椅各自恢复标签', () => {
  const floor = starterOneBedroom().floors[0]
  const chairs = [2, 5].flatMap(x => [9, 10, 11].map(y => furniture('chair_dining', x, y)))
  const table = furniture('dining_table', 3, 9)
  floor.entities = [table, ...chairs]
  const texts = editLabels(floor).map(([text]) => text)
  expect(texts.filter(text => text === '带6把餐椅的餐桌')).toHaveLength(1)
  expect(texts).not.toContain('餐桌')
  expect(texts).not.toContain('餐椅')
  floor.entities = [{ ...table, x: 9, y: 9 }, ...chairs]
  const moved = editLabels(floor)
  expect(moved.some(([text]) => text === '带6把餐椅的餐桌')).toBe(false)
  const labels = moved.filter(([text]) => text === '餐椅')
  expect(labels).toHaveLength(chairs.length)
  for (const chair of chairs) {
    expect(labels.some(([, x, y]) => x === (chair.x! + 0.5) * cellPx && y === (chair.y! + 0.5) * cellPx)).toBe(true)
  }
})

it('拖动已有橱柜时旧位置的拼接线与组合标签立即解散', () => {
  const bp = starterOneBedroom()
  const floor = bp.floors[0]
  const counter = furniture('kitchen_counter', 2, 9)
  floor.entities = [furniture('kitchen_counter', 0, 9), counter]
  const state = createEditorState(bp)
  const rooms = buildFloorplanRooms(floor, floodFillRooms(floor).roomCells)
  const canvas = document.createElement('canvas')
  vi.stubGlobal('Path2D', class { rect() {} })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const { ctx, fillText } = canvasRecorder()
  vi.spyOn(canvas, 'getContext').mockReturnValue(ctx)
  let pathLines = 0, greenLines = 0
  ctx.beginPath = () => { pathLines = 0 }
  ctx.lineTo = () => { pathLines++ }
  ctx.stroke = () => { if (ctx.strokeStyle === LIGHT_PAPER_TOKENS.previewOk) greenLines += pathLines }
  const draw = (ghost: Entity | null) => {
    fillText.mockClear()
    greenLines = 0
    renderEditScene(canvas, { width: 1000, height: 700 }, state, rooms, null,
      ghost && { entity: ghost, allowed: true, issues: [], surfaceParentId: null }, null, null,
      state.snap, 'solid_wall', null, null)
    return fillText.mock.calls.map(([text]) => text).filter(text => text.includes('橱柜台面'))
  }
  expect(draw(null)).toEqual(['成组橱柜台面'])
  expect(greenLines).toBeGreaterThan(0)
  expect(draw({ ...counter, x: 5 })).toEqual(['橱柜台面', '橱柜台面'])
  expect(greenLines).toBe(0)
})

it('图鉴搜索八个中文组名均只列出对应成员，各成员显示组名胶囊，且尺寸变体显示各自占地', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvasRecorder().ctx)
  const host = mount(<FurnitureCatalogDrawer open activeCatalogId={null} onClose={noop} onSelectCatalogId={noop}
    onDragStartCatalog={noop} onDragEndCatalog={noop} />)
  const input = host.querySelector<HTMLInputElement>('input[aria-label="搜索家具"]')!
  const groups = {
    橱柜组: ['gas_stove', 'kitchen_counter', 'sink_kitchen'],
    餐桌椅组: ['chair_dining', 'dining_table', 'dining_table_round', 'extensible_table'],
    书桌组: ['chair_desk', 'chair_desk_small', 'desk_large', 'desk_wood', 'desktop_pc', 'gaming_chair', 'gaming_chair_wide', 'laptop'],
    沙发组: ['sofa_2seat', 'sofa_chaise'], 衣柜组: ['wardrobe'], 吧台组: ['bar_counter', 'bar_stool'],
    花圃组: ['flower_bed'], 花架组: ['flower_stand'],
  }
  for (const [label, ids] of Object.entries(groups)) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, label)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const cards = [...host.querySelectorAll<HTMLElement>('[data-catalog-id]')]
    expect(cards.map(card => card.dataset.catalogId).sort(), label).toEqual(ids.sort())
    for (const card of cards) expect(card.querySelector('.hw-badge--ok')?.textContent).toBe(label)
    expect(host.textContent).not.toContain('可拼接')
    if (label === '书桌组') {
      expect(host.querySelector('[data-catalog-id="chair_desk"]')?.textContent).toContain('1.0×0.5m')
      expect(host.querySelector('[data-catalog-id="chair_desk_small"]')?.textContent).toContain('0.5×0.5m')
      expect(host.querySelector('[data-catalog-id="gaming_chair"]')?.textContent).toContain('0.5×0.5m')
      expect(host.querySelector('[data-catalog-id="gaming_chair_wide"]')?.textContent).toContain('1.0×0.5m')
    }
  }
})

it('办公椅与电竞椅双尺寸变体保持 1×1 视觉居中绘制与相同矢量调用', () => {
  expect(getFurniture('chair_desk_small')).toMatchObject({
    defaultName: '办公椅', baseW: 1, baseH: 1, visualW: 1, visualH: 1,
    modularGroup: 'desk', modularRole: 'accessory', measureWord: '把',
  })
  expect(getFurniture('gaming_chair_wide')).toMatchObject({
    defaultName: '电竞椅', baseW: 2, baseH: 1, visualW: 1, visualH: 1,
    modularGroup: 'desk', modularRole: 'accessory', measureWord: '把',
  })
  expect(getVisualFootprint(furniture('chair_desk_small', 0, 0, 0))).toEqual({ w: 1, h: 1, offsetX: 0, offsetY: 0 })
  expect(getVisualFootprint(furniture('gaming_chair_wide', 0, 0, 0))).toEqual({ w: 1, h: 1, offsetX: 0.5, offsetY: 0 })
  expect(getVisualFootprint(furniture('gaming_chair_wide', 0, 0, 90))).toEqual({ w: 1, h: 1, offsetX: 0, offsetY: 0.5 })

  const trace = (id: string, x: number) => {
    const calls: unknown[] = []
    const ctx = new Proxy({}, {
      get: (_, prop) => (...args: unknown[]) => { calls.push([prop, ...args]) },
      set: (_, prop, val) => { calls.push(['set', prop, val]); return true },
    }) as unknown as CanvasRenderingContext2D
    renderFurnitureItem(ctx, furniture(id, 0, 0), getFurniture(id)!, LIGHT_PAPER_TOKENS, { x, y: 0, cellPx: 48 })
    return calls
  }
  expect(trace('chair_desk_small', 0)).toEqual(trace('chair_desk', -24))
  expect(trace('gaming_chair_wide', -24)).toEqual(trace('gaming_chair', 0))
})

it('桌面拼接配件属性卡在同组拼接时显示归属拼接组名称', () => {
  const draft = starterOneBedroom()
  draft.floors[0].entities.push(
    { id: 'desk_1', catalogId: 'desk_wood', name: '书桌', parentId: 'r_bedroom', rotation: 0, x: 10, y: 2 },
    { id: 'chair_1', catalogId: 'chair_desk', name: '办公椅', parentId: 'r_bedroom', rotation: 180, x: 10, y: 3 },
    { id: 'pc_1', catalogId: 'desktop_pc', name: '台式电脑', parentId: 'desk_1', rotation: 0, localX: 0, localY: 0 },
  )
  const store = createEditorStore(draft)
  onTestFinished(() => store.dispose())
  const rooms = buildFloorplanRooms(draft.floors[0], floodFillRooms(draft.floors[0]).roomCells)
  const host = mount(<EditPropertyCard draft={draft} selection={{ type: 'entity', id: 'pc_1' }} rooms={rooms}
    dispatch={store.dispatch} onNotify={noop} onClose={noop} onEraseSelection={noop} />)
  expect(host.textContent).toContain('拼接组：书桌组 · 当前已拼接为「带台式电脑、办公椅的书桌」')
})

it.each(['gas_stove', 'cookware_set', 'sink_kitchen', 'desktop_pc'])('%s 在旋转前后台面的两个格子均贴合，在床头柜上越界', id => {
  const blueprint = createEmptyBlueprint()
  const floor = blueprint.floors[0]
  for (const rotation of [0, 90] as const) {
    const parent = furniture('kitchen_counter', 3, 4, rotation)
    floor.entities = [parent]
    for (const i of [0, 1]) {
      const point = { x: 3.5 + (rotation === 0 ? i : 0), y: 4.5 + (rotation === 90 ? i : 0) }
      expect(previewEntityPlacement(blueprint, id, point), `${rotation}° 格 ${i}`).toMatchObject({
        allowed: true, entity: { parentId: parent.id, localX: 0, localY: 0 },
      })
    }
  }
  floor.entities = [furniture('nightstand', 3, 4)]
  const rejected = previewEntityPlacement(blueprint, id, { x: 3.5, y: 4.5 })
  expect(rejected.allowed).toBe(false)
  expect(rejected.issues.map(issue => issue.code)).toContain('surface_out_of_bounds')
})

it('宠物窝属性卡切换猫、狗并清空，可往返且始终保留自定义原名', () => {
  const draft = starterOneBedroom()
  const pet = { ...furniture('pet_bed', 8, 11), name: '豆豆的小窝' }
  draft.floors[0].entities.push(pet)
  const store = createEditorStore(draft)
  onTestFinished(() => store.dispose())
  const selection = { type: 'entity', id: pet.id } as const
  const rooms = buildFloorplanRooms(draft.floors[0], floodFillRooms(draft.floors[0]).roomCells)
  function Card() {
    const state = useSyncExternalStore(store.subscribe, store.getState)
    return <EditPropertyCard draft={state.draft} selection={selection} rooms={rooms} dispatch={store.dispatch}
      onNotify={noop} onClose={noop} onEraseSelection={noop} />
  }
  const host = mount(<Card />)
  const chip = (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent === label)!
  expect(chip('空窝')?.getAttribute('aria-pressed')).toBe('true')
  for (const [label, variant] of [['带猫', 'cat'], ['带狗', 'dog'], ['带猫', 'cat'], ['空窝', undefined]] as const) {
    act(() => chip(label).click())
    const entity = store.getState().draft.floors[0].entities.find(item => item.id === pet.id)!
    expect(entity.name).toBe(pet.name)
    expect(entity.petVariant).toBe(variant)
    if (!variant) expect(Object.hasOwn(entity, 'petVariant')).toBe(false)
    expect(chip(label).getAttribute('aria-pressed')).toBe('true')
  }
})
