import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { direct, group, okJson, wireFixture } from './house-sidecar.fixtures.ts'

const night = Date.parse('2026-10-10T23:50:00+08:00')
const morning = Date.parse('2026-10-11T08:00:00+08:00')
const minute = 60_000
const fixture = (features = ['cmd', 'move', 'l2']) => wireFixture({ features })
type Fixture = Awaited<ReturnType<typeof fixture>>
const state = (f: Fixture, scope = direct) => okJson(f.machine('l2/state', { scope }))
const ready = (f: Fixture) => okJson(f.machine('l2/ready'))
const ingress = (f: Fixture, eventId: string, text: string, scope = direct, epoch = 0, addressed = true) =>
  f.machine('l2/ingress', { scope, epoch, eventId, addressed, text })
const claim = (f: Fixture, requestId: string, scope = direct, trigger = 'background', epoch = 0) =>
  f.machine('l2/claim', { scope, epoch, requestId, trigger })
const settle = (f: Fixture, receipt: string, outcome: string, scope = direct, epoch = 0) =>
  f.machine('l2/settle', { scope, epoch, receipt, outcome })
const wake = (f: Fixture, eventId: string, scope = direct, actorLabel = '测试唤醒者') =>
  f.machine('l2/wake', { scope, epoch: 0, eventId, actorLabel, claimPending: true })

async function setTime(f: Fixture, time: number) {
  f.clock.now = time
  await f.core.queryStatus()
}

async function expectCode(result: Promise<Response>, status: number, code: string) {
  const response = await result
  expect(response.status).toBe(status)
  expect(await response.json()).toEqual({ code })
}

it('negotiates L2 without changing legacy commands or exposing its mailbox to cookies or logs', async () => {
  const old = await fixture(['cmd'])
  expect((await okJson(old.machine('meta'))).features).not.toHaveProperty('l2')
  expect(await okJson(old.machine('meta'))).not.toHaveProperty('l2Options')
  await expectCode(old.machine('l2/ready'), 403, 'feature_disabled')
  const logs: string[] = []
  const f = await wireFixture({ features: ['l2', 'cmd'], log: entry => logs.push(JSON.stringify(entry)) })
  expect(await okJson(f.machine('meta'))).toMatchObject({ apiMajor: 1,
    features: { events: false, l2: true, cmd: true }, l2Options: { claimLimit: true } })
  await expectCode(f.raw('/v1/l2/ready', { headers: { cookie: await f.login() } }), 401, 'unauthorized')
  await expectCode(f.machine('events'), 403, 'feature_disabled')
  await expectCode(f.machine('l2/state'), 405, 'method_not_allowed')
  await expectCode(f.machine('l2/state', { scope: direct, extra: true }), 400, 'invalid_request')
  expect(await state(f)).toEqual({ enabled: true, published: false, dnd: false, isSleep: false, forceWakeWindow: false, epoch: 0 })
  expect(await ready(f)).toEqual({ scopes: [] })
  expect(await okJson(f.machine('ingress', {
    scope: direct, eventId: 'old-host', shape: 'plain', addressed: true, text: '/强制唤醒',
  }))).toEqual({ decision: 'reply', replyText: '当前接入未启用强制唤醒' })
  expect(await readdir(f.dataDir)).not.toContain('mailbox.v1.json')
  await f.publish()
  await setTime(f, night)
  expect(await okJson(ingress(f, 'test-hold', '模拟来信正文'))).toEqual({ decision: 'held' })
  expect(logs.some(entry => entry.includes('l2/ingress'))).toBe(true)
  expect(logs.join('\n')).not.toMatch(/模拟来信正文|bot:persona|test-hold/u)
})

