import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HOUSE_API_ROUTES } from '../src/house-web/core/http-protocol.js'
import { scheduleSlotAt } from '../src/house-web/core/schedule-validator.js'
import { HouseCore, HouseValidationError } from '../src/house/core.js'
import { occurrences } from '../src/house/fsm.js'
import {
  DEFAULT_HOUSE_TIME_ZONE, formatLocalIso, getZonedParts, isValidTimeZone,
  resolveHouseTimeZone, zonedDateTimeToUtcMs, zonedMinutesOfDay,
} from '../src/house/house-time.js'
import { HouseHttpServer } from '../src/house/http-server.js'
import { starterOneBedroom } from '../src/house/templates.js'
import type { Schedule, ScheduleSlot } from '../src/house/types.js'

const dirs: string[] = []
const cores: HouseCore[] = []
const servers: HouseHttpServer[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.stop()))
  await Promise.all(cores.splice(0).map(core => core.stop()))
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function createTempCore(initialNow: number) {
  let now = initialNow
  const dataDir = await mkdtemp(join(tmpdir(), 'house-tz-'))
  dirs.push(dataDir)
  const core = new HouseCore({ dataDir, now: () => now })
  cores.push(core)
  await core.start()
  return { core, dataDir, setNow: (value: number) => { now = value } }
}

function withEnvTz<T>(tz: string | undefined, work: () => T): T {
  const had = Object.hasOwn(process.env, 'TZ')
  const previous = process.env.TZ
  if (tz === undefined) delete process.env.TZ
  else process.env.TZ = tz
  try { return work() } finally {
    if (had) process.env.TZ = previous
    else delete process.env.TZ
  }
}

async function withEnvTzAsync<T>(tz: string | undefined, work: () => Promise<T>): Promise<T> {
  const had = Object.hasOwn(process.env, 'TZ')
  const previous = process.env.TZ
  if (tz === undefined) delete process.env.TZ
  else process.env.TZ = tz
  try { return await work() } finally {
    if (had) process.env.TZ = previous
    else delete process.env.TZ
  }
}

