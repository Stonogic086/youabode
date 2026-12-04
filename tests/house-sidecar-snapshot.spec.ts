import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { newHouseData } from '../src/house/storage.ts'
import type { WallStyle } from '../src/house/types.ts'
import { readSnapshotScope, registerSnapshotScope, v1History } from '../src/house/v1-idempotency.ts'
import type { HouseV1SnapshotOptions } from '../src/house/v1-protocol.ts'
import { renderSnapshotRecentEvents } from '../src/house/v1-snapshot.ts'
import { direct, group, noon, okJson, wireFixture } from './house-sidecar.fixtures.ts'

const minute = 60_000, hour = 60 * minute
const remodelNotice = '你的房屋被重新装修了'
type Fixture = Awaited<ReturnType<typeof wireFixture>>

const snapshot = (f: Fixture, turnId: string, options?: HouseV1SnapshotOptions, scope = group, layout = 'split') =>
  okJson(f.machine('context', { scope, turnId, mode: 'snapshot', layout, snapshot: options }))
const eventLines = (block: string) => block.split('\n').filter(line => line.startsWith('[事件]'))
const diskFile = (f: Fixture, name: string) => readFile(join(f.dataDir, name), 'utf8')
const diskJson = async (f: Fixture, name: string) => JSON.parse(await diskFile(f, name))

async function diskDocuments(f: Fixture) {
  const files = (await readdir(f.dataDir)).filter(name => name.endsWith('.json'))
  return Object.fromEntries(await Promise.all(files.map(async name => [name, await diskFile(f, name)])))
}

async function remodel(f: Fixture, styles: Record<string, WallStyle>) {
  const blueprint = (await f.core.bootstrap()).publishedBlueprint!
  for (const [room, style] of Object.entries(styles)) {
    blueprint.floors[0].roomSeeds.find(seed => seed.name === room)!.wallStyle = style
  }
  await f.core.publish({ blueprint, expectedPublishedRevision: blueprint.revision })
}

it('renders schedule, wake and recovery events and folds only the short floor-to-anchor move', async () => {
  const f = await wireFixture({ features: ['move'] })
  await f.publish()
  const [awake, sleep] = (await f.core.bootstrap()).schedule!.slots
  await f.core.saveSchedule({ timeZone: 'Asia/Shanghai', slots: [
    { ...awake!, note: '准备早餐', idleEnterMinutes: 0, forceEnterMinutes: 0 },
    { ...sleep!, note: '睡前关灯', idleEnterMinutes: 2, forceEnterMinutes: 4 },
  ] })
  expect(await f.core.positionMove('editor', 'old', { activity: '翻阅旧书' })).toMatchObject({ ok: true })
  f.clock.now = Date.parse('2026-10-10T23:31:00+08:00')
  expect((await f.core.triggerForceWake('editor', '私聊来电者')).triggered).toBe(true)
  f.clock.now = Date.parse('2026-10-11T08:00:00+08:00')
  const morning = await snapshot(f, 'morning')
  expect(eventLines(morning.turnBlock)).toEqual([
    expect.stringContaining('睡觉 注：睡前关灯'),
    expect.stringContaining('手机铃声把你吵醒了，另有他人找你有急事'),
    expect.stringContaining('你放下手机，再次入睡'),
    expect.stringMatching(/08:00到现在 你醒了，.*注：准备早餐/u),
  ])
  expect(morning.turnBlock).not.toMatch(/翻阅旧书|私聊来电者|紧急唤醒/u)

  const move = (turnId: string, activity: string, anchor?: string) => okJson(f.machine('move', {
    scope: direct, turnId, callId: turnId, args: { room: '客厅', anchor, activity },
  }))
  expect((await move('floor', '在空地找书')).ok).toBe(true)
  f.clock.now += 2 * minute
  expect((await move('sofa', '坐下读书', '三人沙发')).ok).toBe(true)
  const stored = await diskFile(f, 'recent_activity_log.json')
  expect(JSON.parse(stored).entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'wake', summary: '紧急唤醒', activityText: expect.stringContaining('另有他人') }),
    expect.objectContaining({ kind: 'schedule', note: '准备早餐', wakePrefix: true }),
    expect.objectContaining({ kind: 'move', summary: '在空地找书', anchorName: null }),
  ]))
  const context = await snapshot(f, 'movement', { recentWindowHours: 1, maxRecentEvents: 2 })
  expect(context.turnBlock).toMatch(/^\[当前状态\]/u)
  expect(eventLines(context.turnBlock)).toEqual([
    expect.stringContaining('你醒了，'),
    expect.stringMatching(/08:02到现在 .*三人沙发坐下读书/u),
  ])
  expect(await diskFile(f, 'recent_activity_log.json')).toBe(stored)
  for (const options of [{ recentWindowHours: 0 }, { maxRecentEvents: 0 }]) {
    expect(eventLines((await snapshot(f, 'events-off', options)).turnBlock)).toEqual([])
  }
})

