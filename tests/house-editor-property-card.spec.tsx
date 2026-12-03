// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { bakeHouse } from '../src/house/baker.ts'
import { floodFillRooms } from '../src/house/flood-fill.ts'
import { starterOneBedroom } from '../src/house/templates.ts'
import { buildFloorplanRooms } from '../src/house-web/canvas/floorplan-renderer.ts'
import { createEditorStore, type EditorSelection } from '../src/house-web/core/editor-state.ts'
import { EditPropertyCard } from '../src/house-web/views/EditPropertyCard.tsx'

function mount(selection: NonNullable<EditorSelection>, draft = starterOneBedroom()) {
  const store = createEditorStore(draft)
  store.dispatch({ type: 'select', selection })
  const container = document.body.appendChild(document.createElement('div')), root = createRoot(container)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  function Card() {
    const state = useSyncExternalStore(store.subscribe, store.getState), floor = state.draft.floors[0]
    const rooms = buildFloorplanRooms(floor, floodFillRooms(floor).roomCells)
    return <EditPropertyCard draft={state.draft} selection={state.selection!} rooms={rooms} dispatch={store.dispatch}
      onNotify={vi.fn()} onClose={vi.fn()} onEraseSelection={vi.fn()} />
  }
  act(() => root.render(<Card />))
  onTestFinished(() => {
    act(() => root.unmount()); store.dispose(); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks()
  })
  return store
}

function inputValue(field: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function editTitle(value: string) {
  act(() => { document.querySelector('header [title="双击重命名"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
  const field = document.querySelector<HTMLInputElement>('header input')!
  inputValue(field, value)
  return field
}
function key(field: HTMLElement, value: string, init: KeyboardEventInit = {}) {
  act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, ...init })) })
}
const text = () => document.querySelector('pre')?.textContent

it('房间标题双击编辑、重名和字数校验、取消及失焦保存，备注始终在预览下方', () => {
  const store = mount({ type: 'room', id: 'r_14' })
  const room = () => store.getState().draft.floors[0].roomSeeds.find(seed => seed.id === 'r_14')
  expect(document.querySelectorAll('input')).toHaveLength(1)
  expect(document.querySelector('select')).toBeNull()
  expect(document.body.textContent).not.toMatch(/墙面风格|地板材质|房间名称（必填）/)
  const note = document.querySelector<HTMLInputElement>('input[aria-label="房间备注"]')!
  expect(document.querySelector('pre')!.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  inputValue(note, '屋主备忘')
  expect(room()?.note).toBe('屋主备忘')
  expect(text()).not.toContain('屋主备忘')
  const field = editTitle('卧室')
  key(field, 'Enter')
  expect(document.querySelector('header')?.textContent).toContain('房间名必须全屋唯一')
  inputValue(field, '超过五个汉字')
  key(field, 'Enter')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  key(field, 'Escape')
  expect(document.querySelector('header')?.textContent).toContain('客厅')
  const valid = editTitle('🌱🌱🌱🌱🌱')
  act(() => valid.blur())
  expect(text()).toContain('🌱🌱🌱🌱🌱')
  expect(document.querySelector('header input')).toBeNull()
  expect(room()?.name).toBe('🌱🌱🌱🌱🌱')
})

it.each([
  [' 餐厅 ', 'dining_room', 'enter'], ['走廊', 'hallway', 'blur'], ['玄关', 'hallway', 'enter'],
  ['走廊/玄关', 'hallway', 'blur'], ['秘密基地', 'other', 'enter'], ['小餐厅', 'other', 'blur'],
])('确认房间名「%s」后类型为 %s，撤销一次还原名称与类型', (input, type, method) => {
  const draft = starterOneBedroom()
  draft.floors[0].roomSeeds.find(seed => seed.id === 'r_27')!.name = '饭厅'
  draft.floors[0].roomSeeds.find(seed => seed.id === 'r_13')!.name = '前厅'
  const room = draft.floors[0].roomSeeds.find(seed => seed.id === 'r_14')!
  room.type = 'other'
  const store = mount({ type: 'room', id: room.id }, draft)
  const selected = () => store.getState().draft.floors[0].roomSeeds.find(seed => seed.id === room.id)
  const field = editTitle(input)
  if (method === 'enter') key(field, 'Enter')
  else act(() => field.blur())
  expect(selected()).toMatchObject({ name: input.trim(), type })
  expect(store.getState().undo).toHaveLength(1)
  act(() => { store.dispatch({ type: 'undo' }) })
  expect(selected()).toMatchObject({ name: '客厅', type: 'other' })
})

it('默认入口与发布一致，切换入口后复制选中的文案并随涂装刷新', async () => {
  // jsdom has no layout or scrolling implementation for the active listbox option.
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  onTestFinished(() => {
    if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scroll)
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  })
  const draft = starterOneBedroom(), baked = bakeHouse(draft)
  const store = mount({ type: 'room', id: 'r_14' }, draft)
  const views = baked.roomViews.r_14!
  expect(text()).toBe(views[`from_${baked.defaultEntryDoor.r_14}`])
  const opener = document.querySelector<HTMLButtonElement>('[aria-label="切换入口视角"]')!
  act(() => opener.click())
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(button => button.textContent?.includes('卧室'))!
  act(() => option.click())
  expect(text()).toBe(views.from_op_11)
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const copy = [...document.querySelectorAll('button')].find(button => button.textContent === '一键复制')!
  await act(async () => copy.click())
  expect(writeText).toHaveBeenCalledWith(views.from_op_11)
  const floor = store.getState().draft.floors[0]
  act(() => { store.dispatch({ type: 'editFloor', floor: { ...floor, roomSeeds: floor.roomSeeds.map(seed =>
    seed.id === 'r_14' ? { ...seed, wallStyle: 'war_brick' } : seed) } }) })
  expect(text()).toBe(bakeHouse(store.getState().draft).roomViews.r_14!.from_op_11)
  expect(text()).not.toBe(views.from_op_11)
})

