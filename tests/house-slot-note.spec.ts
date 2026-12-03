import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HOUSE_API_ROUTES } from '../src/house-web/core/http-protocol.js'
import { HouseCore, HouseValidationError } from '../src/house/core.js'
import { HouseHttpServer } from '../src/house/http-server.js'
import { starterOneBedroom } from '../src/house/templates.js'
import type { Schedule, ScheduleSlot, SessionLedger } from '../src/house/types.js'

const cores: HouseCore[] = []
const directories: string[] = []
const minute = 60_000
const noon = Date.parse('2026-12-02T12:00:00+08:00')
const timeZone = 'Asia/Shanghai'
const reading = '读书'
const note = '[门铃]\n【留意】\t<访客>'
const cleanNote = '［门铃］ 〔留意〕 ＜访客＞'
const statusTemplate = '自定义：{{活动}}\n地点：{{房间}}的{{落脚点}}'

async function fixture() {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-slot-note-'))
  directories.push(dataDir)
  let now = noon - minute
  const createCore = () => {
    const core = new HouseCore({ dataDir, now: () => now })
    cores.push(core)
    return core
  }
  const core = createCore()
  await core.start()
  await core.publish({ blueprint: starterOneBedroom(), expectedPublishedRevision: 0 })
  const initialSchedule = (await core.bootstrap()).schedule!
  const { schedule } = await core.saveSchedule({ slots: initialSchedule.slots, timeZone })
  return { core, createCore, schedule, dataDir, schedulePath: join(dataDir, 'schedule.json'), now: () => now,
    at: (minutesAfterNoon: number) => { now = noon + minutesAfterNoon * minute } }
}

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.stop()))
  await Promise.all(directories.splice(0).map(dataDir => rm(dataDir, { recursive: true, force: true })))
})

async function addReading(core: HouseCore, schedule: Schedule, overrides: Partial<ScheduleSlot> = {}) {
  const [awake, sleep] = schedule.slots
  const slot: ScheduleSlot = { ...awake!, slotId: 'reading', startTime: '12:00', activity: reading,
    roomId: 'r_bedroom', anchorId: 'bed_double_1', idleEnterMinutes: 0, forceEnterMinutes: 0,
    statusText: statusTemplate, note, ...overrides }
  await core.saveSchedule({ slots: [awake!, slot, sleep!], timeZone })
}

const eventLines = (core: HouseCore, id: string) => core.peek(id).text?.split('\n').filter(line => line.startsWith('[事件]'))

describe('House schedule note persistence and validation', () => {
  it('trims only the edges when saving, preserves editor text on disk and reloads a 200-character note', async () => {
    const { core, createCore, schedule, schedulePath } = await fixture()
    const limitNote = '📝'.repeat(200)
    const slots = schedule.slots.map(slot => ({ ...slot, note: slot.isSleep ? limitNote : `  ${note}  ` }))
    const { schedule: saved } = await core.saveSchedule({ slots, timeZone, expectedUpdatedAt: schedule.updatedAt })
    expect(saved.slots.map(slot => slot.note)).toEqual([note, limitNote])
    expect(JSON.parse(await readFile(schedulePath, 'utf8'))).toEqual(saved)
    await core.stop()
    const reloaded = createCore()
    await reloaded.start()
    expect((await reloaded.bootstrap()).schedule).toEqual(saved)
  })

  it('rejects more than 200 characters in saveSchedule and over HTTP without changing schedule.json', async () => {
    const { core, schedule, schedulePath } = await fixture()
    const before = await readFile(schedulePath, 'utf8')
    const slots = schedule.slots.map(slot => slot.isSleep ? slot : { ...slot, note: '📝'.repeat(201) })
    const issues = [{ code: 'slot_note_length', slotId: slots[0]!.slotId, message: '备注最多 200 字' }]
    await expect(core.saveSchedule({ slots })).rejects.toMatchObject({ name: 'HouseValidationError', body: { issues } })
    const server = new HouseHttpServer(core)
    await server.start({ host: '127.0.0.1', port: 0, passcode: '' })
    try {
      const route = HOUSE_API_ROUTES.saveSchedule
      const response = await fetch(`http://127.0.0.1:${server.address()!.port}${route.path}`, {
        method: route.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slots }),
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ issues })
    } finally { await server.stop() }
    expect(await readFile(schedulePath, 'utf8')).toBe(before)
  })

  it('rejects a non-string, non-null note on save and when loading a dirty schedule.json', async () => {
    const { core, createCore, schedule, schedulePath } = await fixture()
    const before = await readFile(schedulePath, 'utf8')
    const slots = schedule.slots.map(slot => slot.isSleep ? slot : { ...slot, note: 42 })
    await expect(core.saveSchedule({ slots: slots as ScheduleSlot[] })).rejects.toBeInstanceOf(HouseValidationError)
    expect(await readFile(schedulePath, 'utf8')).toBe(before)
    await core.stop()
    await writeFile(schedulePath, JSON.stringify({ ...schedule, slots }))
    await expect(createCore().start()).rejects.toBeInstanceOf(HouseValidationError)
  })

  it('loads old schedule.json slots with both a missing note and an explicit null', async () => {
    const { core, createCore, schedule, schedulePath } = await fixture()
    const slots = schedule.slots.map(({ note: _note, ...slot }) => slot.isSleep ? { ...slot, note: null } : slot)
    await core.stop()
    await writeFile(schedulePath, JSON.stringify({ ...schedule, slots, timeZone }))
    const reloaded = createCore()
    await reloaded.start()
    expect((await reloaded.bootstrap()).schedule?.slots.map(slot => slot.note)).toEqual([undefined, null])
    expect(await reloaded.queryStatus()).toMatchObject({ activity: '发呆' })
  })
})