it('keeps the latest eight visible events by default and accepts legacy entries without optional fields', () => {
  const data = newHouseData()
  const times = [noon - 12 * hour - 1, noon - 12 * hour, ...Array.from({ length: 9 }, (_, i) => noon - (9 - i) * minute), noon + 1]
  data.recent.entries = times.map((at, i) => ({ id: String(i), occurredAt: new Date(at).toISOString(),
    kind: 'move', roomName: '客厅', anchorName: '沙发', summary: `活动-${i}` }))
  data.recent.entries.push({ ...data.recent.entries[0]!, occurredAt: 'invalid', summary: '无效时间' })
  const original = structuredClone(data.recent)
  const defaults = renderSnapshotRecentEvents(data, noon)
  expect(defaults).toHaveLength(8)
  expect(defaults[0]).toContain('活动-3')
  expect(defaults.at(-1)).toMatch(/到现在 .*活动-10$/u)
  const extended = renderSnapshotRecentEvents(data, noon, { maxRecentEvents: 20 })
  expect(extended).toHaveLength(10)
  expect(extended[0]).toMatch(/活动-1$/u)
  expect(data.recent).toEqual(original)
})

it('remembers a scope across days and three distinct turns without creating a delta ledger', async () => {
  const f = await wireFixture({ features: ['delta'] })
  await f.publish()
  expect((await snapshot(f, 'first')).turnBlock).not.toContain(remodelNotice)
  f.clock.now += 25 * hour
  await remodel(f, { 卧室: 'war_brick' })
  expect((await snapshot(f, 'new', undefined, direct)).turnBlock).not.toContain(remodelNotice)
  const first = await snapshot(f, 'changed-1')
  expect(first.turnBlock).toContain(`${remodelNotice}：卧室墙面改为伊拉克战损砖墙`)
  expect(first.turnBlock.indexOf('[事件]')).toBeGreaterThan(first.turnBlock.indexOf('[当前状态]'))
  expect(first.turnBlock.indexOf(remodelNotice)).toBeGreaterThan(first.turnBlock.lastIndexOf('[事件]'))
  const single = await snapshot(f, 'changed-1', undefined, group, 'singleTurn')
  expect(single.systemBlock).toBe('')
  expect(single.turnBlock.endsWith(first.turnBlock)).toBe(true)
  expect(await snapshot(f, 'changed-1')).toEqual(first)
  expect((await snapshot(f, 'changed-2')).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'changed-3')).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'changed-3')).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'changed-4')).turnBlock).not.toContain(remodelNotice)

  const index = await diskJson(f, 'active_sessions_index.json')
  expect(index.sessions).toEqual({})
  expect((await readdir(f.dataDir)).some(name => name.startsWith('session_ledger_'))).toBe(false)
  expect(await diskJson(f, 'idempotency.v1.json')).toMatchObject({ results: [], receipts: [] })
  const delta = await f.context('delta', 'new-delta')
  expect(delta.turnBlock).toContain('[当前状态]')
  expect(delta.turnBlock).not.toContain(remodelNotice)
  expect(delta.turnBlock).not.toContain('[事件]')
  expect(delta.receipt).toEqual(expect.any(String))
  const beforeSnapshot = await diskDocuments(f)
  const ledgerFile = Object.keys(beforeSnapshot).find(name => name.startsWith('session_ledger_'))!
  f.clock.now += minute
  expect(await snapshot(f, 'after-delta')).not.toHaveProperty('receipt')
  expect(await diskFile(f, ledgerFile)).toBe(beforeSnapshot[ledgerFile])
  expect(await diskFile(f, 'active_sessions_index.json')).toBe(beforeSnapshot['active_sessions_index.json'])
})

