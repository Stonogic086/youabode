import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { HOUSE_API_ROUTES } from '../src/house-web/core/http-protocol.ts'
import { createHouseSidecar } from '../src/house/sidecar.ts'
import { direct, group, okJson, tempHouseDir, wireFixture } from './house-sidecar.fixtures.ts'

it('keeps editor cookies and machine credentials on opposite sides of every v1 route', async () => {
  const f = await wireFixture(), cookie = await f.login()
  expect((await f.browser('state', undefined, cookie)).status).toBe(200)
  for (const [method, path] of [['GET', 'meta'], ['POST', 'context'], ['POST', 'move'], ['POST', 'ingress'],
    ['POST', 'complete'], ['GET', 'assets/missing'], ['GET', 'events']] as const) {
    expect((await f.raw(`/v1/${path}`, { method, headers: { cookie } })).status).toBe(401)
  }
  expect((await f.raw('/v1/meta')).status).toBe(401)
  expect((await f.raw('/v1/meta', { headers: { authorization: `Bearer ${randomUUID()}` } })).status).toBe(401)
  const headers = { authorization: `Bearer ${f.token}` }
  for (const key of ['state', 'saveDraft'] as const) {
    const { path, method } = HOUSE_API_ROUTES[key]
    expect([401, 403]).toContain((await f.raw(path, { method, headers })).status)
  }
  const open = await wireFixture({ webuiPassword: '' })
  expect((await open.browser('state')).status).toBe(200)
  expect([401, 403]).toContain((await open.raw(HOUSE_API_ROUTES.state.path, { headers: { authorization: `Bearer ${open.token}` } })).status)
})

it('holds an exclusive writer lock and rejects a non-loopback listener without a configured credential', async () => {
  const dataDir = await tempHouseDir()
  await expect(createHouseSidecar({ host: '0.0.0.0', token: '', dataDir, port: 0 })).rejects.toThrow(/token|令牌|凭证/iu)
  const f = await wireFixture({ dataDir })
  await expect(createHouseSidecar({ dataDir, token: randomUUID(), host: '127.0.0.1', port: 0 })).rejects.toThrow(/lock|锁|占用|使用中/iu)
  expect((await okJson(f.machine('meta'))).ready).toBe(true)
  await f.restart()
  expect((await okJson(f.machine('meta'))).ready).toBe(true)
})

it('denies disabled L1 operations independently and rejects malformed or oversized machine input', async () => {
  const f = await wireFixture({ features: [] })
  const context = { scope: group, mode: 'delta', turnId: 'turn' }
  for (const [endpoint, body] of [
    ['context', context], ['move', { scope: group, turnId: 'turn', callId: 'id', args: { activity: '看书' } }],
    ['complete', { scope: group, turnId: 'turn', receipt: 'no-delta', completedAt: new Date(f.clock.now).toISOString() }],
    ['ingress', { scope: group, eventId: 'id', shape: 'plain', addressed: false, text: '/状态' }], ['assets/missing', undefined],
  ] as const) expect((await f.machine(endpoint, body)).status).toBe(403)
  for (const patch of [{ mode: 'invalid' }, { layout: 'invalid' }, { scope: '' }, { turnId: 123 }]) {
    expect((await f.machine('context', { ...context, mode: 'snapshot', ...patch })).status).toBe(400)
  }
  const headers = { authorization: `Bearer ${f.token}`, 'content-type': 'application/json' }
  expect((await f.raw('/v1/context', { method: 'POST', headers, body: '{' })).status).toBe(400)
  expect((await f.raw('/v1/context', { method: 'POST', headers, body: 'x'.repeat(1024 * 1024 + 1) })).status).toBe(413)
  expect((await f.machine('missing')).status).toBe(404)
  expect((await f.machine('meta', {})).status).toBe(405)
})

