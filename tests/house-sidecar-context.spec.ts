import { expect, it } from 'vitest'
import { group, okJson, wireFixture } from './house-sidecar.fixtures.ts'

it('reports an unpublished house as ready without injecting or advertising an extra command', async () => {
  const f = await wireFixture()
  const meta = await okJson(f.machine('meta'))
  expect(meta).toMatchObject({ apiMajor: 1, ready: true, published: false,
    features: { cmd: true, move: true, delta: false, assets: false, events: false },
    commands: [{ name: '/状态', kind: 'status' }], toolSchema: expect.any(Object) })
  expect(JSON.stringify(meta.toolSchema)).not.toContain('house_status')
  for (const layout of ['split', 'singleTurn'] as const) {
    const context = await f.context('snapshot', 'unpublished', group, layout)
    expect(context).toMatchObject({ systemBlock: '', systemRev: expect.any(String), turnBlock: '', images: [] })
    expect(context).not.toHaveProperty('receipt')
  }
  const reply = await okJson(f.machine('ingress', { scope: group, eventId: 'status', shape: 'addressedPlain', addressed: true, text: '/状态' }))
  expect(reply).toMatchObject({ decision: 'reply', replyText: expect.stringMatching(/未.*(?:配置|发布)/u) })
})

it('projects the active slot, sleep/DND and landing point without consuming or issuing a receipt', async () => {
  const f = await wireFixture({ features: ['delta'] })
  await f.publish()
  const schedule = (await f.core.bootstrap()).schedule!
  const note = '醒来后整理书单'
  f.clock.now = Date.parse('2026-10-11T01:00:00+08:00')
  await f.core.saveSchedule({ slots: schedule.slots.map(slot => ({ ...slot, note: slot.isSleep ? note : '白天备注' })), timeZone: 'Asia/Shanghai' })
  const status = await f.core.queryStatus()
  expect(status).toMatchObject({ roomName: '卧室', anchorName: '双人床', isSleep: true, dnd: true })
  const first = await f.context('snapshot', 'first')
  expect(first.turnBlock).toContain('卧室的双人床')
  expect(first.turnBlock).toContain(status.activity)
  expect(first.turnBlock).toMatch(/睡眠|入睡|熟睡/u)
  expect(first.turnBlock).toContain('免打扰')
  expect(first.turnBlock).toContain(`注：${note}`)
  expect(first.turnBlock).not.toContain('白天备注')
  expect(first).not.toHaveProperty('receipt')
  expect(await f.context('snapshot', 'again')).toEqual(first)
  const merged = await f.context('snapshot', 'one-slot', group, 'singleTurn')
  expect(merged.systemBlock).toBe('')
  expect(merged.turnBlock).toContain('客厅')
  expect(merged.turnBlock).toContain(first.turnBlock)
  // Only a delta opens a cursor: an intervening world change predates this scope's first delta.
  expect((await f.core.positionMove('fixture-other', 1, { activity: '重新阅读' })).ok).toBe(true)
  const fresh = await f.context('delta', 'new-ledger')
  expect(fresh.turnBlock).toContain('[当前状态]')
  expect(fresh.turnBlock).not.toContain('[事件]')
})

it('tracks the rendered system text through same-revision console edits with the move tool disabled', async () => {
  const f = await wireFixture({ features: [] })
  await f.publish()
  const meta = await okJson(f.machine('meta'))
  expect(meta.features.move).toBe(false)
  expect(meta).not.toHaveProperty('toolSchema')
  const original = await f.context('snapshot', 'before-edit')
  expect(original.systemBlock).toBeTruthy()
  const revision = (await f.core.state()).publishedRevision
  const updated = '窗边多了一把蓝椅子。'
  const cookie = await f.login()
  const edit = (text: string) => okJson(f.browser('saveBakedPrompts', { kind: 'l1', text }, cookie))
  await edit(updated)
  const changed = await f.context('snapshot', 'after-edit')
  expect(changed.systemBlock).toContain(updated)
  expect(changed.systemRev).not.toBe(original.systemRev)
  await edit(original.systemBlock)
  const restored = await f.context('snapshot', 'restored')
  expect(restored.systemRev).toBe(original.systemRev)
  expect((await f.core.state()).publishedRevision).toBe(revision)
})

it('omits the actual pending move hint when move is disabled, without dropping the active slot note', async () => {
  const f = await wireFixture({ features: ['delta'] })
  await f.publish()
  const [awake, sleep] = (await f.core.bootstrap()).schedule!.slots
  const slot = { ...awake!, slotId: 'later', startTime: '12:01', activity: '弹琴', idleEnterMinutes: 5, forceEnterMinutes: 15, note: '下一时段' }
  await f.core.saveSchedule({ slots: [{ ...awake!, note: '当前时段' }, slot, sleep!], timeZone: 'Asia/Shanghai' })
  await f.core.recordModelReply('editor', f.clock.now)
  f.clock.now += 60_000
  expect((await f.core.state()).worldState?.pendingTransition?.targetActivity).toBe('弹琴')
  expect(f.core.peek('editor').text).toContain('position_move')
  for (const mode of ['snapshot', 'delta'] as const) {
    const result = await f.context(mode, `pending-${mode}`)
    expect(`${result.turnBlock}${result.systemBlock}`).not.toMatch(/position_move|调用移动工具/u)
    if (mode === 'snapshot') expect(result.turnBlock).toContain('注：当前时段')
  }
})

it('injects only remodel diff in delta turnBlock after publishing an updated house without repeating previous L1', async () => {
  const f = await wireFixture({ features: ['delta'] })
  await f.publish()
  const first = await f.context('delta', 'turn-1')
  const oldSystemBlock = first.systemBlock
  expect(oldSystemBlock).toContain('【房间动线】')
  expect(await okJson(f.machine('complete', {
    scope: group, turnId: 'turn-1', receipt: first.receipt, completedAt: new Date(f.clock.now).toISOString(),
  }))).toEqual({ applied: true })

  const blueprint = (await f.core.bootstrap()).publishedBlueprint!
  const bedroom = blueprint.floors[0].roomSeeds.find(room => room.name === '卧室')!
  bedroom.wallStyle = 'war_brick'
  await f.core.publish({ blueprint, expectedPublishedRevision: blueprint.revision })

  const next = await f.context('delta', 'turn-2')
  expect(next.turnBlock).toContain('你的房屋被重新装修了：卧室墙面改为伊拉克战损砖墙')
  expect(next.turnBlock).not.toContain('原来你的房子')
  expect(next.turnBlock).not.toContain(oldSystemBlock)
  expect(next.turnBlock).not.toContain('【房间动线】')
  expect(next.turnBlock).not.toContain('【布局特点】')
  expect(next.systemBlock).toContain('伊拉克战损砖墙')
  expect(next.systemBlock).not.toBe(oldSystemBlock)
})