it('preserves independent sticky windows across restart and expires at the time limit', async () => {
  const f = await wireFixture()
  await f.publish()
  await snapshot(f, 'baseline')
  await snapshot(f, 'baseline', undefined, direct)
  await remodel(f, { 卧室: 'war_brick' })
  const startedAt = f.clock.now
  expect((await snapshot(f, 'group-1')).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'group-2')).turnBlock).toContain(remodelNotice)
  f.clock.now += 10 * minute
  expect((await snapshot(f, 'direct-1', undefined, direct)).turnBlock).toContain(remodelNotice)
  expect(Object.values((await diskJson(f, 'idempotency.v1.json')).snapshotScopes)).toEqual(expect.arrayContaining([
    expect.objectContaining({ sticky: { fromRevision: 1, targetRevision: 2, startedAt, expiresAt: startedAt + 30 * minute,
      shownTurns: 2, lastTurnId: 'group-2' } }),
  ]))
  await f.restart()
  expect((await snapshot(f, 'group-2')).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'group-3')).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'group-4')).turnBlock).not.toContain(remodelNotice)
  f.clock.now = startedAt + 40 * minute - 1
  expect((await snapshot(f, 'direct-1', undefined, direct)).turnBlock).toContain(remodelNotice)
  f.clock.now++
  expect((await snapshot(f, 'direct-1', undefined, direct)).turnBlock).not.toContain(remodelNotice)
})

it('merges consecutive publications from the first revision, renews the window and clears a net-zero diff', async () => {
  const f = await wireFixture()
  await f.publish()
  await snapshot(f, 'baseline')
  await remodel(f, { 卧室: 'war_brick' })
  expect((await snapshot(f, 'changed-1')).turnBlock).toContain('伊拉克战损砖墙')
  expect((await snapshot(f, 'changed-2')).turnBlock).toContain('伊拉克战损砖墙')
  f.clock.now += 20 * minute
  await remodel(f, { 卧室: 'beige', 厨房: 'purple' })
  const combined = await snapshot(f, 'changed-3')
  expect(combined.turnBlock).toContain(`${remodelNotice}：厨房墙面改为紫墙`)
  expect(combined.turnBlock).not.toMatch(/伊拉克战损砖墙|卧室墙面/u)
  f.clock.now += 11 * minute
  for (const turn of ['changed-4', 'changed-5']) {
    expect((await snapshot(f, turn)).turnBlock).toContain('厨房墙面改为紫墙')
  }
  await remodel(f, { 厨房: 'white' })
  expect((await snapshot(f, 'changed-5')).turnBlock).not.toContain(remodelNotice)
  expect((await snapshot(f, 'changed-6')).turnBlock).not.toContain(remodelNotice)
})

it('preserves the baseline with display off and keeps read-only evaluations out of the WAL', async () => {
  const f = await wireFixture()
  await f.publish()
  await snapshot(f, 'baseline')
  await remodel(f, { 卧室: 'war_brick' })
  expect((await snapshot(f, 'disabled', { remodelStickyTurns: 0 })).turnBlock).not.toContain(remodelNotice)
  f.clock.now += minute
  const before = await diskDocuments(f)
  expect((await snapshot(f, 'read-only', { touchActivity: false, remodelStickyTurns: 1 })).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'read-only', { touchActivity: false, remodelStickyMinutes: 0 })).turnBlock).not.toContain(remodelNotice)
  expect((await snapshot(f, 'unseen', { touchActivity: false }, direct)).turnBlock).not.toContain(remodelNotice)
  expect(await diskDocuments(f)).toEqual(before)
  expect((await snapshot(f, 'normal-1', { remodelStickyTurns: 1 })).turnBlock).toContain(remodelNotice)
  expect((await snapshot(f, 'normal-2', { remodelStickyTurns: 1 })).turnBlock).not.toContain(remodelNotice)
})

it('uses the ledger fallback when a scope’s baseline predates the retained L1 history', async () => {
  const f = await wireFixture()
  await f.publish()
  await snapshot(f, 'baseline')
  for (const style of ['red', 'blue', 'green', 'purple', 'gold', 'war_brick'] as const) await remodel(f, { 卧室: style })
  expect((await snapshot(f, 'changed')).turnBlock).toContain('你的房屋在此前经历过多次大幅翻新')
})