it('persists silent admission in arrival order, and exposes separate background queues at natural wake', async () => {
  const f = await fixture()
  await f.publish()
  expect(await okJson(ingress(f, 'awake', '醒着时照常聊天'))).toEqual({ decision: 'pass' })
  await setTime(f, night)
  expect(await state(f)).toMatchObject({ dnd: true, isSleep: true })
  expect(await okJson(ingress(f, 'ambient', '群聊路过', group, 0, false))).toEqual({ decision: 'pass' })
  expect(await okJson(ingress(f, 'same-id', '这是私聊第一条'))).toEqual({ decision: 'held' })
  expect(await okJson(ingress(f, 'same-id', '这是独立的群聊留言', group))).toEqual({ decision: 'held' })
  expect(await okJson(ingress(f, 'second', '这是私聊第二条'))).toEqual({ decision: 'held' })
  expect(await okJson(claim(f, 'too-early', direct, 'inbound'))).toEqual({ batch: null })
  expect(await ready(f)).toEqual({ scopes: [] })

  await f.restart()
  expect(await okJson(ingress(f, 'same-id', '这是私聊第一条'))).toEqual({ decision: 'held' })
  await expectCode(ingress(f, 'same-id', '同标识改正文'), 409, 'idempotency_conflict')
  expect(await state(f)).toMatchObject({ dnd: true })
  await setTime(f, morning)
  expect(await ready(f)).toEqual({ scopes: [{ scope: direct, epoch: 0 }, { scope: group, epoch: 0 }] })
  const [first, other] = await Promise.all(['auto-1', 'auto-2'].map(id => okJson(claim(f, id))))
  const batch = first.batch ?? other.batch
  expect([first.batch, other.batch].filter(Boolean)).toHaveLength(1)
  expect(batch.messages).toEqual([
    { receivedAt: new Date(night).toISOString(), text: '这是私聊第一条' },
    { receivedAt: new Date(night).toISOString(), text: '这是私聊第二条' },
  ])
  const requestId = first.batch ? 'auto-1' : 'auto-2'
  await f.restart()
  expect(await okJson(claim(f, requestId))).toEqual({ batch })
  await expectCode(settle(f, batch.receipt, 'delivered', group), 409, 'invalid_delivery_receipt')
  expect(await okJson(settle(f, batch.receipt, 'delivered'))).toEqual({ applied: true })
  expect(await okJson(settle(f, batch.receipt, 'delivered'))).toEqual({ applied: true })
  await expectCode(settle(f, batch.receipt, 'defer'), 409, 'idempotency_conflict')
  expect(await okJson(ingress(f, 'same-id', '这是私聊第一条'))).toEqual({ decision: 'held' })
  expect(await ready(f)).toEqual({ scopes: [{ scope: group, epoch: 0 }] })
  await f.restart('rotated-fixture')
  expect(await ready(f)).toEqual({ scopes: [] })
  expect(await okJson(claim(f, 'different-owner', group, 'inbound'))).toEqual({ batch: null })
})

it.each(['explicitly deferred', 'lease expired'])('leaves a failed background attempt for the next real inbound turn (%s)', async cause => {
  const f = await fixture()
  await f.publish()
  await setTime(f, night)
  await okJson(ingress(f, 'keep', '等下次来信再补回'))
  await setTime(f, morning)
  const { batch } = await okJson(claim(f, 'background'))
  if (cause === 'explicitly deferred') {
    expect(await okJson(settle(f, batch.receipt, 'defer'))).toEqual({ applied: true })
  } else {
    await setTime(f, Date.parse(batch.expiresAt))
    await expectCode(settle(f, batch.receipt, 'delivered'), 409, 'invalid_delivery_receipt')
  }
  await f.restart()
  expect(await ready(f)).toEqual({ scopes: [] })
  expect(await okJson(claim(f, 'another-background'))).toEqual({ batch: null })
  const next = await okJson(claim(f, 'after-rejection', direct, 'inbound'))
  expect(next.batch.receipt).not.toBe(batch.receipt)
  expect(next.batch.messages).toEqual(batch.messages)
  await okJson(settle(f, next.batch.receipt, 'delivered'))
  expect((await okJson(claim(f, 'last', direct, 'inbound'))).batch).toBeNull()
})

it('forces wake and claims the caller batch atomically, with no proactive dispatch to other scopes during the temporary window', async () => {
  const f = await fixture()
  await f.publish()
  await setTime(f, night)
  await okJson(ingress(f, 'd', '私聊积压'))
  await okJson(ingress(f, 'g', '群聊积压', group))
  const result = await okJson(wake(f, 'wake-one'))
  expect(result).toMatchObject({ triggered: true, wakeText: expect.stringContaining('测试唤醒者'),
    batch: { messages: [expect.objectContaining({ text: '私聊积压' })] } })
  expect(await okJson(wake(f, 'wake-one'))).toEqual(result)
  await expectCode(wake(f, 'wake-one', direct, '换一个唤醒名'), 409, 'idempotency_conflict')
  expect(await okJson(wake(f, 'wake-again'))).toEqual({ triggered: false, replyText: '无需唤醒' })
  expect(await state(f)).toMatchObject({ dnd: false, forceWakeWindow: true })
  expect(await ready(f)).toEqual({ scopes: [] })
  expect(await okJson(claim(f, 'group-background', group))).toEqual({ batch: null })
  expect((await okJson(claim(f, 'group-inbound', group, 'inbound'))).batch.messages)
    .toEqual([expect.objectContaining({ text: '群聊积压' })])
  await okJson(settle(f, result.batch.receipt, 'delivered'))
  expect(await okJson(wake(f, 'wake-one'))).not.toHaveProperty('batch')
  await setTime(f, night + 16 * minute)
  expect(await state(f)).toMatchObject({ dnd: true, isSleep: true, forceWakeWindow: false })
})

