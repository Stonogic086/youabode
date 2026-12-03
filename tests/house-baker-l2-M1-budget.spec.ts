import { describe, expect, it } from 'vitest'
import { bakeHouse, computeHouseDiff, HouseBakeError } from '../src/house/baker.js'
import { formatLocalIso } from '../src/house/house-time.js'
import { starterOneBedroom, starterTwoBedroom } from '../src/house/templates.js'
import type { Blueprint } from '../src/house/types.js'
import { fixture, floorItem, main, opening, rectangle, room, TEST_TIME } from './house-baker-l2-M1.fixtures.js'

const bake = (blueprint: Blueprint) => bakeHouse(blueprint, TEST_TIME)

function largeHome(): Blueprint {
  const types = ['living_room', 'kitchen', 'bedroom', 'study', 'dining_room', 'balcony', 'hallway', 'storage', 'guest_room', 'other'] as const
  const slots = Array.from({ length: 20 }, (_, i) => ({ id: `r_${i}`, x: i % 5 * 12, y: Math.floor(i / 5) * 15 }))
  const regions = slots.map(({ id, x, y }, i) => ({ cells: rectangle(12, 15, x, y),
    seed: room(id, `空间${i + 1}`, x + 5, y + 5, types[Math.floor(i / 2)]!) }))
  const doors = [main('h', 2, 0, 2), ...slots.slice(1).map(({ x, y }, i) => x > 0 ?
    opening(`op_${i}`, 'door', 'v', x, y + 6, 2) : opening(`op_${i}`, 'door', 'h', x + 4, y, 2))]
  const entities = slots.flatMap(({ id, x, y }, i) => Array.from({ length: 10 }, (_, j) =>
    floorItem(`piece_${i}_${j}`, 'fridge', id, x + 1 + j % 5 * 2, y + (j < 5 ? 2 : 11), 0, { name: `小冰箱${j}` })))
  return fixture(regions, doors, entities)
}

