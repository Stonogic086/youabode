import { expect, it } from 'vitest'
import { DEFAULT_COMMAND_ALIASES } from '../src/house/command-aliases.ts'
import { HOUSE_API_ROUTES } from '../src/house-web/core/http-protocol.ts'
import { group, okJson, wireFixture } from './house-sidecar.fixtures.ts'

it('validates both aliases against UTF-16, whitespace, defaults and the reserved command', async () => {
  const f = await wireFixture(), cookie = await f.login()
  const put = (commands: Record<string, unknown>) => f.browser('saveSettings', { commands }, cookie)
  expect((await okJson(f.browser('getSettings', undefined, cookie))).commands).toEqual(DEFAULT_COMMAND_ALIASES)
  for (const status of ['看看', '/', '/tooLong1234567890', '/看 看', ' /看看', '/看看 ', '/😃😃😃😃😃😃😃😃', '/new']) {
    expect((await put({ status, wake: '' })).status, status).toBe(400)
  }
  for (const commands of [
    { status: '/相同', wake: '/相同' }, { status: '', wake: '/状态' }, { status: '/强制唤醒', wake: '' },
    { status: '', wake: '/new' }, { status: 123, wake: '' }, { status: '' }, { status: '/状态', wake: '', extra: true },
  ]) expect((await put(commands)).status, JSON.stringify(commands)).toBe(400)
  const commands = { status: '/123456789012345', wake: '/😃😃😃😃😃😃😃看' }
  expect(await (await put(commands)).json()).toEqual({ commands })
})

it('shares saved aliases between console, the live event and ingress, then restores defaults', async () => {
  const f = await wireFixture({ features: ['cmd', 'l2'] }), cookie = await f.login()
  const commands = { status: '/看看', wake: '/叫醒' }
  const events = await f.raw(HOUSE_API_ROUTES.events.path, { headers: { cookie } })
  const reader = events.body!.getReader()
  try {
    expect(await okJson(f.browser('saveSettings', { commands }, cookie))).toEqual({ commands })
    const decoder = new TextDecoder()
    let received = ''
    while (!received.includes(JSON.stringify(commands))) {
      const { done, value } = await reader.read()
      if (done) break
      received += decoder.decode(value, { stream: true })
    }
    expect(received).toContain('event: config.updated\n')
    expect(received).toContain(JSON.stringify(commands))
  } finally { await reader.cancel() }
  expect((await okJson(f.machine('meta'))).commands).toEqual([
    { name: '/看看', kind: 'status' }, { name: '/叫醒', kind: 'force_wake' },
  ])
  const ingress = (text: string) => okJson(f.machine('ingress', { scope: group, eventId: text, text, shape: 'plain', addressed: true }))
  expect(await ingress('/看看')).toMatchObject({ decision: 'reply' })
  expect(await ingress('/叫醒')).toEqual({ decision: 'reply', replyText: '当前接入未启用强制唤醒' })
  expect(await ingress('/状态')).toEqual({ decision: 'pass' })
  expect(await ingress('/强制唤醒')).toEqual({ decision: 'pass' })
  await f.restart()
  const nextCookie = await f.login()
  expect(await okJson(f.browser('getSettings', undefined, nextCookie))).toEqual({ commands })
  expect(await okJson(f.browser('saveSettings', { commands: { status: '', wake: '' } }, nextCookie)))
    .toEqual({ commands: DEFAULT_COMMAND_ALIASES })
  expect((await okJson(f.machine('meta'))).commands).toEqual([
    { name: '/状态', kind: 'status' }, { name: '/强制唤醒', kind: 'force_wake' },
  ])
  const repeated = await ingress('/状态')
  expect(repeated).toEqual({ decision: 'pass' })
  expect(await okJson(f.machine('ingress', { scope: group, eventId: 'after-restore', text: '/状态', shape: 'plain', addressed: true })))
    .toMatchObject({ decision: 'reply' })
  const logs = (await okJson(f.browser('exportLogs', undefined, nextCookie))).entries
  expect(logs).toEqual(expect.arrayContaining([
    expect.objectContaining({ msg: '控制台配置已保存', meta: { target: 'settings' } }),
  ]))
  expect(JSON.stringify(logs)).not.toContain('/看看')
  expect(JSON.stringify(logs)).not.toContain('/叫醒')
})

it('advertises only enabled commands and applies console authentication to both settings methods', async () => {
  const f = await wireFixture({ features: ['l2'] }), cookie = await f.login()
  expect((await okJson(f.machine('meta'))).commands).toEqual([{ name: '/强制唤醒', kind: 'force_wake' }])
  expect((await f.browser('getSettings')).status).toBe(401)
  expect((await f.browser('saveSettings', { commands: DEFAULT_COMMAND_ALIASES })).status).toBe(401)
  const path = HOUSE_API_ROUTES.getSettings.path
  expect((await f.raw(path, { headers: { authorization: `Bearer ${f.token}` } })).status).toBe(403)
  expect((await f.raw(path, { headers: { cookie, origin: 'https://other.invalid' } })).status).toBe(403)
  const enabled = await wireFixture({ features: ['cmd'] })
  expect((await okJson(enabled.machine('meta'))).commands).toEqual([{ name: '/状态', kind: 'status' }])
})