it('桌面摆件显示所在房间、归属组合家具和正式发布的局部视角', () => {
  const draft = starterOneBedroom()
  const baked = bakeHouse(draft), target = baked.entityIndex.coffee_machine_1!.targetAnchorId!
  mount({ type: 'entity', id: 'coffee_machine_1' }, draft)
  expect(document.querySelector('header')?.textContent).toContain('厨房')
  expect(document.querySelector('[aria-label="家具局部视角"]')?.textContent).toContain(`归属家具「${baked.anchorNames[target]}」`)
  expect(text()).toBe(baked.furnitureViews[target])
})

it('家具标题回车保存，副标题显示消歧名，室外家具给出闭合提示', () => {
  const store = mount({ type: 'entity', id: 'coffee_table_2' })
  expect(document.querySelectorAll('input')).toHaveLength(1)
  expect(document.body.textContent).not.toContain('旋转')
  expect(document.querySelector('pre')!.compareDocumentPosition(document.querySelector('[aria-label="家具备注"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  key(editTitle('三人沙发'), 'Enter')
  expect(document.querySelector('header')?.textContent).toContain('将显示为：客厅三人沙发1')
  expect(text()).toContain('客厅三人沙发1')
  const field = editTitle('')
  key(field, 'Enter')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  key(field, 'Escape')
  const floor = store.getState().draft.floors[0]
  act(() => { store.dispatch({ type: 'editFloor', floor: { ...floor, entities: floor.entities.map(entity =>
    entity.id === 'coffee_table_2' ? { ...entity, x: -8 } : entity) } }) })
  expect(text()).toBeUndefined()
  expect(document.body.textContent).toContain('暂未落入闭合房间，闭合后自动生成视角文案')
})

it('中文输入法组合态下回车与取消键不误提交或取消房间重命名', () => {
  const store = mount({ type: 'room', id: 'r_14' })
  const room = () => store.getState().draft.floors[0].roomSeeds.find(seed => seed.id === 'r_14')
  const field = editTitle('书房')
  key(field, 'Enter', { isComposing: true })
  key(field, 'Escape', { isComposing: true })
  key(field, 'Enter', { keyCode: 229 })
  key(field, 'Escape', { keyCode: 229 })
  expect(document.querySelector('header input')).toBe(field)
  expect(room()?.name).toBe('客厅')
  key(field, 'Enter')
  expect(document.querySelector('header input')).toBeNull()
  expect(room()?.name).toBe('书房')
})
