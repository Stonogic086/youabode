import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { formatDiagnosticLog, HOUSE_LOG_MAX_BYTES } from '../src/house-web/core/diagnostic-export.mjs'
import { HOUSE_API_ROUTES } from '../src/house-web/core/http-protocol.ts'
import type { HouseLogEntry } from '../src/house-web/core/log-protocol.ts'
import { createLogRedactor } from '../src/house/log-redaction.ts'
import { HouseLogger } from '../src/house/logger.ts'
import { okJson, tempHouseDir, wireFixture } from './house-sidecar.fixtures.ts'

it('limits metadata and filters keys, paths, credentials and line breaks', () => {
  const dir = join(homedir(), 'house-fixture')
  const scrub = createLogRedactor(dir)
  scrub.protect('unique-credential')
  const hidden = ['Token', 'webuiPassword', 'Cookie', 'Authorization', 'text', 'prompt']
  const allowed = [...hidden, 'path', 'stack', 'extra']
  const meta = scrub.meta(allowed, {
    ...Object.fromEntries(hidden.map(key => [key, 'PRIVATE'])),
    payload: 'PRIVATE', path: `${dir}/house ${homedir()}/src\r\nnext`,
    stack: 'Bearer private-token unique-credential',
    extra: '中'.repeat(170),
  })
  expect(meta).toEqual({ path: '<dataDir>/house ~/src next', stack: '[redacted] [redacted]', extra: '中'.repeat(160) })
})

it('retains 500 recent entries and expires Debug once at 30 minutes', async () => {
  vi.useFakeTimers()
  const logger = new HouseLogger()
  try {
    logger.emit('completed')
    expect(logger.recent()).toEqual([])
    const start = Date.now()
    expect(logger.setDebug(true)).toEqual({ enabled: true, expiresAt: start + 30 * 60_000 })
    for (let index = 0; index < 510; index++) logger.emit('completed', { status: 200, elapsedMs: index })
    expect(logger.recent()).toHaveLength(500)
    await vi.advanceTimersByTimeAsync(30 * 60_000 - 1)
    expect(logger.debugState().enabled).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(logger.debugState()).toEqual({ enabled: false, expiresAt: null })
    logger.emit('completed')
    expect(logger.recent().filter(entry => entry.module === 'console')).toMatchObject([
      { msg: '详细追踪状态已变更', meta: { enabled: false, reason: 'expired' } },
    ])
  } finally {
    await logger.stop()
    vi.useRealTimers()
  }
})

it('rotates files within the byte limit, removes the oldest and deduplicates history', async () => {
  const dir = await tempHouseDir()
  const logs = join(dir, 'logs')
  await mkdir(logs)
  const names = ['youabode.jsonl', 'youabode.1.jsonl', 'youabode.2.jsonl']
  const older: HouseLogEntry = { ts: 1, level: 'info', source: 'core', module: 'sidecar', msg: '服务已就绪' }
  for (const [i, name] of names.entries()) {
    const line = JSON.stringify({ ...older, ts: older.ts + 2 - i }) + '\n'
    await writeFile(join(logs, name), line + '\n'.repeat(HOUSE_LOG_MAX_BYTES - Buffer.byteLength(line)))
  }
  const logger = new HouseLogger(dir, () => 4)
  logger.emit('closing', { reason: 'shutdown' })
  const history = await logger.history()
  await logger.stop()
  expect(history.map(entry => entry.ts)).toEqual([2, 3, 4])
  expect((await readdir(logs)).sort()).toEqual([...names].sort())
  for (const name of names) expect((await stat(join(logs, name))).size).toBeLessThanOrEqual(HOUSE_LOG_MAX_BYTES)
  expect(await readFile(join(logs, names[0]!), 'utf8')).toContain('服务正在关闭')
})

