import { describe, expect, it, vi } from 'vitest'
import { bakeHouse } from '../src/house/baker.js'
import { bakeDraftEntityPreview, bakeDraftRoomPreview } from '../src/house/baker-preview.js'
import { floodFillRooms } from '../src/house/flood-fill.js'
import { HOUSE_CATALOG } from '../src/house/catalog.js'
import { normalizeBlueprintCoords } from '../src/house/geometry.js'
import { buildTopology, probeEntrance, traceLoops } from '../src/house/baker-l2-topology.js'
import { outlineMetrics } from '../src/house/baker-l2-render.js'
import { roomOpaque, splitVisibility } from '../src/house/baker-l2-visibility.js'
import { buildItems } from '../src/house/baker-prepass.js'
import { createScene } from '../src/house/baker-scene.js'
import { buildWalkable } from '../src/house/baker-walkable.js'
import { cellKey } from '../src/house/baker-grid.js'
import type { Blueprint, Entity, Point } from '../src/house/types.js'
import { custom, fixture, floorItem, main, opening, rectangle, room, TEST_TIME, wall } from './house-baker-l2-M1.fixtures.js'

const bake = (bp: Blueprint) => bakeHouse(bp, TEST_TIME)

function inspect(input: Blueprint, roomId = 'r_main', entryId = 'op_main') {
  const bp = normalizeBlueprintCoords(input), floor = bp.floors[0], scene = createScene(bp, floodFillRooms(floor).roomCells)
  const items = buildItems(floor.entities, scene), walk = buildWalkable(scene, items.occupied)
  const actual = scene.roomById.get(roomId)!, topology = buildTopology(scene, actual)
  const entry = walk.entries.get(roomId)!.find(value => value.id === entryId)!
  const probe = entry ? probeEntrance(entry, topology) : null
  const opaque = roomOpaque(scene, topology)
  const visibility = probe && splitVisibility(scene, actual, topology, opaque, walk.walkable, probe.point, entry.facing)
  return { entry, probe, ...visibility, topology, ...outlineMetrics(topology), walk }
}

const westRoom = (w: number, h: number, y: number, entities: Entity[] = []) => fixture(
  [{ seed: room('r_main', '主卧', 1, 1, 'bedroom', 'war_brick'), cells: rectangle(w, h) }],
  [main('v', 0, y, 2)], entities)

