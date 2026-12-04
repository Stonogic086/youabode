import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bakeHouse } from '../src/house/baker.js'
import { HouseCore, type HouseCoreEvent } from '../src/house/core.js'
import { alignSchedule, initialWorld, nextScheduleDeadline, settleSchedule } from '../src/house/fsm.js'
import { formatLocalIso } from '../src/house/house-time.js'
import { newHouseData } from '../src/house/storage.js'
import { defaultSchedule, reanchorSchedule, slotPlace } from '../src/house/reanchor.js'
import { starterOneBedroom } from '../src/house/templates.js'
import type { BakedHouse, Schedule } from '../src/house/types.js'

const directories: string[] = []
const cores: HouseCore[] = []
const time = (hour: number, minute = 0, day = 1) => new Date(2026, 11, day, hour, minute).getTime()

async function fixture(start = time(12), setup?: (core: HouseCore) => Promise<void>) {
  let now = start
  const dataDir = await mkdtemp(join(tmpdir(), 'house-fsm-'))
  directories.push(dataDir)
  const core = new HouseCore({ dataDir, now: () => now })
  cores.push(core)
  await core.start()
  await core.publish({ blueprint: starterOneBedroom(), expectedPublishedRevision: 0 })
  await setup?.(core)
  return { core, dataDir, at: (value: number) => { now = value }, now: () => now }
}

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.stop()))
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function eventTape(core: HouseCore): Promise<HouseCoreEvent[]> {
  const result: HouseCoreEvent[] = []
  core.subscribe(event => result.push(event))
  return result
}

const dndEnds = (events: HouseCoreEvent[]) => events.filter(event => event.type === 'dnd.ended').length

async function editWakeDay(core: HouseCore, changes: Partial<Schedule['slots'][number]> = {}): Promise<void> {
  const schedule = (await core.bootstrap()).schedule!
  await core.saveSchedule({ expectedUpdatedAt: schedule.updatedAt, slots: schedule.slots.map(slot => slot.isSleep ? slot : { ...slot, ...changes }) })
}