it('advertises snapshot defaults and validates optional settings only in snapshot mode', async () => {
  const f = await wireFixture({ features: ['delta'] })
  expect((await okJson(f.machine('meta'))).snapshotDefaults).toEqual({
    recentWindowHours: 12, maxRecentEvents: 8, remodelStickyTurns: 3, remodelStickyMinutes: 30,
  })
  const body = { scope: group, turnId: 'snapshot-options', mode: 'snapshot' }
  for (const patch of [
    { mode: 'delta', snapshot: {} }, { snapshot: null }, { snapshot: { recentWindowHours: 25 } },
    { snapshot: { maxRecentEvents: -1 } }, { snapshot: { remodelStickyTurns: 11 } },
    { snapshot: { remodelStickyMinutes: 1441 } }, { snapshot: { recentWindowHours: 0.5 } },
    { snapshot: { touchActivity: 0 } }, { snapshot: { unknown: true } },
  ]) {
    const response = await f.machine('context', { ...body, ...patch })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ code: 'invalid_request' })
  }
  await okJson(f.machine('context', { ...body,
    snapshot: { recentWindowHours: 24, maxRecentEvents: 20, remodelStickyTurns: 10, remodelStickyMinutes: 1440, touchActivity: false } }))
})

it('issues a short-lived authenticated asset for the published floor plan, not a credential-bearing URL', async () => {
  const f = await wireFixture({ features: ['assets'] })
  expect((await f.machine('assets/missing')).status).toBe(404)
  expect((await f.context('snapshot', 'empty')).images).toEqual([])
  await f.publish()
  const image = (await f.context('snapshot', 'image')).images[0]
  expect(image.id).toEqual(expect.any(String))
  expect(JSON.stringify(image)).not.toContain(f.token)
  const path = `assets/${encodeURIComponent(image.id)}`
  expect((await f.raw(`/v1/${path}`)).status).toBe(401)
  const response = await f.machine(path)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/png')
  const bytes = Buffer.from(await response.arrayBuffer())
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  const editor = await f.browser('exportL3', undefined, await f.login())
  expect(bytes).toEqual(Buffer.from(await editor.arrayBuffer()))
  f.clock.now += 24 * 60 * 60_000
  expect((await f.machine(path)).status).toBe(404)
})

it('keeps private ingress text and actor labels out of group projections and request logs', async () => {
  const log = vi.fn()
  const f = await wireFixture({ log, features: ['cmd', 'delta'] })
  await f.publish()
  const secret = `chat-${randomUUID()}`, actor = `actor-${randomUUID()}`, cookie = await f.login()
  expect(await okJson(f.machine('ingress', { scope: direct, eventId: 'same-id', text: secret, shape: 'plain', addressed: false,
    actorLabel: actor }))).toEqual({ decision: 'pass' })
  const publicView = JSON.stringify(await f.context('delta', 'same-id', group))
  for (const value of [secret, actor, direct]) expect(publicView).not.toContain(value)
  await f.raw(`/v1/meta?token=${f.token}`, { headers: { cookie } }).then(r => expect(r.status).toBe(401))
  const entries = log.mock.calls.map(([entry]) => entry)
  const ingress = entries.find(entry => entry.path === '/v1/ingress')
  expect(ingress).toMatchObject({ apiMajor: 1, scopeHash: expect.any(String), elapsedMs: expect.any(Number),
    requestId: expect.any(String), status: 200 })
  expect(entries.find(entry => entry.path === '/v1/context')?.scopeHash).not.toBe(ingress.scopeHash)
  for (const value of [f.token, cookie, secret, actor, direct, group]) expect(JSON.stringify(entries)).not.toContain(value)
})

it('does not let a replacement credential inherit cached ingress responses or complete another credential’s turn', async () => {
  const f = await wireFixture({ features: ['cmd', 'delta'] })
  const status = { scope: direct, eventId: 'shared', shape: 'plain', addressed: false, text: '/状态' }
  const prior = await okJson(f.machine('ingress', status))
  await f.publish()
  const delta = await f.context('delta', 'turn')
  await f.restart(randomUUID())
  expect((await okJson(f.machine('ingress', status))).replyText).not.toBe(prior.replyText)
  expect((await f.machine('complete', { scope: group, turnId: 'turn', receipt: delta.receipt,
    completedAt: new Date(f.clock.now).toISOString() })).status).toBe(409)
})