describe('House explicit IANA timeZone support', () => {
  it('validates IANA zones and resolves priority tz -> process.env.TZ -> Asia/Shanghai', () => {
    expect(isValidTimeZone('Asia/Shanghai')).toBe(true)
    expect(isValidTimeZone('America/New_York')).toBe(true)
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true)
    expect(isValidTimeZone('Europe/London')).toBe(true)
    expect(isValidTimeZone('')).toBe(false)
    expect(isValidTimeZone('   ')).toBe(false)
    expect(isValidTimeZone('Invalid/Zone')).toBe(false)
    expect(isValidTimeZone('Asia/Shanghai ')).toBe(false)
    expect(isValidTimeZone(undefined)).toBe(false)
    expect(isValidTimeZone(null)).toBe(false)

    withEnvTz('Europe/London', () => {
      expect(resolveHouseTimeZone('America/New_York')).toBe('America/New_York')
      expect(resolveHouseTimeZone('')).toBe('Europe/London')
      expect(resolveHouseTimeZone(undefined)).toBe('Europe/London')
    })
    withEnvTz(undefined, () => {
      expect(resolveHouseTimeZone(undefined)).toBe(DEFAULT_HOUSE_TIME_ZONE)
      expect(resolveHouseTimeZone('Bad/Zone')).toBe(DEFAULT_HOUSE_TIME_ZONE)
    })
    withEnvTz('Bad/EnvZone', () => {
      expect(resolveHouseTimeZone(undefined)).toBe(DEFAULT_HOUSE_TIME_ZONE)
    })
  })

  it('triggers overnight sleep (23:30 -> 08:00) in Asia/Shanghai at 15:55Z with +08:00 cursor and ISO timestamps', async () => {
    // 15:25Z = Beijing 23:25, 15:29Z = 23:29, 15:55Z = 23:55 (past 23:30 + 15m forceEnterMinutes)
    const { core, dataDir, setNow } = await createTempCore(Date.parse('2026-12-01T15:25:00.000Z'))
    await core.publish({ blueprint: starterOneBedroom(), expectedPublishedRevision: 0 })
    const initialSchedule = (await core.bootstrap()).schedule!
    const saved = await core.saveSchedule({
      slots: initialSchedule.slots,
      timeZone: 'Asia/Shanghai',
      expectedUpdatedAt: initialSchedule.updatedAt,
    })
    expect(saved.schedule.timeZone).toBe('Asia/Shanghai')
    expect(saved.schedule.updatedAt).toMatch(/\+08:00$/)
    expect((await core.queryStatus()).dnd).toBe(false)

    setNow(Date.parse('2026-12-01T15:29:00.000Z'))
    await core.recordModelReply('s_bj', Date.parse('2026-12-01T15:29:00.000Z'))

    const sleepAt1555Z = Date.parse('2026-12-01T15:55:00.000Z')
    setNow(sleepAt1555Z)
    const status = await core.queryStatus()
    expect(status).toMatchObject({ dnd: true, isSleep: true, activity: '睡觉', roomName: '卧室', anchorName: '双人床' })

    const worldRaw = JSON.parse(await readFile(join(dataDir, 'world_state.json'), 'utf8')) as {
      scheduleCursorAt: string; agent: { activeSlotId: string }
    }
    expect(worldRaw.agent.activeSlotId).toBe('slot_default_sleep')
    expect(worldRaw.scheduleCursorAt).toBe('2026-12-01T23:30:00.000+08:00')
    expect(formatLocalIso(sleepAt1555Z, 'Asia/Shanghai')).toBe('2026-12-01T23:55:00.000+08:00')

    const ledgerRaw = JSON.parse(await readFile(join(dataDir, 'session_ledger_s_bj.json'), 'utf8')) as {
      entries: Array<{ occurredAt: string; timeStr: string }>
    }
    expect(ledgerRaw.entries.at(-1)).toMatchObject({
      occurredAt: '2026-12-01T23:34:00.000+08:00',
      timeStr: '23:34',
    })

    // Even a reply just before 08:00 does not delay the default 0/0 awake slot.
    const justBeforeWake = Date.parse('2026-12-01T23:59:59.000Z')
    setNow(justBeforeWake)
    await core.recordModelReply('s_bj', justBeforeWake)
    expect((await core.queryStatus()).isSleep).toBe(true)
    setNow(Date.parse('2026-12-02T00:00:00.000Z'))
    expect(await core.queryStatus()).toMatchObject({ isSleep: false, activity: '发呆' })
  })

  it('computes formatLocalIso, scheduleSlotAt, occurrences and DST transitions accurately across global zones', () => {
    const winterUtc = Date.parse('2026-01-15T12:30:00.456Z')
    const summerUtc = Date.parse('2026-07-15T12:30:00.456Z')
    expect(formatLocalIso(winterUtc, 'America/New_York')).toBe('2026-01-15T07:30:00.456-05:00')
    expect(formatLocalIso(summerUtc, 'America/New_York')).toBe('2026-07-15T08:30:00.456-04:00')
    expect(formatLocalIso(Date.parse('2026-01-15T15:30:00.000Z'), 'Asia/Tokyo')).toBe('2026-01-16T00:30:00.000+09:00')
    expect(formatLocalIso(winterUtc, 'Europe/London')).toBe('2026-01-15T12:30:00.456+00:00')
    expect(formatLocalIso(summerUtc, 'Europe/London')).toBe('2026-07-15T13:30:00.456+01:00')

    const slots: Pick<ScheduleSlot, 'slotId' | 'startTime'>[] = [
      { slotId: 'awake', startTime: '08:00' },
      { slotId: 'sleep', startTime: '23:30' },
    ]
    // 12:30Z is 07:30 EST (still sleep) in winter vs 08:30 EDT (awake) in summer in America/New_York
    expect(scheduleSlotAt(slots, new Date(winterUtc), 'America/New_York')?.slotId).toBe('sleep')
    expect(scheduleSlotAt(slots, new Date(summerUtc), 'America/New_York')?.slotId).toBe('awake')
    // Asia/Tokyo (+09:00): 14:15Z = 23:15 JST (awake), 14:45Z = 23:45 JST (sleep)
    expect(scheduleSlotAt(slots, new Date('2026-01-15T14:15:00.000Z'), 'Asia/Tokyo')?.slotId).toBe('awake')
    expect(scheduleSlotAt(slots, new Date('2026-01-15T14:45:00.000Z'), 'Asia/Tokyo')?.slotId).toBe('sleep')

    // America/New_York spring forward (2026-03-08): 23h between 08:00 on Mar 7 and 08:00 on Mar 8
    const springList = occurrences(slots as ScheduleSlot[], Date.parse('2026-03-08T15:00:00.000Z'), 1, 'America/New_York')
    const mar7Awake = springList.find(o => o.slot.slotId === 'awake' && getZonedParts(o.start, 'America/New_York').day === 7)!
    const mar8Awake = springList.find(o => o.slot.slotId === 'awake' && getZonedParts(o.start, 'America/New_York').day === 8)!
    expect(formatLocalIso(mar7Awake.start, 'America/New_York')).toBe('2026-03-07T08:00:00.000-05:00')
    expect(formatLocalIso(mar8Awake.start, 'America/New_York')).toBe('2026-03-08T08:00:00.000-04:00')
    expect(mar8Awake.start - mar7Awake.start).toBe(23 * 3_600_000)

    // Nonexistent spring-forward 02:30 advances past gap to 03:30 EDT; repeated fall-back 01:30 picks earlier EDT/BST instant
    expect(formatLocalIso(zonedDateTimeToUtcMs({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, 'America/New_York'), 'America/New_York'))
      .toBe('2026-03-08T03:30:00.000-04:00')
    expect(formatLocalIso(zonedDateTimeToUtcMs({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, 'America/New_York'), 'America/New_York'))
      .toBe('2026-11-01T01:30:00.000-04:00')
    expect(formatLocalIso(zonedDateTimeToUtcMs({ year: 2026, month: 10, day: 25, hour: 1, minute: 30 }, 'Europe/London'), 'Europe/London'))
      .toBe('2026-10-25T01:30:00.000+01:00')

    // America/New_York fall back (2026-11-01): 25h between 08:00 on Oct 31 and 08:00 on Nov 1
    const fallList = occurrences(slots as ScheduleSlot[], Date.parse('2026-11-01T15:00:00.000Z'), 1, 'America/New_York')
    const oct31Awake = fallList.find(o => o.slot.slotId === 'awake' && getZonedParts(o.start, 'America/New_York').day === 31)!
    const nov1Awake = fallList.find(o => o.slot.slotId === 'awake' && getZonedParts(o.start, 'America/New_York').day === 1)!
    expect(nov1Awake.start - oct31Awake.start).toBe(25 * 3_600_000)
    expect(zonedMinutesOfDay(Date.parse('2026-11-01T06:30:00.000Z'), 'America/New_York')).toBe(90)
  })

  it('rejects invalid timeZone in saveSchedule, HTTP PUT, and schedule.json load, while supporting legacy data without timeZone', async () => {
    const { core, dataDir, setNow } = await createTempCore(Date.parse('2026-12-01T15:55:00.000Z'))
    await core.publish({ blueprint: starterOneBedroom(), expectedPublishedRevision: 0 })
    const schedule = (await core.bootstrap()).schedule!

    await expect(core.saveSchedule({ slots: schedule.slots, timeZone: 'Mars/Olympus' })).rejects.toBeInstanceOf(HouseValidationError)
    await expect(core.saveSchedule({ slots: schedule.slots, timeZone: '' })).rejects.toBeInstanceOf(HouseValidationError)

    const http = new HouseHttpServer(core)
    servers.push(http)
    await http.start({ host: '127.0.0.1', port: 0, passcode: '' })
    const base = `http://127.0.0.1:${http.address()!.port}`
    const badString = await fetch(`${base}${HOUSE_API_ROUTES.saveSchedule.path}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slots: schedule.slots, timeZone: 'Invalid/Zone' }),
    })
    expect(badString.status).toBe(400)
    const badType = await fetch(`${base}${HOUSE_API_ROUTES.saveSchedule.path}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slots: schedule.slots, timeZone: 123 }),
    })
    expect(badType.status).toBe(400)

    // Saving without timeZone preserves previously saved schedule.timeZone, and changing timeZone flips live DND when appropriate
    await core.saveSchedule({ slots: schedule.slots, timeZone: 'America/New_York', expectedUpdatedAt: schedule.updatedAt })
    // 15:55Z is 10:55 AM EST in New York -> awake
    expect(await core.queryStatus()).toMatchObject({ dnd: false, isSleep: false })
    const nyUpdated = (await core.bootstrap()).schedule!
    await core.saveSchedule({ slots: nyUpdated.slots, expectedUpdatedAt: nyUpdated.updatedAt })
    expect((await core.bootstrap()).schedule?.timeZone).toBe('America/New_York')
    await http.stop()
    await core.stop()

    // Legacy schedule.json without timeZone loads cleanly and falls back to env TZ -> Asia/Shanghai
    const legacyDir = await mkdtemp(join(tmpdir(), 'house-tz-legacy-'))
    dirs.push(legacyDir)
    const legacySchedule: Schedule = { schemaVersion: '1.0', slots: schedule.slots, updatedAt: schedule.updatedAt }
    await writeFile(join(legacyDir, 'blueprint.json'), await readFile(join(dataDir, 'blueprint.json'), 'utf8'))
    await writeFile(join(legacyDir, 'baked_house.json'), await readFile(join(dataDir, 'baked_house.json'), 'utf8'))
    await writeFile(join(legacyDir, 'schedule.json'), JSON.stringify(legacySchedule))
    await writeFile(join(legacyDir, 'world_state.json'), await readFile(join(dataDir, 'world_state.json'), 'utf8'))

    await withEnvTzAsync(undefined, async () => {
      const legacyCore = new HouseCore({ dataDir: legacyDir, now: () => Date.parse('2026-12-01T15:55:00.000Z') })
      cores.push(legacyCore)
      await legacyCore.start()
      expect((await legacyCore.bootstrap()).schedule?.timeZone).toBeUndefined()
      // Unset TZ falls back to Asia/Shanghai -> 15:55Z is 23:55 Beijing -> sleep!
      expect(await legacyCore.queryStatus()).toMatchObject({ dnd: true, isSleep: true })
      await legacyCore.stop()
    })

    // Corrupted timeZone inside schedule.json fails closed on start()
    await writeFile(join(legacyDir, 'schedule.json'), JSON.stringify({ ...legacySchedule, timeZone: 'Invalid/Corrupt' }))
    const brokenCore = new HouseCore({ dataDir: legacyDir, now: () => Date.parse('2026-12-01T15:55:00.000Z') })
    cores.push(brokenCore)
    await expect(brokenCore.start()).rejects.toThrow()
    setNow(Date.now())
  })
})