describe('House schedule note runtime', () => {
  it.each([
    { mode: 'immediate', idle: 0, force: 0, due: 0, replies: [] },
    { mode: 'idle', idle: 5, force: 15, due: 4, replies: [] },
    { mode: 'forced', idle: 5, force: 15, due: 15, replies: [3, 7, 11, 14] },
  ])('appends a sanitized note on $mode entry, separate from activity and status', async ({ idle, force, due, replies }) => {
    const { core, schedule, dataDir, now, at } = await fixture()
    await addReading(core, schedule, { idleEnterMinutes: idle, forceEnterMinutes: force })
    await core.recordModelReply('observer', now())
    at(0)
    if (due > 0) {
      expect((await core.queryStatus()).activity).toBe('发呆')
      expect((await core.state()).worldState?.pendingTransition?.targetActivity).toBe(reading)
      expect(eventLines(core, 'observer')).toEqual([])
    }
    for (const offset of replies) {
      at(offset)
      await core.recordModelReply('observer', now())
    }
    at(due)
    expect(await core.queryStatus()).toMatchObject({ activity: reading, statusCommandReply: '自定义：读书\n地点：卧室的双人床' })
    expect(eventLines(core, 'observer')).toEqual([`[事件] 12:${String(due).padStart(2, '0')}到现在 在卧室的双人床读书 注：${cleanNote}`])
    const state = await core.state()
    expect(state.worldState?.agent.currentActivity).toBe(reading)
    expect(state.recentActivityLog.entries.at(-1)).toMatchObject({ kind: 'schedule', summary: reading })
    expect(core.peek('newcomer').text).toBe('[当前状态] 你现在在卧室的双人床，正在读书')
    const ledger: SessionLedger = JSON.parse(await readFile(join(dataDir, 'session_ledger_observer.json'), 'utf8'))
    expect(ledger.entries.at(-1)).toMatchObject({ event: reading, note: cleanNote })
  })

  it.each([null, ' \n ', '\u200b'])('keeps the original event line when the note is %j', async emptyNote => {
    const { core, schedule, at } = await fixture()
    await addReading(core, schedule, { note: emptyNote })
    await core.prepareSession('observer')
    at(0)
    await core.queryStatus()
    expect(eventLines(core, 'observer')).toEqual(['[事件] 12:00到现在 在卧室的双人床读书'])
  })

  it('adds the event note when saving an active slot change that aligns and logs the new activity', async () => {
    const { core, schedule, now } = await fixture()
    await core.recordModelReply('observer', now())
    const slots = schedule.slots.map(slot => slot.isSleep ? slot : { ...slot, startTime: '08:00', activity: reading,
      roomId: 'r_bedroom', anchorId: 'bed_double_1', note })
    await core.saveSchedule({ slots, timeZone })
    expect(eventLines(core, 'observer')).toEqual([`[事件] 11:59到现在 在卧室的双人床读书 注：${cleanNote}`])
  })

  it.each([
    { roomId: 'r_14', anchorId: null, moveType: 'activity', where: '客厅' },
    { roomId: 'r_bedroom', anchorId: 'bed_double_1', moveType: 'crossRoomToAnchor', where: '卧室的双人床' },
  ])('includes the note in $moveType feedback and only the peer session event', async ({ roomId, anchorId, moveType, where }) => {
    const { core, schedule, at, now } = await fixture()
    await addReading(core, schedule, { roomId, anchorId, idleEnterMinutes: 5, forceEnterMinutes: 15 })
    expect((await core.positionMove('mover', 1, { room: '客厅', activity: '走走' })).ok).toBe(true)
    await core.recordModelReply('observer', now())
    at(0)
    const result = await core.positionMove('mover', 2, { activity: reading })
    expect(result).toMatchObject({ ok: true, moveType })
    const suffix = ` 注：${cleanNote}`
    expect(result.feedbackText.endsWith(suffix)).toBe(true)
    if (moveType === 'activity') expect(result.feedbackText).toBe(`你现在正在读书${suffix}`)
    expect(eventLines(core, 'observer')).toEqual([`[事件] 12:00到现在 在${where}读书${suffix}`])
    expect(eventLines(core, 'mover')).toEqual([])
    expect((await core.state()).recentActivityLog.entries.at(-1)).toMatchObject({ kind: 'move', summary: reading })
  })

  it('omits the note when position_move returns from a force wake instead of starting an activity', async () => {
    const { core, schedule } = await fixture()
    await core.saveSchedule({ timeZone, slots: schedule.slots.map(slot => slot.isSleep ? slot : { ...slot,
      dnd: true, note, idleEnterMinutes: 5, forceEnterMinutes: 15 }) })
    expect(await core.triggerForceWake('mover', '甲')).toMatchObject({ triggered: true })
    await core.prepareSession('observer')
    expect(await core.positionMove('mover', 1, { activity: '发呆' })).toEqual({ ok: true, moveType: 'activity', feedbackText: '你现在正在发呆' })
    expect(eventLines(core, 'observer')).toEqual([`[事件] 11:59到现在 在${(await core.queryStatus()).roomName}发呆`])
  })
})