describe('L2 确定性烘焙深区与家具近景', () => {
  it('草稿多入口与发布逐入口一致，缺入户大门时仍能预览闭合房间', () => {
    const draft = fixture([{ seed: room('hall', '客厅', 1, 1), cells: rectangle(6, 8) },
      { seed: room('study', '书房', 7, 2), cells: rectangle(6, 8, 6) }],
    [main('h', 2, 8), opening('door', 'door', 'v', 6, 3)])
    const published = bake(draft), preview = bakeDraftRoomPreview(draft, 'hall')!
    expect(preview.defaultEntryDoor).toBe('op_main')
    expect(preview.views).toHaveLength(2)
    for (const view of preview.views) expect(view.text).toBe(published.roomViews.hall![`from_${view.id}`])
    draft.floors[0].openings.shift()
    expect(bakeDraftRoomPreview(draft, 'hall')).toMatchObject({ defaultEntryDoor: 'door', views: [{ id: 'door' }] })
    expect(() => bake(draft)).toThrow()
  })

  it('无入口时挂墙件使用房间默认视角，移出室内和拆墙后的物件均无预览', () => {
    const draft = westRoom(10, 12, 5, [floorItem('desk', 'desk_wood', 'r_main', 5, 4),
      floorItem('stool', 'stool', 'r_main', 5, 5), { id: 'ac', catalogId: 'wall_ac', name: '空调', parentId: 'r_main',
        rotation: 0, mountedEdge: { axis: 'v', x: 0, y: 1, facing: 'E' } }])
    draft.floors[0].openings = []
    const preview = bakeDraftRoomPreview(draft, 'r_main')!
    expect(preview).toMatchObject({ defaultEntryDoor: null, views: [{ id: null, text: expect.stringContaining('置身主卧内') }] })
    expect(bakeDraftEntityPreview(draft, 'ac')).toMatchObject({ owner: '主卧', text: preview.views[0]!.text })
    expect(bakeDraftEntityPreview(draft, 'stool')).toMatchObject({ owner: '书桌', targetAnchorId: 'desk' })
    draft.floors[0].entities[0]!.x = -1
    expect(bakeDraftEntityPreview(draft, 'desk')).toBeNull()
    expect(bakeDraftRoomPreview(draft, 'r_main')!.views[0]!.text).not.toContain('书桌')
    draft.floors[0].edges.pop()
    expect(bakeDraftRoomPreview(draft, 'r_main')).toBeNull()
    expect(bakeDraftEntityPreview(draft, 'ac')).toBeNull()
  })

  it('T-10 连接右外墙的 L 隔断只有左口，Depth 1 仍输出完整客厅', () => {
    const entities = [floorItem('tv', 'tv_stand', 'r_main', 0, 2, 90), floorItem('sofa', 'sofa_3seat', 'r_main', 10, 0, 90),
      floorItem('tea', 'coffee_table', 'r_main', 4, 3), floorItem('shoe', 'shoe_cabinet', 'r_main', 7, 9)]
    const bp = fixture([{ seed: room('r_main', '客厅', 8, 9, 'living_room'), cells: rectangle(12, 11) }],
      [main('h', 10, 11, 2), opening('op_win', 'floor_window', 'h', 4, 0, 4)], entities,
      [wall('split_h', 'h', 6, 9, 6), wall('split_v', 'v', 6, 9, 1)])
    const info = inspect(bp)
    expect(info.zones).toHaveLength(2)
    expect(info.zones?.[1]).toMatchObject({ depth: 1, blocker: { name: 'L型隔断墙' } })
    expect(info.zones?.[1]?.activePortals).toHaveLength(1)
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toMatch(/从L型隔断墙左侧绕过.*左手边墙靠着电视柜.*正对面墙开着一扇落地窗.*右手边墙靠着墙角的三人沙发.*茶几/)
    expect(text).not.toMatch(/环墙|多道曲折拐角/)
  })

  it('T-11 双口家具阻挡先只剩右侧，全部阻挡统一播报通道受阻', () => {
    const geometry = () => fixture([{ seed: room('r_main', '双口厅', 7, 9), cells: rectangle(14, 14) }], [main('h', 6, 14, 2)], [],
      [wall('hide', 'h', 2, 8, 10)])
    const one = geometry()
    one.floors[0].entities.push(custom('left', 'r_main', 0, 6, 2, 4, '左侧衣柜'))
    const first = inspect(one).zones?.[1]
    expect(first?.portals).toHaveLength(2)
    expect(first?.activePortals).toHaveLength(1)
    expect(bake(one).roomViews.r_main!.from_op_main).toContain('从隔断墙右侧绕过')
    one.floors[0].entities.push(custom('right', 'r_main', 12, 6, 2, 4, '右侧衣柜'))
    expect(inspect(one).zones?.[1]?.allPortalsBlocked).toBe(true)
    expect(bake(one).roomViews.r_main!.from_op_main).toContain('隔断墙后方目前通道受阻')
  })

  it('T-12 多弯深区只输出一次分支摘要，每支至多 4 件', () => {
    const cells: Point[] = [...rectangle(5, 8, 0, 12), ...rectangle(13, 5, 0, 7), ...rectangle(5, 7, 8, 0),
      ...rectangle(10, 5, 13, 0), ...rectangle(5, 11, 18, 5), ...rectangle(8, 5, 23, 11)]
    const items = Array.from({ length: 6 }, (_, i) => floorItem(`deep_${i}`, 'fridge', 'r_main', 24 + i, 15, 0, { name: `深区物件${i}` }))
    const bp = fixture([{ seed: room('r_main', '曲廊', 2, 17), cells }], [main('h', 2, 20)], items)
    const zones = inspect(bp).zones!
    expect(Math.max(...zones.map(value => value.depth))).toBeGreaterThanOrEqual(3)
    expect(zones.slice(1).every(zone => zone.depth === zone.parent!.depth + 1)).toBe(true)
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toContain('多级曲折的异形空间')
    expect(text.split('继续往里还有多道曲折拐角')).toHaveLength(2)
    expect(text.match(/深区物件/g)).toHaveLength(4)
  })

  it('T-13 无入口、拓扑降级、多房孤岛、外墙普通门与按入口可达', () => {
    const bp = fixture([{ seed: room('r_main', '入户厅', 2, 2), cells: rectangle(6, 8) },
      { seed: room('r_blocked', '阻塞房', 8, 2), cells: rectangle(6, 8, 6, 0) },
      { seed: room('r_island', '孤岛房', 15, 2), cells: rectangle(6, 8, 13, 0) },
      { seed: room('r_pairA', '孤岛甲', 22, 2), cells: rectangle(6, 8, 20, 0) },
      { seed: room('r_pairB', '孤岛乙', 28, 2), cells: rectangle(6, 8, 26, 0) }],
    [main('h', 2, 8), opening('op_blocked', 'door', 'v', 6, 3, 2), opening('op_pair', 'door', 'v', 26, 3, 2),
      opening('op_out', 'door', 'h', 15, 8)], [custom('barricade', 'r_blocked', 6, 3, 2, 2, '柜子')])
    const result = bake(bp)
    expect(result.defaultEntryDoor).toEqual({ r_blocked: 'op_blocked', r_island: null, r_main: 'op_main', r_pairA: 'op_pair', r_pairB: 'op_pair' })
    expect(Object.keys(result.roomViews.r_island!)).toEqual(['from_default'])
    expect(result.roomViews.r_island!.from_default).toMatch(/置身孤岛房内.*一扇外门/)
    expect(result.shortestPathEntryMatrix.r_main!.r_blocked).toMatchObject({ reachable: false, blockedReason: expect.stringContaining('家具') })
    expect(result.blockedAnchors.r_blocked).toEqual({ op_blocked: ['barricade'] })
    expect(result.roomViews.r_pairA!.from_op_pair).toMatch(/推门进入孤岛甲/)
  })

  it('T-14 衣柜近景精确左右、橱柜 L 聚合与桌面重绑、孤块保留', () => {
    const bp = westRoom(20, 16, 9, [floorItem('wardrobe', 'wardrobe', 'r_main', 18, 6, 90),
      floorItem('bed', 'bed_double', 'r_main', 16, 2), floorItem('desk', 'desk_wood', 'r_main', 15, 11),
      floorItem('counter_1', 'kitchen_counter', 'r_main', 2, 1), floorItem('counter_2', 'kitchen_counter', 'r_main', 2, 2, 90),
      floorItem('counter_3', 'kitchen_counter', 'r_main', 8, 2),
      { id: 'coffee', catalogId: 'coffee_machine', name: '胶囊咖啡机', parentId: 'counter_2', localX: 0, localY: 0, rotation: 0 }])
    const result = bake(bp)
    expect(result.furnitureViews.wardrobe).toBe('你来到衣柜前，面朝衣柜，左手边紧挨着双人床，右手边不远处是书桌。')
    expect(result.groupMembers).toEqual({ group_kitchen_counter_1: ['counter_1', 'counter_2'] })
    expect(result.anchorNames.group_kitchen_counter_1).toBe('成组橱柜台面')
    expect(result.roomAnchors.r_main).toContain('counter_3')
    expect(result.entityIndex.coffee!.targetAnchorId).toBe('group_kitchen_counter_1')
    expect(result.furnitureViews.group_kitchen_counter_1).toContain('上面放着胶囊咖啡机')
    for (const id of ['wardrobe', 'counter_1', 'counter_2', 'coffee']) {
      const anchorId = result.entityIndex[id]!.targetAnchorId!
      expect(bakeDraftEntityPreview(bp, id)).toMatchObject({ targetAnchorId: anchorId, text: result.furnitureViews[anchorId],
        owner: id === 'coffee' ? result.anchorNames[anchorId] : null })
    }
  })

  it('T-15 坐具、马桶与坐标签自定义件采用数据驱动朝向，模块沙发众数', () => {
    const sofa = HOUSE_CATALOG.furniture.sofa_3seat!, single = HOUSE_CATALOG.furniture.sofa_single!
    const living = rectangle(13, 16), bed = rectangle(7, 16, 13, 0)
    const bp = fixture([{ seed: room('r_main', '客厅', 4, 8, 'living_room'), cells: living },
      { seed: room('r_bed', '主卧', 15, 8, 'bedroom'), cells: bed }], [main('v', 0, 11, 2), opening('op_bed', 'door', 'v', 13, 10, 2)],
    [floorItem('sofa', 'sofa_3seat', 'r_main', 4, 6), custom('cat', 'r_main', 8, 11, 2, 2, '猫爬架', { customTags: ['sit'] }),
      floorItem('toilet', 'toilet', 'r_bed', 18, 10), floorItem('part1', 'sofa_single', 'r_bed', 16, 0, 90),
      floorItem('part2', 'sofa_3seat', 'r_bed', 14, 2, 0)])
    try {
      sofa.modularGroup = single.modularGroup = 'mock_modular_sofa'
      const result = bake(bp)
      expect(result.furnitureViews.sofa).toBe('你坐到三人沙发上，前方不远处是猫爬架，左手边不远处是通往主卧的门，右手边不远处是入户大门。')
      expect(result.furnitureViews.toilet).toMatch(/^你坐到马桶上/)
      expect(result.furnitureViews.cat).toMatch(/^你来到猫爬架前，面朝猫爬架/)
      expect(result.groupMembers.group_mock_modular_sofa_1).toEqual(['part1', 'part2'])
      expect(result.entityIndex.group_mock_modular_sofa_1!.viewFacing).toBe('away')
      expect(result.furnitureViews.group_mock_modular_sofa_1).toMatch(/^你坐到三人沙发和单人沙发上/)
    } finally { delete sofa.modularGroup; delete single.modularGroup }
  })

  it('桌面书籍、相同距离的附着小件计数，房间视角保留墙角修饰', () => {
    const table = floorItem('table', 'coffee_table', 'r_main', 1, 0)
    const books = [0, 1, 2].map((localX): Entity => ({
      id: `book_${localX}`, catalogId: 'books', name: '书', parentId: table.id, localX, localY: 0, rotation: 0,
    }))
    const plants = [[0, 0], [0, 1], [3, 2], [4, 2], [6, 0], [7, 0]].map(([x, y], i) =>
      floorItem(`plant_${i}`, 'pot_plant', 'r_main', x!, y!))
    const bp = fixture([{ seed: room('r_main', '客厅', 5, 5), cells: rectangle(12, 10) }],
      [main('h', 5, 10)], [table, ...books, ...plants.slice(2, 4)])
    expect(bake(bp).furnitureViews.table).toContain('上面放着3本书，旁紧挨着2盆盆栽')
    bp.floors[0].entities = [table, ...books, ...plants]
    const { furnitureViews, roomViews } = bake(bp)
    expect(furnitureViews.table).toContain('上面放着3本书，旁紧挨着4盆盆栽，一旁有2盆盆栽')
    expect(roomViews.r_main!.from_op_main).toContain('旁紧挨着墙角的客厅盆栽1、3盆盆栽，一旁有2盆盆栽，上面放着3本书')
  })

  it('家具前方按方位及距离档合并普通窗', () => {
    const living = [{ seed: room('r_main', '客厅', 2, 5), cells: rectangle(14, 10) }]
    const windows = [3, 5, 7].map((x, i) => opening(`win_${i}`, 'window', 'h', x, 0, 2))
    const view = (y: number) => bake(fixture(living, [main('h', 2, 10), ...windows],
      [floorItem('bed', 'bed_single', 'r_main', 4, y)])).furnitureViews.bed
    expect(view(3)).toContain('前方对着3扇窗')
    expect(view(1)).toContain('前方正对着2扇窗，再往前是窗')
  })

  it('T-16 挂墙电视显著度与前方扇区近+远两层、权重过滤及上限控制', () => {
    expect(HOUSE_CATALOG.furniture.wall_tv?.salience).toBe(70)
    expect(HOUSE_CATALOG.furniture.tv_stand?.salience).toBe(70)
    const wallMount = (id: string, catalogId: string, x: number, y: number): Entity => ({
      id, catalogId, name: HOUSE_CATALOG.furniture[catalogId]!.defaultName, parentId: 'r_main',
      rotation: 0, mountedEdge: { axis: 'h', x, y, facing: 'S' },
    })
    const living = (entities: Entity[], extraWalls: ReturnType<typeof wall>[] = [],
      extraOpenings: ReturnType<typeof opening>[] = []) => fixture(
      [{ seed: room('r_main', '客厅', 1, 7, 'living_room'), cells: rectangle(12, 8) }],
      [main('h', 0, 8, 2), ...extraOpenings], entities, extraWalls,
    )

    // Classic living room: coffee_table at 1 cell, tv_stand at 4 cells, wall_tv at 5 cells.
    const sofa = floorItem('sofa', 'sofa_3seat', 'r_main', 4, 5, 180)
    const coffee = floorItem('coffee', 'coffee_table', 'r_main', 4, 2)
    const tvStand = floorItem('stand', 'tv_stand', 'r_main', 4, 0)
    const wallTv = wallMount('tv', 'wall_tv', 4, 0)
    expect(bake(living([sofa, coffee, tvStand, wallTv])).furnitureViews.sofa).toContain('前方紧挨着茶几，再往前是电视柜和挂墙电视')
    expect(bake(living([sofa, coffee, tvStand])).furnitureViews.sofa).toContain('前方紧挨着茶几，再往前是电视柜')
    const screens = [wallMount('tv_left', 'wall_tv', 2, 0), wallMount('tv_right', 'wall_tv', 6, 0)]
    expect(bake(living([sofa, coffee, ...screens])).furnitureViews.sofa).toMatch(/前方紧挨着茶几，再往前是2台挂墙电视[，。]/)
    expect(bake(living([sofa, ...screens])).furnitureViews.sofa).toMatch(/前方不远处是2台挂墙电视[，。]/)
    // Without coffee table: bins[0] (>1, non-window) merges up to 1 non-window far target (>50), ignoring front window.
    expect(bake(living([sofa, tvStand, wallTv], [], [opening('win', 'window', 'h', 0, 0, 2)])).furnitureViews.sofa)
      .toContain('前方不远处是电视柜和挂墙电视')

    // Far layer excludes <= 50 targets: wall_art (30), wall_ac (40), interior wall (50).
    const sofaBack = floorItem('sofa', 'sofa_3seat', 'r_main', 4, 6, 180)
    const coffeeMid = floorItem('coffee', 'coffee_table', 'r_main', 4, 3)
    const stand4 = floorItem('stand4', 'tv_stand', 'r_main', 4, 1)
    const lowTargets = [wallMount('art', 'wall_art', 5, 0), wallMount('ac', 'wall_ac', 3, 0)]
    const inner = [wall('inner_w', 'h', 8, 1, 2)]
    expect(bake(living([sofaBack, lowTargets[0]!])).furnitureViews.sofa).toContain('前方不远处是挂画')
    expect(bake(living([sofaBack, lowTargets[1]!])).furnitureViews.sofa).toContain('前方不远处是挂式空调')
    expect(bake(living([sofaBack], inner)).furnitureViews.sofa).toContain('前方不远处是隔断墙')
    const onlyLow = bake(living([sofaBack, coffeeMid, ...lowTargets], inner)).furnitureViews.sofa!
    expect(onlyLow).toContain('前方紧挨着茶几')
    expect(onlyLow).not.toMatch(/再往前是|挂画|挂式空调|隔断墙/)
    const withStand = bake(living([sofaBack, coffeeMid, stand4, ...lowTargets], inner)).furnitureViews.sofa!
    expect(withStand).toContain('前方紧挨着茶几，再往前是电视柜')
    expect(withStand).not.toMatch(/挂画|挂式空调|隔断墙/)
    const farOnlyLow = bake(living([sofaBack, stand4, ...lowTargets], inner)).furnitureViews.sofa!
    expect(farOnlyLow).toContain('前方不远处是电视柜')
    expect(farOnlyLow).not.toMatch(/挂画|挂式空调|隔断墙/)

    // >= 3 high-salience far targets: at most 2 reported, preferring higher salience then closer distance.
    const bySalience = bake(living([sofaBack, coffeeMid, floorItem('book', 'bookshelf', 'r_main', 2, 1),
      tvStand, floorItem('desk', 'desk_wood', 'r_main', 8, 0), wallTv])).furnitureViews.sofa!
    expect(bySalience).toContain('前方紧挨着茶几，再往前是书桌和电视柜')
    expect(bySalience).not.toMatch(/书架|挂墙电视/)

    const byDistance = bake(living([sofaBack, coffeeMid, stand4,
      floorItem('fridge', 'fridge', 'r_main', 8, 0), wallTv])).furnitureViews.sofa!
    expect(byDistance).toContain('前方紧挨着茶几，再往前是电视柜和冰箱')
    expect(byDistance).not.toContain('挂墙电视')
  })
})
