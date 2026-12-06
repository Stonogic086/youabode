import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOUSE_API_ROUTES, HOUSE_EVENT_TYPES } from '../src/house-web/core/http-protocol.ts'
import { buildL3ExportLayout } from '../src/house-web/core/l3-export-layout.ts'
import { HouseCore, type HouseCoreEvent } from '../src/house/core.ts'
import { HouseHttpAuth } from '../src/house/http-auth.ts'
import { HouseHttpServer } from '../src/house/http-server.ts'
import { blueprint, bootstrap, cleanup, conflicts, date, draft, fixture, pixels, preview, raw, schedule, state } from './house-http-sse-M2.fixtures.ts'

describe('house HTTP and SSE M2', () => {
  it('serves static assets, frozen JSON routes, empty delete, and a cropped no-grid PNG', async () => {
    const { mock, send, url } = await fixture()
    const html = await fetch(url())
    expect(html.headers.get('content-type')).toContain('text/html')
    expect(await html.text()).toContain('type="module"')
    const script = await fetch(`${url()}/app.js`, { method: 'HEAD' })
    expect(script.headers.get('content-type')).toContain('text/javascript')
    expect(await script.text()).toBe('')
    for (const path of ['/no.js', '/outside.json', '/%2e%2e%2foutside.json']) {
      expect((await fetch(`${url()}${path}`)).status).toBe(404)
    }
    expect(await (await send('bootstrap')).json()).toEqual(bootstrap)
    expect(await (await send('state')).json()).toEqual(state)
    expect(await (await send('getDraft')).json()).toEqual(draft)
    const body = { blueprint, expectedDraftUpdatedAt: date }
    expect(await (await send('saveDraft', { body })).json()).toEqual(draft)
    expect(mock.saveDraft).toHaveBeenCalledWith(body)
    expect((await send('deleteDraft')).status).toBe(204)
    expect(mock.deleteDraft).toHaveBeenCalledOnce()
    const publish = { blueprint, expectedPublishedRevision: 0 }
    expect(await (await send('previewPublish', { body: publish })).json()).toEqual(preview)
    expect(mock.publish).not.toHaveBeenCalled()
    const blocked = { ...publish, blueprint: { ...blueprint, revision: 10 } }
    expect(await (await send('previewPublish', { body: blocked })).json()).toMatchObject({ ok: false })
    expect(await (await send('publish', { body: publish })).json()).toEqual({ blueprint, affectedScheduleSlots: [] })
    expect((await (await send('templates')).json()).templates.map((entry: { id: string }) => entry.id)).toEqual(['one-bedroom', 'two-bedroom'])
    expect(await (await send('saveSchedule', { body: { slots: [], expectedUpdatedAt: date } })).json()).toEqual({ schedule, worldState: null })
    const png = await send('exportL3')
    expect(png.headers.get('content-type')).toBe('image/png')
    const bytes = Buffer.from(await png.arrayBuffer())
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const decoded = pixels(bytes)
    const layout = buildL3ExportLayout(blueprint)!
    expect([decoded.width, decoded.height]).toEqual([layout.size.width, layout.size.height])
    expect(decoded.image.length).toBe((decoded.width + 1) * decoded.height)
    expect(decoded.pixel(0, 0)).toBe(255)
    expect(decoded.pixel(layout.scaleGrid.topLeft.x, layout.scaleGrid.topLeft.y)).toBe(25)
    expect(decoded.label).toContain(blueprint.floors[0].roomSeeds[0]!.name)
    mock.bootstrap.mockResolvedValueOnce({ ...bootstrap, hasPublishedBlueprint: false, publishedBlueprint: null, bakedHouse: null })
    expect((await send('exportL3')).status).toBe(404)
  })

  it('maps all three CAS conflict kinds and rejects invalid bodies before touching the core', async () => {
    const { mock, send, url } = await fixture()
    const scenarios = [
      ['saveDraft', { blueprint, expectedDraftUpdatedAt: null }, 'draft'],
      ['previewPublish', { blueprint, expectedPublishedRevision: 1 }, 'published'],
      ['publish', { blueprint, expectedPublishedRevision: 1 }, 'published'],
      ['saveSchedule', { slots: [], expectedUpdatedAt: null }, 'schedule'],
    ] as const
    for (const [key, body, kind] of scenarios) {
      const response = await send(key, { body })
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual(conflicts[kind])
    }
    const invalid = await send('saveSchedule', { body: { slots: [], expectedUpdatedAt: 'invalid' } })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toEqual({ code: 'invalid_schedule', message: '示例错误', issues: [] })
    mock.saveDraft.mockClear()
    expect((await send('saveDraft', { body: [] })).status).toBe(400)
    expect((await send('saveDraft', { body: { blueprint }, headers: { 'Content-Type': 'text/plain' } })).status).toBe(400)
    expect(await raw(url(), 'PUT', HOUSE_API_ROUTES.saveDraft.path, { 'Content-Type': 'application/json' }, ['{'])).toBe(400)
    expect(await raw(url(), 'PUT', HOUSE_API_ROUTES.saveDraft.path, { 'Content-Type': 'application/json', 'Content-Length': '2000000' })).toBe(413)
    const half = 'a'.repeat(600_000)
    expect(await raw(url(), 'PUT', HOUSE_API_ROUTES.saveDraft.path, { 'Content-Type': 'application/json' }, [half, half])).toBe(413)
    expect(mock.saveDraft).not.toHaveBeenCalled()
  })

  it('blocks browser cross-site writes and external DNS authorities on the no-passcode loopback listener', async () => {
    const { mock, send, url } = await fixture()
    expect((await send('saveAgentProfile', { body: { agentName: '跨域' }, headers: { Origin: 'https://elsewhere.example' } })).status).toBe(403)
    expect(mock.saveAgentProfile).not.toHaveBeenCalled()
    expect((await send('deleteDraft', { headers: { Origin: 'https://elsewhere.example' } })).status).toBe(403)
    expect((await send('deleteDraft', { headers: { Origin: url(), 'Sec-Fetch-Site': 'same-site' } })).status).toBe(403)
    expect(await raw(url(), 'GET', HOUSE_API_ROUTES.bootstrap.path, { Host: 'elsewhere.example', 'Sec-Fetch-Site': 'same-origin' })).toBe(403)
    expect(mock.deleteDraft).not.toHaveBeenCalled()
    expect(mock.bootstrap).not.toHaveBeenCalled()
    expect((await send('deleteDraft', { headers: { Origin: url() } })).status).toBe(204)
  })

  it('streams only the documented browser event payloads and closes cleanly on stop', async () => {
    const { send, emit, server, listeners } = await fixture()
    const response = await send('events')
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const stream = response.body!.getReader()
    const decoder = new TextDecoder()
    let bytes = decoder.decode((await stream.read()).value)
    expect(bytes).toContain(': connected\n\n')
    const events = {
      'state.mutated': { worldState: null, recentActivityLog: state.recentActivityLog },
      'blueprint.saved': { revision: 1, blueprintId: blueprint.blueprintId },
      'baked.updated': { bakedHouse: bootstrap.bakedHouse! },
      'schedule.updated': { schedule }, 'config.updated': { houseModuleEnabled: false },
      log: { ts: 0, source: 'core', module: 'sidecar', level: 'info', msg: '服务已就绪' },
    }
    emit({ type: 'dnd.ended', data: {} })
    emit({ type: 'schedule.switched', data: { slotId: 'host-only' } })
    emit({ type: 'state.mutated', data: events['state.mutated'] })
    emit({ type: 'blueprint.saved', data: events['blueprint.saved'] })
    emit({ type: 'baked.updated', data: events['baked.updated'] })
    emit({ type: 'schedule.updated', data: events['schedule.updated'] })
    emit({ type: 'config.updated', data: events['config.updated'] })
    emit({ type: 'log', data: { ...events.log, source: 'core', level: 'info' } })
    await server.stop()
    for (let item = await stream.read(); !item.done; item = await stream.read()) bytes += decoder.decode(item.value)
    expect(bytes).toBe(`: connected\n\n${HOUSE_EVENT_TYPES.map(type => `event: ${type}\ndata: ${JSON.stringify(events[type])}\n\n`).join('')}`)
    expect(listeners.size).toBe(0)
  })

  it('protects all API paths, persists 7-day cookies, rotates passcodes and revokes connected SSE', async () => {
    const { dataDir, send, server, startConfig } = await fixture('first-phrase')
    const verify = (passcode: string) => send('verifyPasscode', { body: { passcode } })
    for (const key of Object.keys(HOUSE_API_ROUTES) as Array<keyof typeof HOUSE_API_ROUTES>) {
      if (key !== 'verifyPasscode') expect((await send(key)).status).toBe(401)
    }
    expect((await verify('wrong')).status).toBe(401)
    const login = await verify('first-phrase')
    expect(login.status).toBe(204)
    const cookie = login.headers.get('set-cookie')!
    expect(cookie).toMatch(/Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax/u)
    const headers = { Cookie: cookie.split(';')[0]! }
    const firstSecret = await readFile(join(dataDir, '.session_secret'), 'utf8')
    expect(firstSecret).not.toContain('first-phrase')
    expect((await (await send('bootstrap', { headers })).text()).includes('first-phrase')).toBe(false)
    await server.stop()
    await server.start(startConfig)
    expect((await send('state', { headers })).status).toBe(200)
    const stream = (await send('events', { headers })).body!.getReader()
    expect((await stream.read()).done).toBe(false)
    await server.reconfigure({ ...startConfig, passcode: 'second-phrase' })
    expect((await stream.read()).done).toBe(true)
    expect((await send('state', { headers })).status).toBe(401)
    expect((await verify('first-phrase')).status).toBe(401)
    expect((await verify('second-phrase')).status).toBe(204)
    expect(await readFile(join(dataDir, '.session_secret'), 'utf8')).not.toBe(firstSecret)
    const restarted = new HouseHttpAuth(dataDir)
    await restarted.configure('second-phrase')
    expect(restarted.allows(headers.Cookie)).toBe(false)
    const newLogin = await verify('second-phrase')
    expect(restarted.allows(newLogin.headers.get('set-cookie')!.split(';')[0])).toBe(true)
  })

  it('rechecks a credential after receiving a body across a passcode rotation', async () => {
    const { mock, server, startConfig, send, url } = await fixture('before')
    const login = await send('verifyPasscode', { body: { passcode: 'before' } })
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const value = JSON.stringify({ blueprint })
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(`${url()}${HOUSE_API_ROUTES.saveDraft.path}`, { method: 'PUT', headers: {
        Expect: '100-continue', Cookie: cookie, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(value)),
      } }, res => { res.resume(); resolve(res.statusCode!) })
      req.setTimeout(2_000, () => req.destroy(new Error('request timeout')))
      req.once('error', reject)
      req.once('continue', () => { void server.reconfigure({ ...startConfig, passcode: 'after' }).then(() => req.end(value), reject) })
      req.flushHeaders()
    })
    expect(status).toBe(401)
    expect(mock.saveDraft).not.toHaveBeenCalled()
  })

  async function realCoreFixture() {
    const dataDir = await mkdtemp(join(tmpdir(), 'house-http-core-m2-'))
    cleanup.push(() => rm(dataDir, { recursive: true, force: true }))
    const core = new HouseCore({ dataDir, now: () => Date.parse(date) })
    cleanup.push(() => core.stop())
    await core.start()
    const http = new HouseHttpServer(core)
    cleanup.push(() => http.stop())
    await http.start({ ...core.getConfig().webUi, port: 0 })
    const base = `http://127.0.0.1:${http.address()!.port}`
    const send = (key: keyof typeof HOUSE_API_ROUTES, body?: unknown) => {
      const { path, method } = HOUSE_API_ROUTES[key]
      return fetch(`${base}${path}`, { method, signal: AbortSignal.timeout(2_000),
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    }
    return { core, dataDir, send }
  }

  it('uses the real core for draft isolation and competing HTTP publication', async () => {
    const { send } = await realCoreFixture()
    expect((await send('saveDraft', { blueprint, expectedDraftUpdatedAt: null })).status).toBe(200)
    expect(await (await send('bootstrap')).json()).toMatchObject({ hasPublishedBlueprint: false, hasUnpublishedDraft: true })
    const incoming = { blueprint, expectedPublishedRevision: 0 }
    expect(await (await send('previewPublish', incoming)).json()).toMatchObject({ ok: true })
    expect(await (await send('state')).json()).toMatchObject({ publishedRevision: 0 })
    const results = await Promise.all([send('publish', incoming), send('publish', incoming)])
    expect(results.map(result => result.status).sort()).toEqual([200, 409])
    expect(await results.find(result => result.status === 409)!.json()).toMatchObject({ kind: 'published', latest: { revision: 1 } })
    expect(await (await send('bootstrap')).json()).toMatchObject({ hasPublishedBlueprint: true, hasUnpublishedDraft: false })
  })

  it('saves only the profile, validates both fields atomically and broadcasts complete metadata', async () => {
    const { core, dataDir, send } = await realCoreFixture()
    const defaults = { agentName: '肥鱼', houseModuleEnabled: true }
    expect((await core.bootstrap()).hostMeta).toEqual(defaults)
    await core.publish({ blueprint, expectedPublishedRevision: 0 })
    const published = () => readFile(join(dataDir, 'blueprint.json'), 'utf8')
    const original = await published()
    const events: HouseCoreEvent[] = []
    core.subscribe(event => { events.push(event) })
    const put = (body: unknown) => send('saveAgentProfile', body)
    const profile = { agentName: '🐟🐟🐟🐟🐟', avatarUrl: 'data:image/png;base64,iVBORw0KGgo=' }
    const hostMeta = { ...defaults, ...profile }
    const saved = await put({ ...profile, agentName: ` ${profile.agentName} ` })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual({ hostMeta })
    expect(events).toEqual([{ type: 'config.updated', data: { houseModuleEnabled: true, hostMeta } }])
    expect(JSON.parse(await readFile(join(dataDir, 'house_config.json'), 'utf8'))).toMatchObject(profile)
    for (const body of [{ agentName: '一二三四五六' }, { avatarUrl: 1 },
      ...['data:image/svg+xml;base64,AAAA', 'javascript:alert(1)', 'data:image/png;base64,<>', '/local.png',
        `https://example.test/${'a'.repeat(2048)}`, `data:image/webp;base64,${'A'.repeat(262144)}`]
        .map(avatarUrl => ({ agentName: '变更', avatarUrl }))]) {
      expect((await put(body)).status).toBe(400)
    }
    expect(events).toHaveLength(1)
    expect((await core.bootstrap()).hostMeta).toEqual(hostMeta)
    await core.stop()
    await core.start()
    expect((await core.bootstrap()).hostMeta).toEqual(hostMeta)
    expect(await (await put({ avatarUrl: 'https://example.test/fish.png' })).json()).toEqual({
      hostMeta: { ...hostMeta, avatarUrl: 'https://example.test/fish.png' },
    })
    expect(await (await put({ avatarUrl: null, agentName: '  ' })).json()).toEqual({ hostMeta: defaults })
    expect(events.at(-1)).toEqual({ type: 'config.updated', data: { houseModuleEnabled: true, hostMeta: defaults } })
    expect(await published()).toBe(original)
    await core.updateConfig({ enabled: false })
    expect(events.filter(e => e.type === 'config.updated').at(-1)).toEqual({ type: 'config.updated', data: { houseModuleEnabled: false } })
  })

  it('rejects expired cookies, keeps the old listener and auth on port collision, and supports successful rebind', async () => {
    const { dataDir, send, server, startConfig, warn } = await fixture()
    let now = 1_800_000_000_000
    const auth = new HouseHttpAuth(join(dataDir, 'expiry'), () => now)
    await auth.configure('test-phrase')
    const token = auth.verify('test-phrase', true)!
    expect(token).toContain('; Secure')
    expect(auth.allows(token.split(';')[0])).toBe(true)
    now += 604800 * 1000
    expect(auth.allows(token.split(';')[0])).toBe(false)
    const previous = server.address()!.port
    const blocker = createServer()
    cleanup.push(() => new Promise(resolve => blocker.close(resolve)))
    await new Promise<void>(resolve => blocker.listen({ host: startConfig.host, port: 0 }, resolve))
    const occupied = (blocker.address() as AddressInfo).port
    await expect(server.reconfigure({ ...startConfig, port: occupied, passcode: 'should-not-activate' })).rejects.toThrow(/已被占用.*保留原监听/u)
    expect(server.address()!.port).toBe(previous)
    expect((await send('state')).status).toBe(200)
    expect((await send('verifyPasscode', { body: { passcode: 'should-not-activate' } })).status).toBe(404)
    await server.reconfigure({ ...startConfig, host: '0.0.0.0' })
    expect(server.address()!.address).toBe('0.0.0.0')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('\u001b[33m'))
    expect((await send('state')).status).toBe(200)
  })
})