it('expires inactive scopes at seven days and caps the table with safe property ownership', () => {
  const data = newHouseData()
  const now = noon + 7 * 24 * hour
  const scopes = v1History(data, now).snapshotScopes ??= {}
  const state = { acknowledgedRevision: 1, lastActiveAt: now }
  expect(readSnapshotScope(scopes, '__proto__', now)).toBeUndefined()
  registerSnapshotScope(scopes, '__proto__', state)
  expect(Object.getPrototypeOf(scopes)).toBe(Object.prototype)
  expect(readSnapshotScope(scopes, '__proto__', now)).toBe(state)
  const expired = { ...state, lastActiveAt: noon }
  registerSnapshotScope(scopes, 'expired', expired)
  registerSnapshotScope(scopes, 'older', { ...state, lastActiveAt: noon + 1 })
  expect(readSnapshotScope(scopes, 'expired', now)).toBeUndefined()
  expect(Object.hasOwn(v1History(data, now).snapshotScopes!, 'expired')).toBe(false)
  for (let i = 0; i < 2047; i++) Object.defineProperty(scopes, `scope-${i}`, { value: state, enumerable: true, configurable: true })
  expect(Object.keys(v1History(data, now).snapshotScopes!)).toHaveLength(2048)
  expect(readSnapshotScope(scopes, 'older', now)).toBeUndefined()
  registerSnapshotScope(scopes, 'latest', { ...state, lastActiveAt: now + 1 })
  expect(Object.keys(scopes)).toHaveLength(2048)
  expect(Object.hasOwn(scopes, 'latest')).toBe(true)
})

async function scheduleDelayedSlot(f: Fixture) {
  const [awake, sleep] = (await f.core.bootstrap()).schedule!.slots
  await f.core.saveSchedule({ timeZone: 'Asia/Shanghai', slots: [awake!, {
    ...awake!, slotId: 'later', startTime: '12:01', activity: '弹琴', note: '练习新曲',
    idleEnterMinutes: 5, forceEnterMinutes: 15,
  }, sleep!] })
  return awake!.slotId
}

it('extends the idle deadline on snapshot turns until the scheduled hard deadline', async () => {
  const f = await wireFixture({ features: ['move'] })
  await f.publish()
  const oldSlot = await scheduleDelayedSlot(f)
  await snapshot(f, 'before')
  const forceAt = noon + 16 * minute
  for (const elapsed of [1, 4, 8, 12, 15]) {
    f.clock.now = noon + elapsed * minute
    const context = await snapshot(f, `chat-${elapsed}`)
    expect(context.turnBlock).toContain('调用position_move')
    const state = await diskJson(f, 'world_state.json')
    expect(state.agent.activeSlotId).toBe(oldSlot)
    expect(Date.parse(state.agent.lastReplyAt)).toBe(f.clock.now)
    expect(Date.parse(state.pendingTransition.idleDeadlineAt)).toBe(Math.min(f.clock.now + 5 * minute, forceAt))
    expect(Date.parse(state.pendingTransition.forceDeadlineAt)).toBe(forceAt)
  }
  f.clock.now = forceAt
  const settled = await snapshot(f, 'after')
  expect(settled.turnBlock).toContain('正在弹琴')
  expect(eventLines(settled.turnBlock)).toEqual([expect.stringMatching(/12:16到现在 .*弹琴 注：练习新曲/u)])
  expect(await diskJson(f, 'world_state.json')).toMatchObject({ agent: { activeSlotId: 'later' }, pendingTransition: null })
})

it('projects both stored and due events with touchActivity off without persisting a reply or any scope', async () => {
  const f = await wireFixture()
  await f.publish()
  await scheduleDelayedSlot(f)
  expect((await f.core.positionMove('editor', 'earlier', { activity: '整理曲谱' })).ok).toBe(true)
  const before = await diskDocuments(f)
  expect(before).not.toHaveProperty('idempotency.v1.json')
  expect(JSON.parse(before['world_state.json']!).agent.lastReplyAt).toBeNull()
  f.clock.now += 2 * minute
  const view = await snapshot(f, 'preview', { touchActivity: false })
  expect(view.turnBlock).toContain('正在弹琴')
  expect(eventLines(view.turnBlock)).toEqual([
    expect.stringContaining('整理曲谱'), expect.stringMatching(/12:01到现在 .*弹琴 注：练习新曲/u),
  ])
  expect(await diskDocuments(f)).toEqual(before)
})

it('returns empty contexts with either activity setting when the house is disabled', async () => {
  const f = await wireFixture()
  await f.publish()
  await f.core.updateConfig({ enabled: false })
  const before = await diskDocuments(f)
  for (const options of [undefined, { touchActivity: false }]) {
    expect(await snapshot(f, 'disabled', options)).toMatchObject({ systemBlock: '', turnBlock: '', images: [] })
  }
  expect(await diskDocuments(f)).toEqual(before)
})
