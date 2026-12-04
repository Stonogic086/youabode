import { expect, it } from 'vitest'
import { direct, group, okJson, wireFixture } from './house-sidecar.fixtures.ts'

it('executes a burst of identical move calls once and returns the original result from freshly opened storage', async () => {
  const f = await wireFixture({ features: ['move'] })
  await f.publish()
  const body = { scope: direct, turnId: 'turn', callId: 'call', args: { room: '阳台', activity: '看云' } }
  const moves = async () => (await f.core.state()).recentActivityLog.entries.filter(e => e.kind === 'move')
  const responses = await Promise.all(Array.from({ length: 8 }, () => okJson(f.machine('move', body))))
  expect(responses[0]).toMatchObject({ ok: true, moveType: 'room_change', feedbackText: expect.any(String) })
  expect(responses).toEqual(Array(8).fill(responses[0]))
  expect(await moves()).toHaveLength(1)
  await f.restart()
  const replay = { args: { activity: '看云', room: '阳台' }, callId: 'call', scope: direct, turnId: 'turn' }
  expect(await okJson(f.machine('move', replay))).toEqual(responses[0])
  expect((await f.machine('move', { ...body, args: { activity: '去散步' } })).status).toBe(409)
  expect((await f.machine('move', { ...body, turnId: 'different-turn' })).status).toBe(409)
  expect(await okJson(f.machine('move', { ...body, callId: 'help-call', args: {} }))).toMatchObject({ ok: true, moveType: 'help' })
  expect(await okJson(f.machine('move', { ...body, callId: 'invalid-call', args: { room: '月亮', activity: '看书' } }))).toMatchObject({ ok: false, moveType: 'rejected' })
  expect(await okJson(f.machine('move', { ...body, callId: 'call-2', args: { room: '客厅', activity: '喝水' } }))).toMatchObject({ ok: true, moveType: 'room_change' })
  expect(await okJson(f.machine('move', { ...body, callId: 'call-3', args: { activity: '休息' } }))).toMatchObject({ ok: true, moveType: 'activity' })
  await f.restart()
  expect(await okJson(f.machine('move', { ...body, callId: 'call-4', args: { room: '卧室', activity: '躺下' } }))).toMatchObject({ ok: false, moveType: 'rejected' })
  expect(await okJson(f.machine('move', { ...body, callId: 'help-after-limit', args: {} }))).toMatchObject({ ok: true, moveType: 'help' })
  expect(await moves()).toHaveLength(3)
  expect((await okJson(f.machine('meta'))).published).toBe(true)
  // Same strings in a distinct group are a new key, not a cached response or conflict.
  expect(await okJson(f.machine('move', { ...body, scope: group, args: { activity: '喝茶' } }))).toMatchObject({ ok: true })
  expect((await moves()).map(e => e.summary)).toEqual(['看云', '喝水', '休息', '喝茶'])
})

it('preserves unacknowledged deltas, commits only the frozen prefix, and replays a completed ack after restart', async () => {
  const f = await wireFixture({ features: ['delta', 'move'] })
  await f.publish()
  const old = await f.context('delta', 'abandoned')
  expect(old.receipt).toEqual(expect.any(String))
  expect(old).not.toHaveProperty('maxSeq')
  const move = (activity: string) => okJson(f.machine('move', { scope: direct, turnId: activity, callId: activity, args: { activity } }))
  await move('画树')
  const first = await f.context('delta', 'finished')
  expect(first.turnBlock).toMatch(/\[事件\][^\n]*画树/u)
  await move('弹琴')
  const unfinished = await f.context('delta', 'still-pending')
  expect(unfinished.turnBlock).toContain('画树')
  expect(unfinished.turnBlock).toContain('弹琴')
  const ack = { scope: group, turnId: 'finished', receipt: first.receipt, completedAt: new Date(f.clock.now).toISOString() }
  const complete = () => okJson(f.machine('complete', ack))
  await f.restart() // First use of this receipt must resolve from disk, not an in-memory handle.
  expect(await Promise.all([complete(), complete()])).toEqual([{ applied: true }, { applied: true }])
  await f.restart()
  expect(await complete()).toEqual({ applied: true })
  const tail = await f.context('delta', 'after-ack')
  expect(tail.turnBlock).not.toContain('画树')
  expect(tail.turnBlock).toContain('弹琴')
  expect((await f.machine('complete', { ...ack, completedAt: new Date(f.clock.now + 1000).toISOString() })).status).toBe(409)
})