it('formats the locked offline template and drops the oldest lines at the UTF-8 byte limit', () => {
  const now = new Date(2026, 11, 6, 16, 40)
  const adapterInfo = { hostMode: 'managed' as const, adapterName: 'astrbot_plugin_youabode', adapterVersion: '0.1.0' }
  const entries: HouseLogEntry[] = Array.from({ length: 7_000 }, (_, i) => ({
    ts: +now + i, level: 'warn', source: 'adapter', module: 'client', msg: 'Sidecar 返回非预期状态',
    req: 'aabbccdd', meta: { route: '/v1/context', status: 409, elapsedMs: i, code: '中'.repeat(100) },
  }))
  const result = formatDiagnosticLog({ summary: null, coreEntries: [], adapterInfo, adapterEntries: entries, now })
  expect(result.filename).toBe('youabode-diag-20261206-164000.log')
  expect(result.text).toContain('主仓版本: 离线不可达\n运行模式: managed（托管内置 Sidecar）')
  expect(result.text).toContain('户型状态: 离线不可达')
  expect(result.text).toContain('日志范围: 已按 1.8 MiB 上限截断')
  expect(result.text).toContain('[WARN ] [adapter/client] [req=aabbccdd] Sidecar 返回非预期状态')
  expect(result.text).not.toContain('elapsedMs=0 ')
  expect(result.text).toContain('elapsedMs=6999 ')
  expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(HOUSE_LOG_MAX_BYTES)
})

it('protects diagnostic endpoints and records safe request context and caught exceptions', async () => {
  const f = await wireFixture({ features: ['cmd', 'l2'] })
  const cookie = await f.login()
  for (const key of ['logs', 'setLogDebug', 'exportLogs'] as const) {
    const body = key === 'setLogDebug' ? { enabled: true } : undefined
    expect((await f.browser(key, body)).status).toBe(401)
    const { method, path } = HOUSE_API_ROUTES[key]
    const init = body ? { body: JSON.stringify(body) } : {}
    const denied: Record<string, string>[] = [{ authorization: `Bearer ${f.token}` }, { cookie, origin: 'https://other.invalid' }]
    for (const headers of denied) {
      expect((await f.raw(path, { ...init, method, headers: { ...headers, 'content-type': 'application/json' } })).status).toBe(403)
    }
  }
  expect((await f.browser('setLogDebug', { enabled: 'yes' }, cookie)).status).toBe(400)
  expect((await okJson(f.browser('setLogDebug', { enabled: true }, cookie))).enabled).toBe(true)
  const sensitive = { scope: 'user:1234567890', text: 'private-chat-fixture' }
  const response = await f.machine('ingress', { ...sensitive, eventId: 'event', shape: 'plain', addressed: false })
  expect(response.status).toBe(200)
  const spy = vi.spyOn(f.core, 'readV1Context').mockRejectedValueOnce(new Error(`private-stack-message ${f.token}`))
  expect((await f.machine('context', { scope: sensitive.scope, mode: 'snapshot', turnId: 'turn' })).status).toBe(500)
  spy.mockRestore()
  const exported = await okJson(f.browser('exportLogs', undefined, cookie))
  expect(exported.summary).toMatchObject({ ready: true, features: ['cmd', 'l2'], publishedRev: null })
  expect(exported.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ req: response.headers.get('x-request-id')!.slice(0, 8), scope: expect.stringMatching(/^[0-9a-f]{8}$/),
      msg: '接口请求完成', meta: expect.objectContaining({ route: '/v1/ingress', status: 200 }) }),
    expect.objectContaining({ msg: '接口处理内部异常', meta: expect.objectContaining({ route: '/v1/context', status: 500, stack: expect.any(String) }) }),
  ]))
  for (const value of [f.token, cookie, sensitive.scope, sensitive.text, 'private-stack-message']) {
    expect(JSON.stringify(exported)).not.toContain(value)
  }
  await f.restart()
  expect((await okJson(f.browser('logs', undefined, await f.login()))).debug).toEqual({ enabled: false, expiresAt: null })
})