describe('烘焙产物、隔离与预算', () => {
  it.each([['一居', starterOneBedroom, 7], ['两居', starterTwoBedroom, 6]] as const)('样板房真实产物及确定性（%s）', (_name, starter, count) => {
    const input = starter(TEST_TIME), before = structuredClone(input)
    const result = bake(input)
    expect(input).toEqual(before)
    expect(bake(input)).toEqual(result)
    expect(Object.keys(result.rooms)).toHaveLength(count)
    expect(Object.keys(result.roomViews)).toHaveLength(count)
    expect(result.sourceBlueprintId).toBe(input.blueprintId)
    expect(result.bakedAt).toBe(TEST_TIME)
    expect(result.mainEntranceRoomId).toBeTruthy()
    expect(result.l1StaticPrompt).toMatch(/【你住在这样一间房子里】.*【房间动线】.*【布局特点】/s)
    for (const id of Object.keys(result.rooms)) {
      const entry = result.defaultEntryDoor[id] ?? 'default'
      expect(result.roomViews[id]?.[`from_${entry}`]).toBeTruthy()
      expect(result.blockedAnchors[id]?.[entry]).toEqual(expect.any(Array))
      expect(result.shortestPathEntryMatrix[result.mainEntranceRoomId]![id]!.reachable).toBe(true)
    }
    expect(Object.values(result.furnitureViews).length).toBeGreaterThan(1)
    expect(computeHouseDiff(result.diffFingerprint, result.diffFingerprint)).toBeNull()
  })

  it('备注、隐藏实体及隐藏父件的桌面子件不进入任何烘焙字段或 Diff', () => {
    const base = fixture([{ seed: room('r_main', '客厅', 1, 1, 'living_room'), cells: rectangle(12, 12) }],
      [main('h', 3, 12, 2)], [floorItem('desk', 'desk_wood', 'r_main', 2, 2)])
    const changed = structuredClone(base), floor = changed.floors[0]
    floor.roomSeeds[0]!.note = '房间秘密哨兵'
    floor.entities[0]!.note = '家具秘密哨兵'
    floor.entities.push(floorItem('secret', 'desk_wood', 'r_main', 3, 11, 0, { hidden: true, name: '隐匿秘密哨兵' }),
      { id: 'secret_child', catalogId: 'coffee_machine', name: '桌面秘密哨兵', parentId: 'secret', localX: 0, localY: 0, rotation: 0 })
    const original = bake(base), result = bake(changed)
    expect(result).toEqual(original)
    expect(JSON.stringify(result)).not.toMatch(/秘密哨兵|secret_child/)
    expect(computeHouseDiff(original.diffFingerprint, result.diffFingerprint)).toBeNull()
  })

  it('满幅 60×60、20 房及 200 家具的 L1 次要空间折叠与全量烘焙预算', () => {
    const bp = largeHome(), result = bake(bp)
    expect(Object.keys(result.rooms)).toHaveLength(20)
    expect(Object.keys(result.furnitureViews)).toHaveLength(200)
    expect(Object.values(result.roomCells).flat()).toHaveLength(3600)
    expect(result.l1StaticPrompt).toMatch(/其余次要空间（含.+共8间）已折叠/)
    // No project tokenizer. A conservative one Unicode code point per Chinese token proxy
    // counts text and punctuation, rather than using the optimistic UTF-8 byte/4 estimate.
    expect([...result.l1StaticPrompt].length).toBeLessThanOrEqual(530)
    expect(result.l1StaticPrompt.match(/：小冰箱0等。/g)).toHaveLength(12)
    expect(result.l1StaticPrompt.split('【布局特点】')[1]?.match(/^- /gm)?.length ?? 0).toBeLessThanOrEqual(5)
    const time = (input: Blueprint) => {
      const samples = Array.from({ length: 7 }, () => {
        const start = performance.now()
        bake(input)
        return performance.now() - start
      }).sort((a, b) => a - b)
      return samples[3]!
    }
    const normal = starterOneBedroom(TEST_TIME)
    const normalLength = [...bake(normal).l1StaticPrompt].length
    expect(normalLength).toBeLessThanOrEqual(460)
    const typicalMs = time(normal), fullMs = time(bp)
    console.info(`bake metrics: ${normalLength}/${[...result.l1StaticPrompt].length} L1 code points; ${typicalMs.toFixed(2)} ms starter; ${fullMs.toFixed(2)} ms 60x60`)
    expect(typicalMs).toBeLessThan(5)
    expect(fullMs).toBeLessThan(50)
  })

  it('Diff 报搬家、材质、聚合变化与最多十条', () => {
    const before = bake(largeHome()).diffFingerprint, after = structuredClone(before)
    const moved = after.anchors[0]!
    moved.roomId = after.rooms[1]!.id
    moved.roomName = after.rooms[1]!.name
    after.rooms[0]!.wallStyle = 'gold'
    after.anchors[1]!.memberIds.push('new_member')
    after.anchors[1]!.displayName = '成组冰箱'
    for (const anchor of after.anchors.slice(2, 20)) anchor.displayName += '新'
    const diff = computeHouseDiff(before, after)!
    expect(diff).toMatch(/墙面改为纯金墙面.*搬到了.*重新拼接为成组冰箱.*其余细节微调略/)
    expect(diff.split('；')).toHaveLength(11)
  })

  it('空 shape 返回结构化校验失败，默认烘焙时刻保留本地偏移', () => {
    expect(() => bakeHouse({ floors: [] } as unknown as Blueprint)).toThrow(HouseBakeError)
    try { bakeHouse(null as unknown as Blueprint) } catch (error) {
      expect(error).toBeInstanceOf(HouseBakeError)
      expect((error as HouseBakeError).validation.blockingErrors[0]?.code).toBe('invalid_blueprint_shape')
    }
    const instant = Date.parse('2026-11-30T16:00:00.123Z'), timestamp = formatLocalIso(instant)
    expect(timestamp).toMatch(/\.123[+-]\d{2}:\d{2}$/)
    expect(Date.parse(timestamp)).toBe(instant)
    expect(bakeHouse(starterOneBedroom(TEST_TIME)).bakedAt).toMatch(/[+-]\d{2}:\d{2}$/)
  })
})
