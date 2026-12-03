import { expect, it } from 'vitest'
import { computeHouseDiff } from '../src/house/baker-diff.ts'
import type { DiffAnchorFingerprint, DiffFingerprint, DiffRoomFingerprint } from '../src/house/types.ts'

function dining(id: string): DiffRoomFingerprint {
  return { id, name: '餐厅', type: 'dining_room', areaSqm: 8, reachable: true, wallStyle: 'white', flooring: null }
}
const living: DiffRoomFingerprint = { ...dining('r_living'), name: '客厅', type: 'living_room' }
function anchor(room: DiffRoomFingerprint, id: string): DiffAnchorFingerprint {
  return { id, roomId: room.id, roomName: room.name, displayName: id, memberIds: [id], isBlocked: false }
}
function fingerprint(rooms: DiffRoomFingerprint[], anchors: DiffAnchorFingerprint[] = [],
  blockedTransitions: DiffFingerprint['blockedTransitions'] = []): DiffFingerprint {
  return { houseName: '家', rooms, anchors, blockedTransitions }
}

it('重绘餐厅保留原餐桌，报告真正增减和跨房间迁入、迁出的家具', () => {
  const old = dining('r_1'), next = dining('r_9')
  const before = fingerprint([old, living], [anchor(old, '餐桌'), anchor(old, '旧椅'), anchor(old, '茶几'), anchor(living, '钢琴')])
  const after = fingerprint([next, living], [anchor(next, '餐桌'), anchor(next, '新椅'), anchor(living, '茶几'), anchor(next, '钢琴')])
  expect(computeHouseDiff(before, after)).toBe('餐厅移走了旧椅；茶几搬到了客厅；钢琴搬到了餐厅；餐厅新增新椅')
})

it('同名同类多对少按 ID 配对，反向比较保留多出的新增；已有 ID 优先', () => {
  const r1 = dining('r_1'), r2 = dining('r_2'), r3 = dining('r_3'), r9 = dining('r_9'), stable = dining('r_0')
  const before = fingerprint([r3, stable, r2, r1], [anchor(r1, '桌一'), anchor(r2, '桌二'), anchor(r3, '旧椅'), anchor(stable, '旧几')])
  const r8 = dining('r_8')
  const after = fingerprint([r9, stable, r8], [anchor(r8, '桌一'), anchor(r9, '桌二'), anchor(stable, '旧几')])
  expect(computeHouseDiff(before, after)).toBe('移除了餐厅')
  expect(computeHouseDiff(after, before)).toBe('新增餐厅')
})

it('仅名称或仅类型相同，均保留房间增删', () => {
  const before = fingerprint([dining('r_1')])
  expect(computeHouseDiff(before, fingerprint([{ ...dining('r_9'), type: 'other' }]))).toBe('新增餐厅；移除了餐厅')
  expect(computeHouseDiff(before, fingerprint([{ ...dining('r_9'), name: '饭厅' }]))).toBe('新增饭厅；移除了餐厅')
})

it('重绘两端后阻塞通路保持方向；忽略失效旧引用，报告真正的恢复和新阻塞', () => {
  const old = dining('r_1'), next = dining('r_9'), newLiving = { ...living, id: 'new_living' }
  const blocked = (fromRoomId: string, toRoomId: string, reason = '通道不通') => ({ fromRoomId, toRoomId, reason })
  const before = fingerprint([old, living], [], [blocked(old.id, living.id), blocked('missing', living.id)])
  const after = fingerprint([next, newLiving], [], [blocked(next.id, newLiving.id)])
  expect(computeHouseDiff(before, after)).toBeNull()
  after.blockedTransitions = [blocked(next.id, newLiving.id, '门口被堵')]
  expect(computeHouseDiff(before, after)).toBe('从餐厅出发，门口被堵')
  after.blockedTransitions = [blocked(newLiving.id, next.id)]
  expect(computeHouseDiff(before, after)).toBe('从客厅出发，通道不通；餐厅到客厅恢复畅通')
})

it('已配对房间继续报告面积、墙面与入户连通变化', () => {
  const before = fingerprint([dining('r_1')])
  const after = fingerprint([{ ...dining('r_9'), areaSqm: 9, wallStyle: 'gold', reachable: false }])
  expect(computeHouseDiff(before, after)).toBe('餐厅面积改为9㎡，墙面改为纯金墙面；餐厅暂时与入户厅不通')
})