describe('House hard schedule and DND', () => {
  it.each([[false, 4], [true, 15]])('settles on the first of silence and force (%s)', async (continuedReplies, offset) => {
    const { core, at } = await fixture(time(23, 28))
    at(time(23, 29))
    await core.recordModelReply('s', time(23, 29))
    at(time(23, 30))
    expect((await core.queryStatus()).dnd).toBe(false)
    expect((await core.state()).worldState?.pendingTransition?.targetActivity).toBe('睡觉')
    expect(core.peek('s').text).toContain('差不多该去睡觉')
    if (continuedReplies) {
      for (const minute of [32, 36, 40, 44]) {
        at(time(23, minute))
        await core.recordModelReply('s', time(23, minute))
      }
    }
    at(time(23, 30 + offset) - 1)
    expect((await core.queryStatus()).dnd).toBe(false)
    at(time(23, 30 + offset))
    expect(await core.queryStatus()).toMatchObject({ dnd: true, isSleep: true, activity: '睡觉', anchorName: '双人床' })
  })

  it('skips fully swallowed historical slots when an older saved schedule has overlapping limits', async () => {
    const { core } = await fixture()
    const { schedule, bakedHouse } = await core.bootstrap()
    const data = newHouseData()
    data.baked = bakedHouse!
    const [day, sleep] = schedule!.slots
    data.schedule = { ...schedule!, slots: [day!,
      { ...day!, slotId: 'one', startTime: '12:01', activity: '写字', idleEnterMinutes: 8, forceEnterMinutes: 10 },
      { ...day!, slotId: 'two', startTime: '12:02', activity: '读书', idleEnterMinutes: 8, forceEnterMinutes: 10 },
      { ...day!, slotId: 'three', startTime: '12:03', activity: '休息', idleEnterMinutes: 5, forceEnterMinutes: 15 }, sleep!] }
    data.world = initialWorld(data.baked, time(12))
    alignSchedule(data, time(12), () => {}, false)
    data.world.agent.lastReplyAt = formatLocalIso(time(12))
    settleSchedule(data, time(12, 4), () => {})
    expect(data.world.pendingTransition?.targetActivity).toBe('休息')
    settleSchedule(data, time(12, 5), () => {})
    expect(data.recent.entries.map(event => event.summary)).toEqual(['休息'])
  })

  it('settles persisted pending work across midnight and records due time', async () => {
    const { core, at, dataDir } = await fixture(time(23, 29))
    await core.recordModelReply('s', time(23, 29))
    at(time(23, 30))
    await core.queryStatus()
    await core.stop()
    const now = time(0, 30, 2)
    const resumed = new HouseCore({ dataDir, now: () => now })
    cores.push(resumed)
    await resumed.start()
    expect(await resumed.queryStatus()).toMatchObject({ dnd: true, activity: '睡觉' })
    const state = await resumed.state()
    expect(state.worldState?.pendingTransition).toBeNull()
    expect(Date.parse(state.recentActivityLog.entries.at(-1)!.occurredAt)).toBe(time(23, 34))
  })

  it('records each missed slot at its own due time across a multi-slot restart', async () => {
    const bj = (hour: number, minute = 0, day = 1, ms = 0) => Date.UTC(2026, 11, day, hour - 8, minute, 0, ms)
    const { core, at, dataDir } = await fixture(bj(20, 55))
    const base = (await core.bootstrap()).schedule!
    const [day, sleep] = base.slots
    await core.saveSchedule({
      expectedUpdatedAt: base.updatedAt,
      timeZone: 'Asia/Shanghai',
      slots: [
        day!,
        { ...day!, slotId: 'bath', startTime: '21:00', activity: '洗澡', roomId: 'r_19', anchorId: 'shower_1', idleEnterMinutes: 0, forceEnterMinutes: 0 },
        { ...day!, slotId: 'phone', startTime: '21:20', activity: '刷手机', roomId: 'r_bedroom', anchorId: 'bed_double_1', idleEnterMinutes: 0, forceEnterMinutes: 0 },
        sleep!,
      ],
    })
    await core.prepareSession('s')
    await core.stop()

    at(bj(21, 56))
    const resumed = new HouseCore({ dataDir, now: () => bj(21, 56) })
    cores.push(resumed)
    await resumed.start()
    expect(await resumed.queryStatus()).toMatchObject({ activity: '刷手机', roomName: '卧室', anchorName: '双人床' })
    const recent = (await resumed.state()).recentActivityLog.entries.slice(-2)
    expect(recent.map(e => ({ summary: e.summary, ts: Date.parse(e.occurredAt) }))).toEqual([
      { summary: '洗澡', ts: bj(21, 0) },
      { summary: '刷手机', ts: bj(21, 20) },
    ])
    const peekText = resumed.peek('s').text!
    expect(peekText).toContain('21:00 在厕所的淋浴间洗澡')
    expect(peekText).toContain('21:20到现在 在卧室的双人床刷手机')
    expect(peekText).not.toContain('21:56')
  })

  it('trims multi-day caught-up slots older than 24h from session ledgers on restart', async () => {
    const bj = (hour: number, minute = 0, day = 1) => Date.UTC(2026, 11, day, hour - 8, minute)
    const { core, dataDir } = await fixture(bj(20, 55, 1))
    const base = (await core.bootstrap()).schedule!
    const [day, sleep] = base.slots
    await core.saveSchedule({
      expectedUpdatedAt: base.updatedAt,
      timeZone: 'Asia/Shanghai',
      slots: [
        day!,
        { ...day!, slotId: 'bath', startTime: '21:00', activity: '洗澡', roomId: 'r_19', anchorId: 'shower_1', idleEnterMinutes: 0, forceEnterMinutes: 0 },
        { ...day!, slotId: 'phone', startTime: '21:20', activity: '刷手机', roomId: 'r_bedroom', anchorId: 'bed_double_1', idleEnterMinutes: 0, forceEnterMinutes: 0 },
        sleep!,
      ],
    })
    await core.prepareSession('s')
    await core.stop()

    const restartAt = bj(21, 56, 3)
    const resumed = new HouseCore({ dataDir, now: () => restartAt })
    cores.push(resumed)
    await resumed.start()
    const peekText = resumed.peek('s').text!
    expect(peekText.startsWith('此前作息与此相同\n')).toBe(true)
    const ledger = JSON.parse(await readFile(join(dataDir, 'session_ledger_s.json'), 'utf8')) as {
      entries: Array<{ occurredAt: string; isMuted: boolean }>
    }
    const activeEntries = ledger.entries.filter(entry => !entry.isMuted)
    expect(activeEntries.length).toBeGreaterThan(0)
    expect(activeEntries.every(entry => restartAt - Date.parse(entry.occurredAt) <= 86_400_000)).toBe(true)
    const latest = (await resumed.state()).recentActivityLog.entries.at(-1)!
    expect(Date.parse(latest.occurredAt)).toBe(bj(21, 20, 3))
  })

  it('does not skip an unsettled slot in nextScheduleDeadline or armTimer when now crosses the start millisecond', async () => {
    const bj = (hour: number, minute = 0, day = 1, ms = 0) => Date.UTC(2026, 11, day, hour - 8, minute, 0, ms)
    const { core, at } = await fixture(bj(20, 59))
    const base = (await core.bootstrap()).schedule!
    const [day, sleep] = base.slots
    const bathSlot = { ...day!, slotId: 'bath', startTime: '21:00', activity: '洗澡', roomId: 'r_19', anchorId: 'shower_1', idleEnterMinutes: 0, forceEnterMinutes: 0 }
    const phoneSlot = { ...day!, slotId: 'phone', startTime: '21:20', activity: '刷手机', roomId: 'r_bedroom', anchorId: 'bed_double_1', idleEnterMinutes: 0, forceEnterMinutes: 0 }
    const slots = [day!, bathSlot, phoneSlot, sleep!]
    await core.saveSchedule({ expectedUpdatedAt: base.updatedAt, timeZone: 'Asia/Shanghai', slots })

    const { bakedHouse, schedule } = await core.bootstrap()
    const data = newHouseData()
    data.baked = bakedHouse!
    data.schedule = schedule!
    data.world = initialWorld(data.baked, bj(20, 59), 'Asia/Shanghai')
    alignSchedule(data, bj(20, 59), () => {}, false)
    expect(nextScheduleDeadline(data, bj(21, 0, 1, 2))).toBe(bj(21, 0, 1, 0))

    const switched = new Promise<string>(resolve => {
      const off = core.subscribe(event => {
        if (event.type === 'schedule.switched') { off(); resolve(event.data.slotId) }
      })
    })
    at(bj(21, 0, 1, 2))
    const draft = (await core.getDraft()).blueprint
    await core.saveDraft({ blueprint: draft, expectedDraftUpdatedAt: null })
    expect(await switched).toBe('bath')
    const latest = (await core.state()).recentActivityLog.entries.at(-1)!
    expect(latest.summary).toBe('洗澡')
    expect(Date.parse(latest.occurredAt)).toBe(bj(21, 0, 1, 0))
  })

  it('preserves manual position on unrelated edits and hot-enters/exits DND immediately', async () => {
    const { core } = await fixture()
    const events = await eventTape(core)
    expect((await core.positionMove('s', 1, { room: '卧室', anchor: '双人床', activity: '看书' })).ok).toBe(true)
    const before = await core.queryStatus()
    const schedule = (await core.bootstrap()).schedule!
    await core.saveSchedule({ slots: schedule.slots.map(slot => slot.isSleep ? { ...slot, idleEnterMinutes: 4 } : slot) })
    expect(await core.queryStatus()).toEqual(before)
    await editWakeDay(core, { dnd: true })
    expect(await core.queryStatus()).toMatchObject({ dnd: true, activity: '发呆' })
    await editWakeDay(core, { dnd: false })
    expect(await core.queryStatus()).toMatchObject({ dnd: false })
    expect(dndEnds(events)).toBe(1)
  })

  it('retimes an existing wake window on timeout-only schedule edits', async () => {
    const { core, at } = await fixture()
    await editWakeDay(core, { dnd: true, activity: '洗澡', idleEnterMinutes: 5, forceEnterMinutes: 15 })
    await core.triggerForceWake('caller', '甲')
    const before = (await core.state()).worldState!.pendingTransition!
    at(time(12, 2))
    await editWakeDay(core, { idleEnterMinutes: 8, forceEnterMinutes: 12 })
    const after = (await core.state()).worldState!.pendingTransition!
    expect(after.transitionId).toBe(before.transitionId)
    expect(Date.parse(after.idleDeadlineAt)).toBe(time(12, 8))
    expect(Date.parse(after.forceDeadlineAt)).toBe(time(12, 12))
    at(time(12, 7))
    expect((await core.queryStatus()).isForceWakeWindow).toBe(true)
    at(time(12, 8))
    expect(await core.queryStatus()).toMatchObject({ dnd: true, isForceWakeWindow: false, activity: '洗澡' })
  })

  it('keeps the sleep window on a manual activity; recovers after wake-time silence', async () => {
    const { core, at } = await fixture(time(0, 15, 2))
    const events = await eventTape(core)
    await core.prepareSession('other')
    expect(await core.triggerForceWake('caller', '甲（123，主人）')).toEqual({ triggered: true })
    expect(await core.triggerForceWake('caller', '甲')).toEqual({ triggered: false, message: '无需唤醒' })
    expect(core.peek('caller').text).toContain('甲（123，主人）')
    expect(core.peek('other').text).toContain('另有他人')
    expect(core.peek('other').text).not.toContain('123')
    at(time(0, 16, 2))
    await core.positionMove('caller', 1, { room: '客厅', activity: '看书' })
    expect(await core.queryStatus()).toMatchObject({ dnd: false, isForceWakeWindow: true, roomName: '客厅' })
    at(time(0, 19, 2))
    expect((await core.queryStatus()).dnd).toBe(false)
    at(time(0, 20, 2))
    expect(await core.queryStatus()).toMatchObject({ dnd: true, isSleep: true, roomName: '卧室' })
    expect(dndEnds(events)).toBe(0)
  })

  it('ends a non-sleep window on another activity, re-enters original activity, and releases on disable', async () => {
    const { core } = await fixture()
    const events = await eventTape(core)
    await editWakeDay(core, { dnd: true, activity: '洗澡', idleEnterMinutes: 5, forceEnterMinutes: 15 })
    await core.triggerForceWake('s', '甲')
    await core.positionMove('s', 1, { room: '卧室', activity: '看书' })
    expect(await core.queryStatus()).toMatchObject({ dnd: false, isForceWakeWindow: false })
    expect(dndEnds(events)).toBe(1)
    await core.positionMove('s', 2, { room: '客厅', activity: '洗澡' })
    expect(await core.queryStatus()).toMatchObject({ dnd: true, activity: '洗澡' })
    await core.triggerForceWake('s', '甲')
    await core.updateConfig({ enabled: false })
    expect(dndEnds(events)).toBe(2)
    expect(await core.queryStatus()).toMatchObject({ enabled: false, dnd: false, statusCommandReply: '房屋模块已停用' })
    expect(core.getL1StaticPrompt()).toBeNull()
    await core.updateConfig({ enabled: true })
    expect((await core.queryStatus()).dnd).toBe(true)
    expect(core.peek('s').text).not.toContain('甲找你有急事')
  })

  it.each([false, true])('releases on the next non-DND slot, including a wake window (%s)', async wake => {
    const { core, at } = await fixture(time(7, 58, 2))
    const events = await eventTape(core)
    if (wake) await core.triggerForceWake('s', '甲')
    at(time(8, 0, 2))
    expect(await core.queryStatus()).toMatchObject({ dnd: false, isForceWakeWindow: false })
    expect(dndEnds(events)).toBe(1)
    expect((await core.state()).recentActivityLog.entries.some(entry => entry.kind === 'recover')).toBe(false)
  })

  it('assigns new idle slots to the first room and resolves persisted null slots to the entrance', () => {
    const blueprint = starterOneBedroom(), baked = bakeHouse(blueprint)
    const bedroom = baked.rooms.r_bedroom!
    baked.rooms = { r_bedroom: bedroom, ...baked.rooms }
    expect(baked.mainEntranceRoomId).not.toBe('r_bedroom')
    const { slots } = defaultSchedule(blueprint, baked, formatLocalIso(time(12))).schedule
    const idle = slots.find(slot => slot.slotId === 'slot_default_idle')!
    expect(idle).toMatchObject({ roomId: 'r_bedroom', roomName: bedroom.name, anchorId: null, anchorName: null,
      idleEnterMinutes: 0, forceEnterMinutes: 0, note: null })
    expect(slots.find(slot => slot.slotId === 'slot_default_sleep')).toMatchObject({
      isSleep: true, deletable: false, idleEnterMinutes: 5, forceEnterMinutes: 15, note: null,
    })
    expect(slotPlace(baked, { ...idle, roomId: null })).toEqual({ roomId: baked.mainEntranceRoomId, anchorId: null })
  })

  it('previews and publishes removal, with fallback to the same room and review', async () => {
    const { core } = await fixture()
    const blueprint = starterOneBedroom()
    blueprint.floors[0].entities = blueprint.floors[0].entities.filter(item => item.id !== 'bed_double_1')
    const request = { blueprint, expectedPublishedRevision: 1 }
    const preview = await core.previewPublish(request)
    expect(preview.affectedScheduleSlots).toEqual([expect.objectContaining({ changeType: 'fallback_room_floor', reason: '原落脚点已删除，已回退至卧室地板' })])
    expect((await core.state()).publishedRevision).toBe(1)
    await core.publish(request)
    const schedule = (await core.bootstrap()).schedule!
    expect(schedule.slots.find(slot => slot.isSleep)).toMatchObject({ roomId: 'r_bedroom', anchorId: null, needsReview: true })
  })

  it('reanchors retained, grouped, absorbed and overlapping locations deterministically', async () => {
    const { core } = await fixture()
    const old = (await core.bootstrap()).bakedHouse!
    const defaultSlot = (await core.bootstrap()).schedule!.slots.find(slot => slot.isSleep)!
    const make = (baked: BakedHouse, roomId: string, anchorId: string | null) => reanchorSchedule({ schemaVersion: '1.0',
      slots: [{ ...defaultSlot, note: '调暗床头灯', roomId, anchorId }] }, old, baked)
    const renamed = bakeHouse(starterOneBedroom())
    renamed.anchorNames.bed_double_1 = '新床'
    expect(make(renamed, 'r_bedroom', 'bed_double_1').schedule.slots[0]).toMatchObject({ anchorName: '新床', needsReview: false, note: '调暗床头灯' })
    const member = old.groupMembers[Object.keys(old.groupMembers)[0]!]![0]!
    const oldGroup = Object.keys(old.groupMembers)[0]!
    const split = structuredClone(renamed)
    delete split.entityIndex[oldGroup]
    delete split.groupMembers[oldGroup]
    for (const other of old.groupMembers[oldGroup]!.slice(1)) delete split.entityIndex[other]
    split.entityIndex[member] = { ...split.entityIndex[member]!, role: 'anchor', targetAnchorId: member }
    expect(make(split, old.entityIndex[oldGroup]!.roomId, oldGroup).schedule.slots[0]?.anchorId).toBe(member)
    renamed.entityIndex.bed_double_1 = { ...renamed.entityIndex.bed_double_1!, role: 'attached_small', targetAnchorId: 'wardrobe_1' }
    expect(make(renamed, 'r_bedroom', 'bed_double_1').affected[0]?.changeType).toBe('fallback_room_floor')
    delete renamed.rooms.r_bedroom
    renamed.roomCells.r_replacement = renamed.roomCells.r_bedroom!
    renamed.rooms.r_replacement = { name: '新房', type: 'other', adjacentRoomIds: [] }
    delete renamed.roomCells.r_bedroom
    expect(make(renamed, 'r_bedroom', null).schedule.slots[0]?.roomId).toBe('r_replacement')
    delete renamed.roomCells.r_replacement
    expect(make(renamed, 'r_bedroom', null).affected[0]?.changeType).toBe('fallback_main_entrance')
  })

  it('replays a durable journal and backs up a known old schema', async () => {
    const { core, dataDir, now } = await fixture()
    await core.stop()
    const path = join(dataDir, 'recent_activity_log.json')
    const prior = { schemaVersion: 1, entries: [] }
    await writeFile(join(dataDir, '.house-transaction.json'), JSON.stringify({ schemaVersion: '1.0', changes: { 'recent_activity_log.json': JSON.stringify(prior) } }))
    const replay = new HouseCore({ dataDir, now })
    cores.push(replay)
    await replay.start()
    expect(JSON.parse(await readFile(`${path}.bak`, 'utf8'))).toEqual(prior)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ schemaVersion: '1.0', entries: [] })
  })
})
