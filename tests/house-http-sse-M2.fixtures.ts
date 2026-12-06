import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, vi, type Mock } from 'vitest'
import { HOUSE_API_ROUTES, type HouseApiRequests, type HouseBootstrap, type HouseConflict,
  type HouseStateSnapshot } from '../src/house-web/core/http-protocol.ts'
import { bakeHouse } from '../src/house/baker.ts'
import { HOUSE_CATALOG } from '../src/house/catalog.ts'
import { HouseConflictError, HouseValidationError, type HouseCoreEvent } from '../src/house/core-contract.ts'
import type { HouseHttpCore } from '../src/house/http-routes.ts'
import { HouseHttpServer } from '../src/house/http-server.ts'
import { DEFAULT_HOUSE_AGENT_NAME, resolveHouseSettings } from '../src/house/settings.ts'
import { starterOneBedroom, starterTwoBedroom } from '../src/house/templates.ts'
import { HOUSE_SCHEMA_VERSION as version, type Schedule } from '../src/house/types.ts'

export const date = '2026-01-01T12:00:00+08:00'
export const blueprint = starterOneBedroom(date)
const baked = bakeHouse(blueprint, date)
export const schedule: Schedule = { schemaVersion: version, slots: [], updatedAt: date }
export const state: HouseStateSnapshot = { worldState: null, recentActivityLog: { schemaVersion: version, entries: [] },
  publishedRevision: 0, houseModuleEnabled: true }
export const bootstrap: HouseBootstrap = { hasPublishedBlueprint: true, hasUnpublishedDraft: false, catalog: HOUSE_CATALOG,
  publishedBlueprint: blueprint, bakedHouse: baked, worldState: null, schedule,
  recentActivityLog: state.recentActivityLog, hostMeta: { agentName: DEFAULT_HOUSE_AGENT_NAME, houseModuleEnabled: true } }
export const preview = { ok: true, blockingErrors: [], warnings: [], affectedScheduleSlots: [], willImmediatelyEnterDnd: false,
  diffSummary: null, l1StaticPromptPreview: baked.l1StaticPrompt }
export const draft = { blueprint, draftUpdatedAt: date }
export const conflicts = {
  draft: { code: 'conflict', message: '草稿已变化', kind: 'draft', latest: draft },
  published: { code: 'conflict', message: '已发布图纸已变化', kind: 'published', latest: { revision: 1, blueprint } },
  schedule: { code: 'conflict', message: '作息已变化', kind: 'schedule', latest: { schedule } },
} satisfies Record<string, HouseConflict>

export const cleanup: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })

export async function fixture(passcode = '') {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-http-m2-'))
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }))
  const staticDir = join(dataDir, 'static')
  await mkdir(staticDir)
  await writeFile(join(staticDir, 'index.html'), '<!doctype html><script type="module" src="app.js"></script>')
  await writeFile(join(staticDir, 'app.js'), 'export const ready = true')
  await writeFile(join(dataDir, 'outside.json'), '{"private":true}')
  await symlink(join(dataDir, 'outside.json'), join(staticDir, 'outside.json'))
  const listeners = new Set<(event: HouseCoreEvent) => void>()
  const config = resolveHouseSettings({ webUi: { passcode } })
  const mock: Pick<HouseHttpCore, 'dataDir' | 'getConfig' | 'subscribe'> & {
    [Key in Exclude<keyof HouseHttpCore, 'dataDir' | 'getConfig' | 'subscribe' | 'logger' | 'diagnosticSummary' | 'getSettings' | 'saveSettings'>]: Mock<HouseHttpCore[Key]>
  } = {
    dataDir, getConfig: () => config, bootstrap: vi.fn(async () => bootstrap), state: vi.fn(async () => state),
    getDraft: vi.fn(async () => draft), saveDraft: vi.fn(async (body: HouseApiRequests['saveDraft']) => {
      if (body.expectedDraftUpdatedAt === null) throw new HouseConflictError(conflicts.draft)
      return draft
    }), deleteDraft: vi.fn(async () => {}),
    previewPublish: vi.fn(async (body: HouseApiRequests['previewPublish']) => {
      if (body.expectedPublishedRevision === 1) throw new HouseConflictError(conflicts.published)
      return { ...preview, ok: body.blueprint.revision === 0 }
    }), publish: vi.fn(async (body: HouseApiRequests['publish']) => {
      if (body.expectedPublishedRevision === 1) throw new HouseConflictError(conflicts.published)
      return { blueprint, affectedScheduleSlots: [] }
    }), getTemplates: vi.fn(() => ({ templates: [
      { id: 'one-bedroom', label: '一居室', blueprint },
      { id: 'two-bedroom', label: '两居室', blueprint: starterTwoBedroom(date) },
    ] } as ReturnType<HouseHttpCore['getTemplates']>)),
    saveAgentProfile: vi.fn(async () => ({ hostMeta: bootstrap.hostMeta })),
    saveBakedPrompts: vi.fn(async () => ({ bakedHouse: baked })),
    saveSchedule: vi.fn(async (body: HouseApiRequests['saveSchedule']) => {
      if (body.expectedUpdatedAt === null) throw new HouseConflictError(conflicts.schedule)
      if (body.expectedUpdatedAt === 'invalid') throw new HouseValidationError({ code: 'invalid_schedule', message: '示例错误', issues: [] })
      return { schedule, worldState: null }
    }),
    subscribe(listener: (event: HouseCoreEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  const warn = vi.fn<(message: string) => void>()
  const server = new HouseHttpServer(mock, { staticDir, warn })
  cleanup.push(() => server.stop())
  const startConfig = { ...config.webUi, port: 0 }
  await server.start(startConfig)
  const url = () => `http://127.0.0.1:${server.address()!.port}`
  const emit = (event: HouseCoreEvent) => { for (const listener of listeners) listener(event) }
  const send = <K extends keyof typeof HOUSE_API_ROUTES>(key: K, options: { body?: unknown; headers?: HeadersInit; base?: string } = {}) => {
    const { method, path } = HOUSE_API_ROUTES[key]
    const headers = new Headers(options.headers)
    if (options.body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json')
    return fetch(`${options.base ?? url()}${path}`, { method, headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(2_000) })
  }
  return { mock, server, dataDir, startConfig, listeners, emit, url, send, warn }
}

export function raw(url: string, method: string, path: string, headers: Record<string, string>, chunks: string[] = []) {
  return new Promise<number>((resolve, reject) => {
    const req = request(new URL(path, url), { method, headers }, res => { res.resume(); resolve(res.statusCode!) })
    req.setTimeout(2_000, () => req.destroy(new Error('request timeout')))
    req.once('error', reject)
    for (const chunk of chunks) req.write(chunk)
    req.end()
  })
}

export function pixels(png: Buffer) {
  const parts = new Map<string, Buffer>()
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset)
    parts.set(png.toString('ascii', offset + 4, offset + 8), png.subarray(offset + 8, offset + 8 + length))
    offset += length + 12
  }
  const header = parts.get('IHDR')!, width = header.readUInt32BE(), height = header.readUInt32BE(4)
  const image = inflateSync(parts.get('IDAT')!)
  return { width, height, image, label: parts.get('iTXt')!.toString(), pixel: (x: number, y: number) => image[(width + 1) * y + x + 1] }
}
