import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { buildFloorplanRooms, renderFloorplan } from '../src/house-web/canvas/floorplan-renderer.js'
import { LIGHT_PAPER_TOKENS } from '../src/house-web/design/theme-tokens.js'
import { buildItems } from '../src/house/baker-prepass.js'
import { createScene } from '../src/house/baker-scene.js'
import { bakeHouse } from '../src/house/baker.js'
import { getFurniture } from '../src/house/catalog.js'
import { cellKey } from '../src/house/geometry.js'
import { formatModularGroupNames, resolveFloorModularGroups, type ModularMemberInput } from '../src/house/modular-groups.js'
import type { Edge, Entity } from '../src/house/types.js'
import { fixture, floorItem, main, rectangle, room, TEST_TIME, wall } from './house-baker-l2-M1.fixtures.js'

const cells = rectangle(16, 14), seed = room('r_main', '起居室', 0, 0)
const roomByCell = new Map(cells.map(p => [cellKey(p), seed]))
const item = (id: string, type: string, x: number, y: number) => floorItem(id, type, seed.id, x, y)
const house = (entities: Entity[], edges: Edge[] = []) => fixture([{ cells, seed }], [main('h', 1, 14)], entities, edges)

const surface = (id: string, catalogId: string, parentId: string, localX = 0, localY = 0): Entity => ({
  id, catalogId, name: getFurniture(catalogId)!.defaultName, parentId, localX, localY, rotation: 0,
})

function expectGroupLabel(entities: Entity[], groupId: string, label: string, edges: Edge[] = []) {
  const bp = house(entities, edges), baked = bakeHouse(bp, TEST_TIME)
  expect(resolveFloorModularGroups(bp.floors[0], roomByCell).groups.map(g => g.canvasLabel)).toEqual([label])
  expect(baked.anchorNames[groupId]).toBe(label)
  expect(baked.roomViews.r_main!.from_op_main).toContain(label)
  expect(baked.furnitureViews[groupId]).toContain(label)
  return baked
}

function row(type: string, count: number, x = 4, y = 5) {
  return Array.from({ length: count }, (_, i) => item(`${type}_${i}`, type, x + i * getFurniture(type)!.baseW, y))
}

