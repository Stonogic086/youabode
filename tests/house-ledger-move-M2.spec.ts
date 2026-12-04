import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HouseConflictError, HouseCore, type HouseReanchorToken } from '../src/house/core.js'
import { starterOneBedroom } from '../src/house/templates.js'
import type { SessionLedger } from '../src/house/types.js'

const directories: string[] = []
const cores: HouseCore[] = []
const minute = 60_000
const day = 24 * 60 * minute

async function fixture(hours = 12, minutes = 0) {
  let now = new Date(2026, 11, 1, hours, minutes).getTime()
  const dataDir = await mkdtemp(join(tmpdir(), 'house-ledger-'))
  directories.push(dataDir)
  const core = new HouseCore({ dataDir, now: () => now })
  cores.push(core)
  await core.start()
  const blueprint = starterOneBedroom()
  await core.publish({ blueprint, expectedPublishedRevision: 0 })
  return { core, dataDir, blueprint, now: () => now, step: (step: number) => { now += step } }
}

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.stop()))
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function readLedger(dir: string, id: string): Promise<SessionLedger> {
  return JSON.parse(await readFile(join(dir, `session_ledger_${id}.json`), 'utf8')) as SessionLedger
}

async function consume(core: HouseCore, id: string, now: number): Promise<string | null> {
  const peek = core.peek(id)
  await core.commit(id, peek.commitToken, now)
  return peek.text
}