it('retires only the old epoch on a committed conversation change and reseeds room context', async () => {
  const f = await fixture(['delta', 'l2'])
  await f.publish()
  await setTime(f, night)
  const delta = await f.context('delta', 'before-switch', direct)
  await okJson(ingress(f, 'old-d', '要撤下的旧留言'))
  await okJson(ingress(f, 'other-g', '留在群里的留言', group))
  const result = await okJson(wake(f, 'wake-before-switch'))
  const reset = (epoch = 0, changeId = 'next-conversation') => f.machine('l2/reanchor', { scope: direct, epoch, changeId })
  const reanchored = await okJson(reset())
  expect(reanchored).toMatchObject({ epoch: 1, anchorText: expect.stringContaining('[当前状态]') })
  expect(reanchored.anchorText).not.toContain('要撤下的旧留言')
  await f.restart()
  expect(await okJson(reset())).toEqual(reanchored)
  expect(await okJson(reset(1))).toEqual(reanchored)
  await expectCode(reset(0, 'stale-change'), 409, 'stale_epoch')
  await expectCode(settle(f, result.batch.receipt, 'delivered'), 409, 'stale_epoch')
  await expectCode(ingress(f, 'old-too-late', '上一轮迟到消息'), 409, 'stale_epoch')
  await expectCode(f.machine('complete', { scope: direct, turnId: 'before-switch', receipt: delta.receipt,
    completedAt: new Date(f.clock.now).toISOString() }), 409, 'invalid_receipt')
  expect(await state(f)).toMatchObject({ epoch: 1 })
  expect(await okJson(claim(f, 'new', direct, 'inbound', 1))).toEqual({ batch: null })
  expect((await okJson(claim(f, 'isolated', group, 'inbound'))).batch.messages)
    .toEqual([expect.objectContaining({ text: '留在群里的留言' })])
  expect(await f.context('snapshot', 'new-conversation', direct)).toMatchObject({ turnBlock: expect.stringContaining('[当前状态]') })
})

it('adopts an optional positive claim limit while preserving FIFO, legacy batches, and replay', async () => {
  const f = await fixture()
  await f.publish()
  await setTime(f, night)
  const messages = Array.from({ length: 24 }, (_, i) => `留言 ${i + 1}`)
  for (const text of messages) {
    await okJson(ingress(f, text, text))
    await okJson(ingress(f, text, text, group))
  }
  const wakeWithLimit = (limit: number) => f.machine('l2/wake', {
    scope: direct, epoch: 0, eventId: 'whole-wake', claimPending: true, limit,
  })
  await expectCode(wakeWithLimit(0), 400, 'invalid_request')
  const wake = await okJson(wakeWithLimit(1e100))
  expect(wake.batch.messages.map((item: { text: string }) => item.text)).toEqual(messages)
  await f.restart()
  expect(await okJson(wakeWithLimit(1e100))).toEqual(wake)
  await expectCode(wakeWithLimit(24), 409, 'idempotency_conflict')
  const { batch } = await okJson(claim(f, 'legacy', group, 'inbound'))
  expect(batch.messages).toHaveLength(15)
  await okJson(settle(f, batch.receipt, 'delivered', group))
  const claimWithLimit = (requestId: string, limit: number) => f.machine('l2/claim', {
    scope: group, epoch: 0, requestId, trigger: 'inbound', limit,
  })
  await expectCode(claimWithLimit('whole-claim', 0.5), 400, 'invalid_request')
  const remaining = await okJson(claimWithLimit('whole-claim', 100))
  expect(remaining.batch.messages.map((item: { text: string }) => item.text)).toEqual(messages.slice(15))
  await expectCode(claimWithLimit('whole-claim', 9), 409, 'idempotency_conflict')
  await okJson(settle(f, remaining.batch.receipt, 'delivered', group))
  await expectCode(claimWithLimit('whole-claim', 9), 409, 'idempotency_conflict')
  expect(await okJson(claimWithLimit('whole-claim', 100))).toEqual({ batch: null })
})

it('rejects overflow before acknowledging and removes expired bodies from private storage', async () => {
  const f = await fixture()
  await f.publish()
  await setTime(f, night)
  for (let i = 0; i < 24; i++) {
    await okJson(ingress(f, 'row-' + i, '测试正文-' + i))
  }
  await expectCode(ingress(f, 'overflow', '不应被误报为暂存成功'), 409, 'mailbox_full')
  const path = join(f.dataDir, 'mailbox.v1.json')
  expect(await readFile(path, 'utf8')).toContain('测试正文-0')
  expect(await readFile(path, 'utf8')).not.toContain('暂存成功')
  await setTime(f, night + 7 * 24 * 60 * minute)
  expect(await readdir(f.dataDir)).not.toContain('mailbox.v1.json')
  expect(await ready(f)).toEqual({ scopes: [] })
})