describe('M5 共享拼接与烘焙', () => {
  it.each([['chair_dining', 6], ['bar_stool', 3], ['sofa_chaise', 2], ['chair_desk', 2],
    ['chair_desk_small', 2], ['gaming_chair', 2], ['gaming_chair_wide', 2]] as const)('%s 纯配件独立保留', (type, n) => {
    const bp = house(row(type, n))
    expect(bakeHouse(bp, TEST_TIME).groupMembers).toEqual({})
    expect(resolveFloorModularGroups(bp.floors[0], roomByCell).groups).toHaveLength(0)
  })

  it.each([
    ['dining_table', 'chair_dining', 6, '带6把餐椅的餐桌', 'toward'],
    ['extensible_table', 'chair_dining', 2, '带2把餐椅的方形桌', 'toward'],
    ['bar_counter', 'bar_stool', 2, '带2把吧台椅的吧台', 'toward'],
    ['sofa_2seat', 'sofa_chaise', 1, '带沙发贵妃榻的双人沙发', 'away'],
    ['desk_wood', 'chair_desk', 1, '带办公椅的书桌', 'toward'],
    ['desk_wood', 'gaming_chair_wide', 1, '带电竞椅的书桌', 'toward'],
    ['desk_large', 'chair_desk_small', 1, '带办公椅的大书桌', 'toward'],
  ] as const)('%s 与 %s 的组名、主件朝向及别名', (type, accessory, count, label, facing) => {
    const primary = item('primary', type, 4, 5), entry = getFurniture(type)!
    primary.rotation = 180
    const bp = house([primary, ...row(accessory, count, 4 + entry.baseW)])
    const scene = createScene(bp, { [seed.id]: cells })
    expect(buildItems(bp.floors[0].entities, scene).items[0]!.rotation).toBe(180)
    const baked = bakeHouse(bp, TEST_TIME), groupId = `group_${entry.modularGroup}_1`
    expect(baked.entityIndex[groupId]).toMatchObject({ rawName: label, viewFacing: facing })
    expect(baked.aliasMap.r_main![entry.defaultName]).toEqual({ anchorId: groupId, targetType: 'anchor' })
    expect(baked.furnitureViews[groupId]).toContain(facing === 'away' ? `你坐到${label}上` : `你来到${label}前`)
    const { groups } = resolveFloorModularGroups(bp.floors[0], roomByCell)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ canvasLabel: label, anchor: { x: 4 + entry.baseW / 2, y: 5 + entry.baseH / 2 } })
  })

  it.each([['flower_bed', 3, '花圃'], ['wardrobe', 2, '衣柜'], ['flower_stand', 2, '多层花架']] as const)(
    '%s 同种主件统一成组命名，不引入几何前缀', (type, n, label) => {
      const bp = house(row(type, n)), baked = bakeHouse(bp, TEST_TIME)
      expect(Object.values(baked.entityIndex).find(e => e.role === 'anchor')?.rawName).toBe(`成组${label}`)
      const { groups } = resolveFloorModularGroups(bp.floors[0], roomByCell)
      expect(groups).toHaveLength(1)
      expect(groups[0]!.canvasLabel).toBe(`成组${label}`)
    })

  it('相连台面把煤气灶和洗手台收进组名，桌面描述保留其他配件', () => {
    const counters = row('kitchen_counter', 6, 2, 5)
    const groupId = 'group_kitchen_counter_1'
    const baked = expectGroupLabel([...counters, surface('stove', 'gas_stove', counters[0]!.id),
      surface('cookware', 'cookware_set', counters[1]!.id), surface('knife', 'knife_set', counters[2]!.id),
      surface('coffee', 'coffee_machine', counters[3]!.id), surface('sink', 'sink_kitchen', counters[5]!.id)],
    groupId, '带煤气灶、洗手台的成组橱柜台面')
    for (const text of [baked.furnitureViews[groupId]!, baked.roomViews.r_main!.from_op_main!]) {
      expect(text.match(/上面放着[^，）。]+/)?.[0]).toBe('上面放着锅具套组、刀具套组、胶囊咖啡机')
    }
    expect(baked.entityIndex[groupId]!.surfaceChildren).toEqual(['stove', 'cookware', 'knife', 'coffee', 'sink'])
    expect(baked.aliasMap.r_main!.煤气灶).toEqual({ targetType: 'redirect_anchor', anchorId: groupId })
  })

  it('实时画布选中已吸收的煤气灶时显示所属组名', () => {
    vi.stubGlobal('Path2D', class { rect() {} })
    onTestFinished(() => { vi.unstubAllGlobals() })
    const fillText = vi.fn()
    const ctx = new Proxy({ fillText, measureText: (s: string) => ({ width: s.length * 12 }) }, {
      get: (target, prop) => prop in target ? Reflect.get(target, prop) : () => {},
    }) as unknown as CanvasRenderingContext2D
    const counters = row('kitchen_counter', 2)
    const { floors: [floor] } = house([...counters, surface('stove', 'gas_stove', counters[0]!.id)])
    const params = {
      mode: 'live', tokens: LIGHT_PAPER_TOKENS, floor, rooms: buildFloorplanRooms(floor, { [seed.id]: cells }),
      viewport: { scale: 36, offset: { x: 20, y: 20 } }, width: 640, height: 560, cornerMarks: false,
    } as const
    const label = '带煤气灶的成组橱柜台面'
    renderFloorplan(ctx, params)
    expect(fillText.mock.calls.map(([name]) => name)).not.toContain(label)
    fillText.mockClear()
    const groups = renderFloorplan(ctx, { ...params, selectedIds: new Set(['stove']) })
    expect(groups[0]).toMatchObject({ canvasLabel: label, absorbedSurfaceIds: ['stove'] })
    const labels = fillText.mock.calls.map(([name]) => name)
    expect(labels).toContain(label)
    expect(labels).not.toContain('煤气灶')
  })

  it('餐桌上的非同组摆件带花花瓶不进入组名，仍保留为普通桌面子件', () => {
    const table = item('t', 'dining_table', 4, 5), chairs = row('chair_dining', 6, 4 + 2, 5)
    const vase = surface('vase', 'vase_flower', table.id)
    const baked = expectGroupLabel([table, ...chairs, vase], 'group_dining_1', '带6把餐椅的餐桌')
    expect(baked.anchorNames.group_dining_1).not.toContain('带花花瓶')
    expect(baked.entityIndex.vase).toMatchObject({ role: 'surface', targetAnchorId: 'group_dining_1' })
    expect(baked.furnitureViews.group_dining_1).toContain('上面放着带花花瓶')
  })

  it('同类台面共享同组表面配件并排除非同组摆件：同名计数量词，单件省数量，子件间只用顿号', () => {
    const groupId = 'group_kitchen_counter_1'
    const entities = [item('a', 'kitchen_counter', 2, 5), item('b', 'kitchen_counter', 4, 5),
      item('c', 'kitchen_counter', 6, 5), item('single', 'kitchen_counter', 11, 5),
      surface('stove1', 'gas_stove', 'a'), surface('sink', 'sink_kitchen', 'b'),
      surface('stove2', 'gas_stove', 'c'), surface('coffee', 'coffee_machine', 'a'),
      surface('lamp', 'table_lamp', 'b', 1), surface('other', 'kettle', 'single')]
    const baked = expectGroupLabel(entities, groupId, '带2台煤气灶、洗手台的成组橱柜台面')
    expect(baked.entityIndex[groupId]!.surfaceChildren?.slice().sort()).toEqual(['coffee', 'lamp', 'sink', 'stove1', 'stove2'])
    expect(baked.entityIndex.coffee).toMatchObject({ role: 'surface', targetAnchorId: groupId })
    expect(baked.entityIndex.other!.targetAnchorId).toBe('single')
  })

  it('跨组桌面配件放在其他主件上时不参与其拼接组命名', () => {
    const table = item('t', 'dining_table', 4, 5), chair = item('c', 'chair_dining', 6, 5)
    const stove = surface('stove', 'gas_stove', table.id), pc = surface('pc', 'desktop_pc', table.id, 0, 1)
    const baked = expectGroupLabel([table, chair, stove, pc], 'group_dining_1', '带餐椅的餐桌')
    expect(baked.entityIndex.stove!.targetAnchorId).toBe('group_dining_1')
    expect(baked.entityIndex.pc!.targetAnchorId).toBe('group_dining_1')
  })

  it('只吸收已成组主件上的可见同组表面配件', () => {
    const entities = [...row('kitchen_counter', 2), item('desk', 'desk_wood', 4, 8),
      item('chair', 'chair_desk', 4, 9), item('solo_desk', 'desk_wood', 10, 8),
      surface('stove', 'gas_stove', 'kitchen_counter_0'), surface('laptop', 'laptop', 'desk'),
      surface('coffee', 'coffee_machine', 'kitchen_counter_1'), surface('vase', 'vase_flower', 'desk', 1),
      surface('lamp', 'table_lamp', 'desk', 1), surface('solo_laptop', 'laptop', 'solo_desk'),
      { ...surface('hidden_laptop', 'laptop', 'desk'), hidden: true },
      surface('wrong_host', 'laptop', 'kitchen_counter_1')]

    const { absorbedSurfaceIds } = resolveFloorModularGroups(house(entities).floors[0], roomByCell)
    expect(absorbedSurfaceIds).toEqual(new Set(['stove', 'laptop']))
  })

  it('书桌组：书桌/大书桌分别搭配台式/笔记本电脑与大小办公椅、宽电竞椅，并忽略非同组桌面件', () => {
    const d1 = item('d1', 'desk_wood', 4, 5), c1 = item('c1', 'chair_desk', 4, 6)
    const pc = surface('pc', 'desktop_pc', d1.id), vase = surface('vase', 'vase_flower', d1.id, 1)
    const baked1 = expectGroupLabel([d1, c1, pc, vase], 'group_desk_1', '带台式电脑、办公椅的书桌')
    for (const text of [baked1.furnitureViews.group_desk_1!, baked1.roomViews.r_main!.from_op_main!]) {
      expect(text.match(/上面放着[^，）。]+/)?.[0]).toBe('上面放着带花花瓶')
    }

    const d2 = item('d2', 'desk_large', 4, 5), c2 = item('c2', 'chair_desk_small', 5, 7)
    const lap = surface('lap', 'laptop', d2.id), lamp = surface('lamp', 'table_lamp', d2.id, 1)
    expectGroupLabel([d2, c2, lap, lamp], 'group_desk_1', '带笔记本电脑、办公椅的大书桌')
    const laptopOnly = expectGroupLabel([d2, c2, lap, item('plant', 'pot_plant', 7, 5)],
      'group_desk_1', '带笔记本电脑、办公椅的大书桌')
    expect(laptopOnly.furnitureViews.group_desk_1).toContain('前，面朝带笔记本电脑、办公椅的大书桌，旁紧挨着盆栽')
    expect(laptopOnly.furnitureViews.group_desk_1).not.toContain('上面放着')
    expect(laptopOnly.roomViews.r_main!.from_op_main).not.toContain('上面放着')

    const d3 = item('d3', 'desk_wood', 4, 5), gc = item('gc', 'gaming_chair', 4, 6)
    expectGroupLabel([d3, gc], 'group_desk_1', '带电竞椅的书桌')
  })

  it('书桌组同名不同尺寸椅子合并计数，单张书桌加桌面电脑不成组', () => {
    const desk = item('d', 'desk_wood', 4, 5)
    expectGroupLabel([desk, item('c1', 'chair_desk', 4, 6), item('c2', 'chair_desk_small', 4, 4)],
      'group_desk_1', '带2把办公椅的书桌')
    expectGroupLabel([desk, item('g1', 'gaming_chair', 4, 6), item('g2', 'gaming_chair_wide', 4, 4)],
      'group_desk_1', '带2把电竞椅的书桌')
    const solo = bakeHouse(house([desk, surface('pc', 'desktop_pc', desk.id)]), TEST_TIME)
    expect(solo.groupMembers).toEqual({})
    expect(solo.anchorNames.d).toBe('书桌')
    expect(solo.furnitureViews.d).toContain('上面放着台式电脑')
  })

  it('异类主件用和分开；只改 parentId 时，同组表面配件随各自主件重新命名', () => {
    const a = item('a', 'desk_large', 4, 5), b = item('b', 'desk_wood', 7, 5)
    const pc = surface('pc', 'desktop_pc', a.id), lap = surface('lap', 'laptop', b.id), lamp = surface('lamp', 'table_lamp', a.id, 2)
    expectGroupLabel([lap, b, pc, lamp, a], 'group_desk_1', '带台式电脑的大书桌和带笔记本电脑的书桌')
    expectGroupLabel([a, b, lamp, { ...pc, parentId: b.id }, { ...lap, parentId: a.id }], 'group_desk_1',
      '带笔记本电脑的大书桌和带台式电脑的书桌')
  })

  it('异种主件按未封闭边分配餐椅；封住一条边后，两把椅子沿相连边只归方形桌', () => {
    const entities = [item('a', 'dining_table', 4, 5), item('b', 'extensible_table', 6, 5), ...row('chair_dining', 2, 5, 4)]
    expectGroupLabel(entities, 'group_dining_1', '带餐椅的餐桌和带餐椅的方形桌')
    expectGroupLabel(entities, 'group_dining_1', '餐桌和带2把餐椅的方形桌', [wall('wall_by_left_chair', 'h', 5, 5, 1)])
  })

  it('异种主件中相同描述的同类主件合并计数量词，且表面子件不共享', () => {
    const d1 = item('d1', 'desk_wood', 4, 5), d2 = item('d2', 'desk_wood', 6, 5), dl = item('dl', 'desk_large', 8, 5)
    expectGroupLabel([d1, d2, dl], 'group_desk_1', '大书桌和2张书桌')
    expectGroupLabel([d1, d2, dl, surface('lap', 'laptop', d1.id), surface('lamp', 'table_lamp', d2.id)],
      'group_desk_1', '大书桌和带笔记本电脑的书桌和书桌')
  })

  it('无论单类还是多类主件，同组表面配件统一排在地面附件之前', () => {
    const d = item('d', 'desk_wood', 4, 5), dl = item('dl', 'desk_large', 6, 5)
    const chair = item('c', 'chair_desk', 4, 4), pc = surface('pc', 'desktop_pc', d.id), tea = surface('tea', 'tea_set', d.id, 1)
    expectGroupLabel([d, chair, pc, tea], 'group_desk_1', '带台式电脑、办公椅的书桌')
    expectGroupLabel([d, dl, chair, pc, tea], 'group_desk_1', '大书桌和带台式电脑、办公椅的书桌')
  })

  it('跨房或独立内墙阻断拼接，移位预览替换旧占地', () => {
    const [left, right] = row('kitchen_counter', 2) as [Entity, Entity]
    const bp = house([left, right], [wall('inner', 'v', 6, 5, 1)])
    expect(bakeHouse(bp, TEST_TIME).groupMembers).toEqual({})
    expect(resolveFloorModularGroups(bp.floors[0], roomByCell).groups).toHaveLength(0)
    const floor = house([left, right]).floors[0], map = new Map(roomByCell)
    map.set('6,5', { ...seed, id: 'other' })
    expect(resolveFloorModularGroups(floor, map).groups).toHaveLength(0)
    expect(resolveFloorModularGroups(floor, roomByCell).groups[0]!.links).toEqual([{ axis: 'v', x: 6, y: 5 }])
    expect(resolveFloorModularGroups(floor, roomByCell, { ...right, x: 7 }).groups).toHaveLength(0)
  })

  it('同组仍可通过相邻的未阻挡边连通，绿色缝线仅含贯通的单位边', () => {
    const bp = house([item('upper', 'kitchen_counter', 5, 5), item('lower', 'kitchen_counter', 5, 6)],
      [wall('partial', 'h', 5, 6, 1)])
    const { groups } = resolveFloorModularGroups(bp.floors[0], roomByCell)
    expect(groups[0]!.links).toEqual([{ axis: 'h', x: 6, y: 6 }])
    expect(bakeHouse(bp, TEST_TIME).groupMembers).toEqual({ group_kitchen_counter_1: ['upper', 'lower'] })
  })

  it('平均中心落空时吸附至实体中心，并取该实体的排版边界', () => {
    const entities = [...row('flower_bed', 3, 2, 3), ...row('flower_bed', 3, 2, 7).map(e => ({ ...e, id: 's' + e.id })),
      ...[4, 5, 6].map(y => item('w' + y, 'flower_bed', 2, y))]
    const { groups } = resolveFloorModularGroups(house(entities).floors[0], roomByCell)
    expect(groups[0]).toMatchObject({ anchor: { x: 3, y: 5.5 }, box: { left: 2, right: 4, top: 5, bottom: 6 } })
  })

  it('名称众数决定基名，异种主件按显著度和稳定次序排列', () => {
    const member = (name: string, id: string, salience: number): ModularMemberInput => ({ name, id, salience,
      catalogId: id, modularRole: 'primary', measureWord: '张', modularGroup: 'dining', roomId: seed.id, cells: [], sort: [0] })
    const members = [member('乙桌', 'c', 50), member('甲桌', 'b', 80), member('乙桌', 'a', 50), member('丙桌', 'd', 50)]
    expect(formatModularGroupNames(members).baseName).toBe('乙桌')
    const mixed = members.slice(1)
    expect(formatModularGroupNames(mixed)).toEqual({ baseName: '甲桌', canvasLabel: '甲桌和乙桌和丙桌',
      bakedName: '甲桌和乙桌和丙桌' })
    expect(formatModularGroupNames([...mixed].reverse())).toEqual(formatModularGroupNames(mixed))
  })

  it.each([[undefined, '宠物窝'], ['cat', '带猫的宠物窝'], ['dog', '带狗的宠物窝']] as const)(
    '宠物窝 %s 在 L1/L2 和别名中同步名称', (variant, name) => {
      const pet = item('pet', 'pet_bed', 7, 6)
      if (variant) pet.petVariant = variant
      for (const storedName of ['宠物窝', name]) {
        const baked = bakeHouse(house([{ ...pet, name: storedName }]), TEST_TIME)
        expect(baked.entityIndex.pet!.rawName).toBe(name)
        expect(baked.l1StaticPrompt).toContain(name)
        expect(baked.roomViews.r_main!.from_op_main).toContain(name)
        expect(baked.furnitureViews.pet).toContain(name)
        expect(baked.aliasMap.r_main![name]).toEqual({ anchorId: 'pet', targetType: 'anchor' })
      }
    })
})
