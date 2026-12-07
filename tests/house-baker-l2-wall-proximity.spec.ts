import { describe, expect, it } from 'vitest'
import { bakeHouse } from '../src/house/baker.js'
import { starterOneBedroom } from '../src/house/templates.js'
import type { Blueprint } from '../src/house/types.js'
import { fixture, floorItem, main, opening, rectangle, room, TEST_TIME } from './house-baker-l2-M1.fixtures.js'

const bake = (bp: Blueprint) => bakeHouse(bp, TEST_TIME)

describe('L2 靠墙、近墙与墙角烘焙规则', () => {
  it('一居室餐厅居中餐桌椅组走孤岛，墙角饮水机补齐墙角修饰，客厅居中茶几沙发不吸虚线', () => {
    const { roomViews } = bake(starterOneBedroom(TEST_TIME))
    const diningFromLiving = roomViews.r_27!.from_vdiv_r_14_r_27!
    expect(diningFromLiving).toBe(
      '步入餐厅。左手边墙与玄关开放式相连（旁有墙角的饮水机）；正对面墙通往厨房的玻璃推拉门；房间正中摆着带6把餐椅的餐桌（上面放着带花花瓶）。',
    )
    expect(roomViews.r_27!.from_op_46).toContain('右手边墙与玄关开放式相连（旁有墙角的饮水机）')
    expect(roomViews.r_27!.from_op_46).toContain('房间正中摆着带6把餐椅的餐桌（上面放着带花花瓶）')
    const livingFromBed = roomViews.r_14!.from_op_11!
    expect(livingFromBed).not.toContain('靠交界处摆着')
    expect(livingFromBed).toContain('房间正中摆着三人沙发')
    expect(livingFromBed).toContain('中段偏右摆着茶几')
  })

  it('组合家具按主体判靠墙，离墙一格按对侧净距/平局/虚线门禁与近墙动词区分', () => {
    // 餐桌主体贴东墙 + 三面围椅：主体贴墙仍判右手边墙靠着
    const flushDining = fixture([{ seed: room('r_main', '餐厅', 4, 3, 'dining_room'), cells: rectangle(8, 6) }],
      [main('h', 3, 6, 2)], [
        floorItem('table', 'dining_table', 'r_main', 6, 1),
        floorItem('c1', 'chair_dining', 'r_main', 5, 1, 270),
        floorItem('c2', 'chair_dining', 'r_main', 5, 4, 270),
      ])
    expect(bake(flushDining).roomViews.r_main!.from_op_main).toContain('右手边墙靠着带2把餐椅的餐桌')

    // 宽房单侧离实墙一格（对侧净距 >= 3）：用「近旁摆着」；窗前离墙一格用「窗前摆着」
    const nearWall = fixture([{ seed: room('r_main', '书房', 5, 5, 'study'), cells: rectangle(10, 8) }],
      [main('h', 4, 8, 2)], [floorItem('desk', 'desk_wood', 'r_main', 4, 1)])
    expect(bake(nearWall).roomViews.r_main!.from_op_main).toContain('正对面墙近旁摆着书桌')
    nearWall.floors[0].openings.push(opening('win_n', 'window', 'h', 4, 0, 2))
    expect(bake(nearWall).roomViews.r_main!.from_op_main).toContain('正对面墙开着一扇窗，窗前摆着书桌')

    // 两侧净距各 1 格居中不吸墙；两面正交墙等距等宽平局拒吸
    const centeredAndTied = fixture([{ seed: room('r_main', '展厅', 5, 3), cells: rectangle(10, 6) }],
      [main('h', 4, 6, 2)], [
        floorItem('sofa', 'sofa_3seat', 'r_main', 4, 1, 90),
        floorItem('sq', 'extensible_table', 'r_main', 1, 1),
      ])
    const tiedText = bake(centeredAndTied).roomViews.r_main!.from_op_main!
    expect(tiedText).toContain('房间正中摆着三人沙发')
    expect(tiedText).toContain('中段偏左摆着方形桌')
    expect(tiedText).not.toMatch(/靠着三人沙发|近旁摆着三人沙发|靠着方形桌|近旁摆着方形桌/)

    // 离隐形分区线 1 格不吸虚线；紧贴虚线保留「靠交界处摆着」
    const nearDivider = fixture([
      { seed: room('r_main', '客厅', 5, 5, 'living_room'), cells: rectangle(10, 8) },
      { seed: room('r_north', '餐厅', 5, -3, 'dining_room'), cells: rectangle(10, 4, 0, -4) },
    ], [main('h', 4, 8, 2)], [floorItem('desk', 'desk_wood', 'r_main', 4, 1)], [],
    (a, b) => a && b ? 'virtual_divider' : 'solid_wall')
    expect(bake(nearDivider).roomViews.r_main!.from_op_main).toContain('靠里正中摆着书桌')
    expect(bake(nearDivider).roomViews.r_main!.from_op_main).not.toContain('靠交界处摆着')
    nearDivider.floors[0].entities[0]!.y = 0
    expect(bake(nearDivider).roomViews.r_main!.from_op_main).toContain('靠交界处摆着书桌')
  })

  it('墙角前缀仅在两边正交物理墙都贴时生效，虚线角不标墙角，物理栏杆角保留墙角', () => {
    const bp = fixture([
      { seed: room('r_main', '展厅', 5, 4), cells: rectangle(10, 8) },
      { seed: room('r_west', '邻厅', -3, 4), cells: rectangle(4, 8, -4, 0) },
    ], [main('h', 4, 8, 2)], [
      floorItem('vdiv_corner', 'fridge', 'r_main', 0, 0),
      floorItem('near_corner', 'fridge', 'r_main', 9, 1),
      floorItem('true_corner', 'fridge', 'r_main', 9, 0),
    ], [], (a, b) => a && b ? 'virtual_divider' : 'solid_wall')
    const text = bake(bp).roomViews.r_main!.from_op_main!
    expect(text).toContain('墙角的展厅冰箱2')
    expect(text).not.toContain('墙角的展厅冰箱1')
    expect(text).not.toContain('墙角的展厅冰箱3')

    const balcony = fixture([{ seed: room('r_main', '阳台', 3, 3, 'balcony'), cells: rectangle(6, 6) }],
      [main('h', 2, 6, 2)], [floorItem('plant', 'pot_plant', 'r_main', 5, 0)], [],
      (a, b) => !a || !b ? 'solid_wall' : 'solid_wall')
    for (const edge of balcony.floors[0].edges) {
      if (edge.axis === 'v' && edge.x === 6) edge.kind = 'railing'
    }
    expect(bake(balcony).roomViews.r_main!.from_op_main).toContain('墙角的盆栽')
  })
})
