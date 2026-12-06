import { describe, expect, it } from 'vitest'
import { bakeHouse } from '../src/house/baker.js'
import { bakeDraftRoomPreview } from '../src/house/baker-preview.js'
import { floodFillRooms } from '../src/house/flood-fill.js'
import { HOUSE_CATALOG } from '../src/house/catalog.js'
import { starterOneBedroom, starterTwoBedroom } from '../src/house/templates.js'
import { validateBlueprint } from '../src/house/validator.js'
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

function virtualFixture(center = false, block = false, mirror = false) {
  const start = mirror ? 4 : 0
  const kitchen = rectangle(4, 4, start, 3), keys = new Set(kitchen.map(cellKey))
  const living = rectangle(8, 10).filter(p => !keys.has(cellKey(p)))
  const occupiers = mirror ? [] : [custom('side', 'r_kitchen', 3, 3, 1, 4, '侧边橱柜')]
  if (block) occupiers.push(custom('top', 'r_living', 0, 2, 4, 1, '上侧橱柜'), custom('bottom', 'r_living', 0, 7, 4, 1, '下侧橱柜'))
  if (center) occupiers.splice(0, occupiers.length)
  return fixture([{ seed: room('r_kitchen', '厨房', start + 1, 4, 'kitchen'), cells: kitchen },
    { seed: room('r_living', '客厅', mirror ? 2 : 6, 5, 'living_room'), cells: living }],
  [main('h', 5, 10)], occupiers, [], (a, b) => a && b ? 'virtual_divider' : 'solid_wall')
}

const vdiv = 'vdiv_r_kitchen_r_living'