describe('House ledger and position_move', () => {
  it('runs position_move help, validation, place and activity branches, allowing 3 valid moves per turn without counting help or failures', async () => {
    const { core } = await fixture()
    const move = core.positionMove.bind(core, 's')
    expect(await move(1, {})).toMatchObject({ ok: true, moveType: 'help', feedbackText: expect.stringContaining('客厅') })
    expect(await move(1, { room: '卧室' })).toMatchObject({ ok: false, moveType: 'rejected', feedbackText: expect.stringContaining('活动') })
    expect(await move(1, { room: '月亮', activity: '看书' })).toMatchObject({ ok: false, moveType: 'rejected', feedbackText: expect.stringContaining('月亮') })
    expect(await move(1, { anchor: '飞船', activity: '发呆' })).toMatchObject({ ok: false, moveType: 'rejected', feedbackText: expect.stringContaining('飞船') })
    expect(await move(1, { room: '卧室', activity: '进屋' })).toMatchObject({ ok: true, moveType: 'crossRoom' })
    expect(await move(1, { room: '卧室', activity: '走走' })).toMatchObject({ ok: true, moveType: 'sameRoom' })
    expect(await move(1, { anchor: '双人床', activity: '看书' })).toMatchObject({ ok: true, moveType: 'sameRoomToAnchor', feedbackText: expect.stringContaining('双人床') })
    expect(await move(1, { activity: '发呆' })).toMatchObject({ ok: false, moveType: 'rejected', feedbackText: expect.stringContaining('这一轮') })
    expect(await move(1, {})).toMatchObject({ ok: true, moveType: 'help', feedbackText: expect.stringContaining('客厅') })
    expect(await move(2, { room: '客厅', anchor: '三人沙发', activity: '阅读' })).toMatchObject({ ok: true, moveType: 'crossRoomToAnchor', feedbackText: expect.stringContaining('\n') })
    expect(await move(3, { activity: '整理' })).toMatchObject({ ok: true, moveType: 'activity' })
    expect(await core.queryStatus()).toMatchObject({ activity: '整理', anchorName: '三人沙发' })
    // Resuming the scheduled activity leaves the living-room sofa for the first room's floor.
    const firstRoom = Object.values((await core.bootstrap()).bakedHouse!.rooms)[0]!
    expect(firstRoom.name).not.toBe('客厅')
    expect(await move(4, { activity: '发呆' })).toMatchObject({ ok: true, moveType: 'crossRoom' })
    expect(await core.queryStatus()).toMatchObject({ activity: '发呆', roomName: firstRoom.name, anchorName: null })
  })

  it('rejects an undifferentiated name and accepts an exact alias', async () => {
    const { core, blueprint } = await fixture()
    const existing = blueprint.floors[0].entities.find(item => item.catalogId === 'sofa_3seat')!
    const room = blueprint.floors[0].roomSeeds.find(item => item.id === existing.parentId)!
    blueprint.floors[0].entities = [...blueprint.floors[0].entities, {
      id: 'pot_plant_99', catalogId: 'pot_plant', name: existing.name, x: 8, y: 11, rotation: 0, parentId: room.id,
    }]
    await core.publish({ blueprint, expectedPublishedRevision: 1 })
    const lookup = (await core.bootstrap()).bakedHouse!.ambiguousNames[room.id]![existing.name]!
    expect(lookup).toHaveLength(2)
    expect(await core.positionMove('s', 1, { anchor: existing.name, activity: '看看' })).toMatchObject({ ok: false,
      feedbackText: expect.stringContaining(lookup[0]!) })
    expect((await core.positionMove('s', 2, { anchor: lookup[0], activity: '看看' })).ok).toBe(true)
  })

  it('keeps snapshot-bound cursor and revision through rollback and a concurrent publish', async () => {
    const { core, blueprint, now, dataDir, step } = await fixture()
    const previousL1 = core.getL1StaticPrompt()!
    expect(await consume(core, 'reader', now())).toContain('[当前状态]')
    await core.positionMove('mover', 1, { room: '卧室', activity: '看书' })
    const first = core.peek('reader')
    expect(first.text).toContain('看书')
    core.rollback('reader')
    expect(core.peek('reader').text).toBe(first.text)
    step(minute)
    blueprint.meta.houseName = '变更后房屋'
    await core.publish({ blueprint, expectedPublishedRevision: 1 })
    await core.positionMove('mover', 2, { room: '客厅', activity: '休息' })
    await core.commit('reader', first.commitToken, now())
    const next = core.peek('reader')
    expect(next.text).toContain('休息')
    expect(next.text).toContain('你的房屋被重新装修了：房屋由')
    expect(next.text).toContain('改名为变更后房屋')
    expect(next.text).not.toContain('原来你的房子')
    expect(next.text).not.toContain(previousL1)
    expect(next.text).not.toContain('【房间动线】')
    expect(next.text).not.toContain('【布局特点】')
    expect(next.text).not.toContain('看书')
    expect((await readLedger(dataDir, 'reader')).entries[0]?.event).toBe('看书')
    await core.commit('reader', next.commitToken, now())
    expect((await readLedger(dataDir, 'reader')).entries.map(entry => entry.event)).toEqual(['看书', '休息'])
    await core.positionMove('mover', 3, { activity: '写字' })
    await consume(core, 'reader', now())
    expect((await readLedger(dataDir, 'reader')).entries.map(entry => entry.event)).toEqual(['休息', '写字'])
  })

  it('mutes own turn and the earlier empty landing, but never mutes a wakePrefix', async () => {
    const { core, now, step, dataDir } = await fixture(7, 54)
    await consume(core, 'reader', now())
    step(6 * minute)
    await core.queryStatus()
    await core.positionMove('mover', 1, { room: '客厅', anchor: '三人沙发', activity: '阅读' })
    let text = core.peek('reader').text!
    expect(text).toContain('你醒了，')
    expect(text).toContain('阅读')
    await consume(core, 'reader', now())
    step(minute)
    await core.positionMove('mover', 2, { room: '卧室', activity: '走走' })
    step(minute)
    await core.positionMove('mover', 3, { anchor: '双人床', activity: '看书' })
    text = core.peek('reader').text!
    expect(text).toContain('看书')
    expect(text).not.toContain('走走')
    expect(text).not.toContain('你来到')
    expect((await readLedger(dataDir, 'mover')).entries.filter(entry => entry.seq > 2).every(entry => entry.isMuted)).toBe(true)
  })

  it('only annotates the absolute last non-wake entry before filtering muted entries', async () => {
    const { core, now, step } = await fixture()
    await consume(core, 's', now())
    await core.positionMove('other', 1, { activity: '读书' })
    step(minute)
    await core.positionMove('s', 1, { activity: '发呆' })
    expect(core.peek('s').text).toMatch(/读书/u)
    expect(core.peek('s').text).not.toContain('到现在')
  })

  it('records successful no-text replies but leaves failed turns and hints replayable', async () => {
    const { core, now, step } = await fixture(23, 28)
    await consume(core, 's', now())
    expect(core.peek('s')).toEqual({ text: null, commitToken: null })
    step(minute)
    await core.recordModelReply('s', now())
    step(minute)
    await core.queryStatus()
    const peek = core.peek('s')
    expect(peek.text).toContain('差不多该去睡觉')
    core.rollback('s')
    expect(core.peek('s')).toEqual(peek)
    await core.commit('s', peek.commitToken, now())
    expect(core.peek('s').text).toBeNull()
  })

  it('replays serialized context-cut token after restart without consuming later events, and discards stale tokens after /new', async () => {
    const { core, now, step, dataDir } = await fixture()
    await consume(core, 's', now())
    await core.positionMove('other', 1, { activity: '读书' })
    const plan = core.prepareReanchorSnapshot('s')!
    expect(plan.text).toContain('正在读书')
    expect(core.peek('s').text).toContain('读书')
    const persisted = JSON.parse(JSON.stringify(plan.token)) as HouseReanchorToken
    step(minute)
    await core.positionMove('other', 2, { activity: '写字' })
    await core.stop()
    const resumed = new HouseCore({ dataDir, now })
    cores.push(resumed)
    await resumed.start()
    await resumed.commitReanchorSnapshot('s', persisted)
    await resumed.commitReanchorSnapshot('s', persisted)
    expect(resumed.peek('s').text).toContain('写字')
    expect(resumed.peek('s').text).not.toContain('读书')
    await resumed.dropSessionLedger('s')
    await resumed.commitReanchorSnapshot('s', persisted)
    await expect(readLedger(dataDir, 's')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await consume(resumed, 's', now())).toContain('[当前状态]')
  })

  it('refreshes expired ledgers at the same logical timestamp before the timer runs', async () => {
    const { core, now, dataDir, step } = await fixture()
    await consume(core, 's', now())
    await core.positionMove('other', 1, { activity: '读书' })
    step(7 * day)
    const peek = core.peek('s')
    expect(peek.text).toContain('[当前状态]')
    expect(peek.text).not.toContain('[事件]')
    await core.commit('s', peek.commitToken, now())
    const ledger = await readLedger(dataDir, 's')
    expect(ledger.baselineInjected).toBe(true)
    expect(ledger.entries.every(entry => entry.event !== '读书')).toBe(true)
  })

  it('serializes simultaneous CAS for draft, publication and schedule', async () => {
    const { core, blueprint } = await fixture()
    const competing = async <T>(a: Promise<T>, b: Promise<T>, kind: string) => {
      const [left, right] = await Promise.allSettled([a, b])
      expect(left.status).toBe('fulfilled')
      expect(right.status).toBe('rejected')
      if (right.status === 'rejected') {
        expect(right.reason).toBeInstanceOf(HouseConflictError)
        expect(right.reason.body).toMatchObject({ code: 'conflict', kind })
        expect(right.reason.body.latest).toBeDefined()
      }
    }
    await competing(core.saveDraft({ blueprint, expectedDraftUpdatedAt: null }), core.saveDraft({ blueprint, expectedDraftUpdatedAt: null }), 'draft')
    expect((await core.bootstrap()).hasUnpublishedDraft).toBe(false)
    await competing(core.publish({ blueprint, expectedPublishedRevision: 1 }), core.publish({ blueprint, expectedPublishedRevision: 1 }), 'published')
    const schedule = (await core.bootstrap()).schedule!
    const req = { slots: schedule.slots, expectedUpdatedAt: schedule.updatedAt }
    await competing(core.saveSchedule(req), core.saveSchedule(req), 'schedule')
  })

  it('injects only remodel changes without previous L1 prompt after publishing an updated house', async () => {
    const { core, blueprint, now } = await fixture()
    const customOldL1 = '旧版自定义L1标记文案'
    await core.saveBakedPrompts({ kind: 'l1', text: customOldL1 })
    await consume(core, 'reader', now())

    const bedroom = blueprint.floors[0].roomSeeds.find(room => room.name === '卧室')!
    bedroom.wallStyle = 'war_brick'
    await core.publish({ blueprint, expectedPublishedRevision: 1 })

    const next = core.peek('reader')
    expect(next.text).toContain('你的房屋被重新装修了：卧室墙面改为伊拉克战损砖墙')
    expect(next.text).not.toContain(customOldL1)
    expect(next.text).not.toContain('原来你的房子')
    expect(next.text).not.toContain('【房间动线】')
    expect(next.text).not.toContain('【布局特点】')
  })
})