it('rejects mismatched receipts, impossible clocks, expired or superseded projections without consuming a cursor', async () => {
  const f = await wireFixture({ features: ['delta'] })
  await f.publish()
  const delta = await f.context('delta', 'proof')
  const ack = { scope: group, turnId: 'proof', receipt: delta.receipt, completedAt: new Date(f.clock.now).toISOString() }
  for (const patch of [{ scope: direct }, { turnId: 'wrong' }, { receipt: `invalid-${delta.receipt}` },
    { completedAt: new Date(f.clock.now + 86_400_000).toISOString() }]) {
    expect((await f.machine('complete', { ...ack, ...patch })).status).toBe(409)
  }
  const unconsumed = await f.context('delta', 'unconsumed')
  expect(unconsumed.turnBlock).toEqual(delta.turnBlock)
  expect((await f.machine('complete', { ...ack, maxSeq: 999_999 })).status).toBe(400)
  await f.core.updateConfig({ enabled: false })
  await f.core.updateConfig({ enabled: true })
  expect((await f.machine('complete', ack)).status).toBe(409) // Same revision and clock, newly anchored ledger.
  const expiry = await f.context('delta', 'expire')
  f.clock.now += 24 * 60 * 60_000
  expect((await f.machine('complete', { ...ack, turnId: 'expire', receipt: expiry.receipt, completedAt: new Date(f.clock.now).toISOString() })).status).toBe(409)
  const current = await f.context('delta', 'rev-change')
  const blueprint = (await f.core.bootstrap()).publishedBlueprint!
  await f.core.publish({ blueprint, expectedPublishedRevision: blueprint.revision })
  expect((await f.machine('complete', { ...ack, turnId: 'rev-change', receipt: current.receipt,
    completedAt: new Date(f.clock.now).toISOString() })).status).toBe(409)
})

it('dispatches only exact commands on admitted shapes, and remembers the original ingress decision after publication and restart', async () => {
  const f = await wireFixture()
  const status = { scope: direct, eventId: 'same-id', shape: 'plain', addressed: false, text: '/状态' }
  const original = await okJson(f.machine('ingress', status))
  expect(original).toMatchObject({ decision: 'reply', replyText: expect.stringMatching(/未.*(?:配置|发布)/u) })
  await f.publish()
  await f.restart()
  expect(await okJson(f.machine('ingress', status))).toEqual(original)
  expect((await f.machine('ingress', { ...status, text: '/强制唤醒' })).status).toBe(409)
  const addressed = { ...status, scope: group, shape: 'addressedPlain', addressed: true }
  const reply = await okJson(f.machine('ingress', addressed))
  expect(reply.decision).toBe('reply')
  expect(reply.replyText).toBe((await f.core.queryStatus()).statusCommandReply)
  expect(reply.replyText).not.toBe(original.replyText)
  for (const [index, patch] of [{ shape: 'other' }, { addressed: false }, { text: '/状态详情' }, { text: '/房屋' }].entries()) {
    expect(await okJson(f.machine('ingress', { ...addressed, ...patch, eventId: `pass-${index}` }))).toEqual({ decision: 'pass' })
  }
  const schedule = (await f.core.bootstrap()).schedule!
  await f.core.saveSchedule({ timeZone: 'Asia/Shanghai', slots: schedule.slots.map(slot => ({ ...slot, dnd: true })) })
  expect((await f.core.queryStatus()).dnd).toBe(true)
  expect(await okJson(f.machine('ingress', { ...status, eventId: 'wake', text: '/强制唤醒' }))).toMatchObject({
    decision: 'reply', replyText: expect.stringContaining('当前接入未启用强制唤醒'),
  })
  expect((await f.core.queryStatus()).dnd).toBe(true)
})