describe('L2 确定性烘焙规范', () => {
  it('T-01 矩形闭合 RDP、靠右开门、正交顺时针墙序、挂件钉位与重名', () => {
    const bp = westRoom(10, 14, 8, [
      floorItem('book1', 'bookshelf', 'r_main', 2, 0), floorItem('book2', 'bookshelf', 'r_main', 4, 0),
      floorItem('bed', 'bed_double', 'r_main', 6, 2), floorItem('desk', 'desk_wood', 'r_main', 4, 13),
      { id: 'ac', catalogId: 'wall_ac', name: '挂式空调', parentId: 'r_main', rotation: 0, mountedEdge: { axis: 'v', x: 0, y: 4, facing: 'E' } },
    ])
    bp.floors[0].openings.push(opening('op_south', 'window', 'h', 3, 14, 4))
    const info = inspect(bp), baked = bake(bp), text = baked.roomViews.r_main!.from_op_main!
    expect(info).toMatchObject({ rdpEdges: 4, diagonalRatio: 0, isCurvedRoom: false })
    expect(text).toMatch(/门开在靠右侧，房间横向偏宽，墙面是伊拉克战损砖墙/)
    expect(text).toMatch(/左手边墙靠着主卧书架1、主卧书架2；正对面墙靠着双人床；右手边墙开着一扇窗，窗前靠着书桌；进门这侧墙的门左手边挂着挂式空调/)
    expect(baked.ambiguousNames.r_main!.书架).toEqual(['主卧书架1', '主卧书架2'])
    expect(baked.aliasMap.r_main!.书架).toBeUndefined()
  })

  it('同墙普通窗与挂画各按量词合并，落地窗和窗前家具各自保留', () => {
    const windows = [1, 5, 10].map((x, i) => opening(`win_${i}`, 'window', 'h', x, 0, 2))
    const art = [2, 4].map((y, i): Entity => ({
      id: `art_${i}`, catalogId: 'wall_art', name: '挂画', parentId: 'r_main', rotation: 0,
      mountedEdge: { axis: 'v', x: 14, y, facing: 'W' },
    }))
    const bp = fixture([{ seed: room('r_main', '展厅', 6, 5), cells: rectangle(14, 8) }],
      [main('h', 6, 8), ...windows], art)
    const view = () => bake(bp).roomViews.r_main!.from_op_main!
    expect(view()).toContain('正对面墙开着3扇窗')
    expect(view()).toContain('挂着2幅挂画')
    bp.floors[0].openings[3] = opening('win_floor', 'floor_window', 'h', 10, 0, 4)
    expect(view()).toContain('正对面墙开着2扇窗、一扇落地窗')
    bp.floors[0].openings[3] = windows[2]!
    bp.floors[0].entities.push(floorItem('stand', 'tv_stand', 'r_main', 0, 0))
    expect(view()).toMatch(/开着一扇窗，窗前靠着墙角的电视柜，开着2扇窗/)
  })

  it('开口旁的附着盆栽计数，带旁件的开口独立描述', () => {
    const doors = [1, 5, 10].map((x, i) => opening(`door_${i}`, 'door', 'h', x, 8, 2))
    const bp = fixture([{ seed: room('r_main', '客厅', 6, 10), cells: rectangle(14, 8, 0, 8) },
      { seed: room('r_bed', '卧室', 6, 3), cells: rectangle(14, 8) }],
    [main('h', 6, 16), ...doors], [1, 2].map(x => floorItem(`plant_${x}`, 'pot_plant', 'r_main', x, 8)))
    const view = bakeDraftRoomPreview(bp, 'r_main')!.views.find(view => view.id === 'op_main')!
    expect(view.text).toContain('通往卧室的门（旁有2盆盆栽），2扇通往卧室的门')
  })

  it('隔断墙的内窗和同侧挂件分别合并，普通外门保留外门名词', () => {
    const windows = [3, 6].map((x, i) => opening(`win_${i}`, 'window', 'h', x, 4, 2))
    const doors = [3, 6].map((y, i) => opening(`door_${i}`, 'door', 'v', 16, y, 2))
    const art = [9, 11].map((x, i): Entity => ({
      id: `art_${i}`, catalogId: 'wall_art', name: '挂画', parentId: 'r_main', rotation: 0,
      mountedEdge: { axis: 'h', x, y: 4, facing: 'S' },
    }))
    const bp = fixture([{ seed: room('r_main', '展厅', 6, 8), cells: rectangle(16, 10) }],
      [main('h', 7, 10), ...windows, ...doors], art, [wall('split', 'h', 2, 4, 12)])
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toContain('隔断墙上开着2扇内窗')
    expect(text).toMatch(/隔断墙[^；。]*挂着2幅挂画/)
    expect(text).toContain('2扇外门')
  })

  it('一居室客厅南墙合并三扇窗，卧室与餐厅分别借光', () => {
    const { l1StaticPrompt, roomViews } = bake(starterOneBedroom(TEST_TIME))
    expect(roomViews.r_14!.from_op_11).toMatch(/正对面墙[^；]*开着3扇窗/)
    expect(l1StaticPrompt).toMatch(/^- 卧室（[^）]*，东玻璃门）/m)
    expect(l1StaticPrompt).toMatch(/^- 餐厅（[^）]*，北玻璃门）/m)
    expect(l1StaticPrompt).toMatch(/^- 厨房（[^）]*，西窗）/m)
    expect(l1StaticPrompt).toMatch(/^- 阳台（[^）]*，东侧栏杆采光、北侧栏杆采光）/m)
    expect(l1StaticPrompt).not.toMatch(/(?:卧室|餐厅)经两侧相对采光面/)
    expect([...l1StaticPrompt].length).toBeLessThanOrEqual(460)
  })

  it('玻璃推拉门只向有直接采光的邻房借光', () => {
    const bp = fixture([
      { seed: room('r_main', '甲厅', 2, 2), cells: rectangle(6, 6) },
      { seed: room('r_middle', '乙厅', 8, 2), cells: rectangle(6, 6, 6) },
      { seed: room('r_last', '丙厅', 14, 2), cells: rectangle(6, 6, 12) },
    ], [main('h', 2, 6), opening('glass_1', 'open_arch', 'v', 6, 1, 4), opening('glass_2', 'open_arch', 'v', 12, 1, 4)])
    const dark = bake(bp).l1StaticPrompt
    for (const name of ['甲厅', '乙厅', '丙厅']) expect(dark).toMatch(new RegExp(`^- ${name}（[^）]*，无窗）`, 'm'))
    bp.floors[0].openings.push(opening('outside_win', 'window', 'v', 0, 1, 2))
    const { l1StaticPrompt } = bake(bp)
    expect(l1StaticPrompt).toMatch(/^- 甲厅（[^）]*，西窗）/m)
    expect(l1StaticPrompt).toMatch(/^- 乙厅（[^）]*，西玻璃门）/m)
    expect(l1StaticPrompt).toMatch(/^- 丙厅（[^）]*，无窗）/m)
  })

  it('T-02 凹门厅扩宽发生在第 3 格，正交主卧不会误报弧形', () => {
    const bp = fixture([{ seed: room('r_main', '主卧', 5, 4, 'bedroom'), cells: [...rectangle(10, 10), ...rectangle(3, 3, 3, 10)] }],
      [main('h', 4, 13)])
    const info = inspect(bp)
    expect(info.probe).toMatchObject({ enteredViaNeck: true, point: { x: 4.5, y: 9.5 } })
    expect(info.isCurvedRoom).toBe(false)
    expect(info.zones).toHaveLength(1)
    expect(bake(bp).roomViews.r_main!.from_op_main).toMatch(/经门廊进入主卧/)
  })

  it('T-03 三面隐形分区按家具逐格扣除，完全堵塞则无入口且 L1/L2 一致', () => {
    const bp = virtualFixture(), info = inspect(bp, 'r_kitchen', vdiv), baked = bake(bp)
    expect(info.entry).toMatchObject({ id: vdiv, facing: 'S' })
    expect(info.entry.viewUnits).toHaveLength(3)
    expect(baked.defaultEntryDoor.r_kitchen).toBe(vdiv)
    expect(baked.shortestPathEntryMatrix.r_living!.r_kitchen).toMatchObject({ reachable: true, finalEntryDoorId: vdiv })
    const blocked = bake(virtualFixture(false, true))
    expect(blocked.defaultEntryDoor.r_kitchen).toBeNull()
    expect(blocked.roomViews.r_kitchen!.from_default).toMatch(/通往客厅的通道被家具挡住了/)
    expect(blocked.roomViews.r_living!.from_op_main).toMatch(/通往厨房的通道被家具挡住了/)
    expect(blocked.l1StaticPrompt).toContain('（通道受阻）')
    expect(blocked.shortestPathEntryMatrix.r_living!.r_kitchen).toMatchObject({ reachable: false, steps: null, finalEntryDoorId: null })
  })

  it('T-04 三方等长的虚线固定 E→S→W→N，双向独立挑选', () => {
    const bp = virtualFixture(true, false, true)
    expect(inspect(bp, 'r_kitchen', vdiv).entry.facing).toBe('E')
    expect(inspect(bp, 'r_living', vdiv).entry.facing).toBe('S')
  })

  it('两居室的玻璃推拉门在动线、邻房描述和双向入口视角中一致', () => {
    const bp = starterTwoBedroom(TEST_TIME)
    expect(validateBlueprint(bp)).toMatchObject({ ok: true, blockingErrors: [], warnings: [] })
    const { l1StaticPrompt, roomViews } = bake(bp)
    expect(l1StaticPrompt).toContain('厨房（玻璃推拉门通）')
    expect(l1StaticPrompt).toMatch(/^- 厨房（[^）]*，南玻璃门）/m)
    expect(roomViews.r_living!.from_op_main).toMatch(/^推开入户大门进入客厅，门开在靠左侧/)
    expect(roomViews.r_living!.from_op_main).toContain('通往厨房的玻璃推拉门')
    expect(roomViews.r_kitchen!.from_op_kitchen).toMatch(/^拉开玻璃推拉门进入厨房，门开在靠右侧/)
    expect(roomViews.r_living!.from_op_kitchen).toMatch(/^拉开玻璃推拉门进入客厅，门开在靠左侧/)
    expect(roomViews.r_bedroom!.from_op_bedroom).toMatch(/^推门进入主卧，门开在靠左侧/)
    expect(roomViews.r_study!.from_op_bedroom).toMatch(/^推门进入次卧书房，门开在靠右侧/)
    expect(l1StaticPrompt).not.toContain('门洞')
    for (const views of Object.values(roomViews)) {
      for (const text of Object.values(views)) expect(text).not.toContain('门洞')
    }
  })

  it('同一房间的隔断推拉门沿用旧图纸保存的两格跨度', () => {
    const bp = fixture([{ seed: room('r_main', '展厅', 2, 2), cells: rectangle(10, 8) }],
      [main('h', 4, 8), opening('op_partition', 'open_arch', 'v', 5, 2, 2)], [], [wall('partition', 'v', 5, 1, 5)])
    expect(bake(bp).roomViews.r_main!.from_op_main).toContain('一扇隔断玻璃推拉门')
  })

  it.each([[0, '，入口偏靠左侧'], [2, ''], [4, ''], [6, '，入口偏靠右侧']] as const)(
    '十格南墙的四格隐形分区从 x=%i 起，起手方位为「%s」', (x, suffix) => {
      const bp = fixture([{ seed: room('r_kitchen', '厨房', 5, 2), cells: rectangle(10, 8) },
        { seed: room('r_living', '客厅', x + 1, 9), cells: rectangle(4, 6, x, 8) }],
      [main('h', x + 1, 14)], [], [], (a, b) => a && b ? 'virtual_divider' : 'solid_wall')
      const text = bake(bp).roomViews.r_kitchen![`from_${vdiv}`]!
      expect(text.split('。')[0]).toBe(`步入厨房${suffix}`)
    })

  it('T-05 极小厕半格落点，中心马桶不是角落，中间小凳不吸墙', () => {
    const toilet = HOUSE_CATALOG.furniture.toilet!, stool = HOUSE_CATALOG.furniture.stool!
    // §11 mock: one-cell toilet and a free-standing (anchor) sample stool.
    const height = toilet.baseH, salience = stool.salience
    try {
      toilet.baseH = 1
      stool.salience = 60
      const bp = fixture([{ seed: room('r_main', '小方厕', 1, 1, 'bathroom'), cells: rectangle(3, 3) }], [main('h', 0, 3)],
        [floorItem('toilet', 'toilet', 'r_main', 1, 0), floorItem('stool', 'stool', 'r_main', 1, 1)])
      expect(inspect(bp).probe?.point).toEqual({ x: .5, y: 2.5 })
      const text = bake(bp).roomViews.r_main!.from_op_main!
      expect(text).toContain('正对面墙靠着马桶')
      expect(text).not.toContain('墙角的马桶')
      expect(text).toContain('房间正中摆着凳子')
    } finally { toilet.baseH = height; stool.salience = salience }
  })

  it('T-06 截墙后湿区独立，半格起点与单口绕行', () => {
    const bp = fixture([{ seed: room('r_main', '卫浴', 1, 4, 'bathroom'), cells: rectangle(3, 6) }],
      [main('h', 0, 6)], [floorItem('shower', 'shower', 'r_main', 0, 0)], [wall('wetwall', 'h', 0, 3, 2)])
    const info = inspect(bp)
    expect(info.probe?.point).toEqual({ x: .5, y: 5.5 })
    expect(info.zones).toHaveLength(2)
    expect(info.zones?.[1]).toMatchObject({ depth: 1, blockerKind: 'partition', activePortals: [expect.anything()] })
    expect(bake(bp).roomViews.r_main!.from_op_main).toMatch(/从隔断墙.*绕过.*淋浴间/)
  })

  it('T-07 圆形台阶与凸门用全房轮廓，单区环墙不撕裂', () => {
    const cells = rectangle(18, 18).filter(p => Math.hypot(p.x - 8.5, p.y - 8.5) <= 8.05)
    const bottom = Math.max(...cells.map(p => p.y))
    cells.push({ x: 8, y: bottom + 1 })
    const bp = fixture([{ seed: room('r_main', '圆厅', 8, 8), cells }], [main('h', 8, bottom + 2)],
      [floorItem('north', 'fridge', 'r_main', 8, 1), floorItem('west', 'fridge', 'r_main', 1, 8),
        floorItem('east', 'fridge', 'r_main', 16, 8), floorItem('south', 'sink', 'r_main', 8, 15)])
    const info = inspect(bp)
    expect(info.rdpEdges).toBeGreaterThanOrEqual(6)
    expect(info.diagonalRatio).toBeGreaterThanOrEqual(.30)
    expect(info.zones).toHaveLength(1)
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toContain('轮廓近似弧形')
    expect(text.split('门侧环墙')).toHaveLength(2)
    expect(text.indexOf('门侧环墙')).toBeGreaterThan(text.indexOf('右侧环墙'))
  })

  it('T-08 4×4 格闭孔分类为立柱，右转不会串接对角内孔', () => {
    const center = rectangle(4, 4, 5, 5), keys = new Set(center.map(cellKey))
    const cells = rectangle(14, 14).filter(p => !keys.has(cellKey(p)))
    const bp = fixture([{ seed: room('r_main', '柱厅', 7, 10), cells }, { cells: center }], [main('h', 6, 14, 2)])
    expect(inspect(bp).topology.structures).toMatchObject([{ id: 'ic_r_main_1', name: '立柱' }])
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toContain('房内立着立柱')
    expect(text).not.toContain('回字形')
    const diagonal = new Set([{ x: 1, y: 1 }, { x: 2, y: 2 }].map(cellKey))
    const loops = traceLoops(rectangle(4, 4).map(cellKey).filter(key => !diagonal.has(key)))
    expect(loops.map(value => value.area)).toEqual([16, -1, -1])
  })

  it('T-09 回字形双口并集后仅两区，中央卫生间门在桶 B', () => {
    const hole = rectangle(12, 12, 4, 4), holes = new Set(hole.map(cellKey)), hall = rectangle(20, 20).filter(p => !holes.has(cellKey(p)))
    const bp = fixture([{ seed: room('r_main', '展厅', 8, 16), cells: hall },
      { seed: room('r_wc', '卫生间', 8, 8, 'bathroom'), cells: hole }], [main('h', 9, 20, 2), opening('op_wc', 'door', 'h', 9, 4, 2)])
    const info = inspect(bp)
    expect(info.zones).toHaveLength(2)
    expect(info.zones?.[1]).toMatchObject({ depth: 1, turn: 'straight', blockerKind: 'inner_core' })
    expect(info.zones?.[1]?.activePortals).toHaveLength(2)
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toContain('回字形环状空间')
    expect(text).toContain('从两侧绕过中央墙体往里看')
    expect(text).toMatch(/中央封闭墙体.*通往卫生间的门/)
  })

})
