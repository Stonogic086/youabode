import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect } from 'vitest'
import { HOUSE_API_ROUTES } from '../src/house-web/core/http-protocol.ts'
import { createHouseSidecar } from '../src/house/sidecar.ts'
import { starterOneBedroom } from '../src/house/templates.ts'

export const group = 'bot:persona:group:A:1'
export const direct = 'bot:persona:private:A:1'
export const noon = Date.parse('2026-10-10T12:00:00+08:00')
type Options = NonNullable<Parameters<typeof createHouseSidecar>[0]>
const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})

export async function tempHouseDir() {
  const dir = await mkdtemp(join(tmpdir(), 'youabode-wire-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

export async function wireFixture(options: Options = {}) {
  const dataDir = options.dataDir ?? await tempHouseDir()
  const token = options.token ?? randomUUID(), webuiPassword = randomUUID()
  const clock = { now: noon }
  const config = { port: 0, now: () => clock.now, log: () => {}, webuiPassword, ...options, dataDir, token }
  let instance = await createHouseSidecar(config)
  cleanup.push(() => instance.close())
  const raw = (path: string, init: RequestInit = {}) => fetch(`${instance.url}${path}`, {
    signal: AbortSignal.timeout(5_000), ...init,
  })
  const request = (method: string, path: string, headers: Record<string, string>, body?: unknown) => raw(path, {
    method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  const machine = (name: string, body?: unknown) => request(body === undefined ? 'GET' : 'POST', `/v1/${name}`,
    { authorization: `Bearer ${config.token}` }, body)
  const browser = (name: keyof typeof HOUSE_API_ROUTES, body?: unknown, cookie?: string) => {
    const { method, path } = HOUSE_API_ROUTES[name]
    return request(method, path, cookie ? { cookie } : {}, body)
  }
  const login = async () => {
    const response = await browser('verifyPasscode', { passcode: config.webuiPassword })
    expect(response.status).toBe(204)
    return response.headers.get('set-cookie')!.split(';')[0]!
  }
  const restart = async (nextToken = config.token) => {
    await instance.close()
    config.token = nextToken
    instance = await createHouseSidecar(config)
  }
  const publish = async () => {
    const body = { blueprint: starterOneBedroom(new Date(clock.now).toISOString()), expectedPublishedRevision: 0 }
    expect((await browser('publish', body, await login())).status).toBe(200)
  }
  const context = (mode: 'snapshot' | 'delta', turnId: string, scope = group, layout?: 'split' | 'singleTurn') =>
    okJson(machine('context', { mode, turnId, scope, layout }))
  return { raw, machine, browser, login, restart, publish, context, get token() { return config.token }, dataDir, clock, get core() { return instance.core } }
}

export async function okJson(pending: Promise<Response>) {
  const response = await pending
  const json = await response.json()
  expect(response.status, JSON.stringify(json)).toBe(200)
  return json
}
