import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmptyBlueprint } from '../src/house/templates.ts'
import { HOUSE_SCHEMA_VERSION } from '../src/house/types.ts'
import { createHouseApiClient, HOUSE_API_ROUTES, HOUSE_EVENT_TYPES, HouseApiConflict, HouseApiError } from '../src/house-web/core/api-client.ts'
import type { HouseConflict, HouseEvent, HouseStateSnapshot } from '../src/house-web/core/api-client.ts'
import type { HouseEventSource } from '../src/house-web/core/api-events.ts'

class MockEventSource implements HouseEventSource {
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  closed = false
  handlers = new Map<string, (event: MessageEvent<string>) => void>()
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.handlers.set(type, listener)
  }
  close() { this.closed = true }
  open() { this.onopen?.(new Event('open')) }
  lose() { this.onerror?.(new Event('error')) }
  emit(type: string, data: string) { this.handlers.get(type)?.(new MessageEvent(type, { data })) }
}

const blueprint = createEmptyBlueprint('2026-12-01T00:00:00+08:00')
const state: HouseStateSnapshot = {
  worldState: null,
  recentActivityLog: { schemaVersion: HOUSE_SCHEMA_VERSION, entries: [] },
  publishedRevision: 0,
  houseModuleEnabled: true,
}

function json(payload: unknown, status = 200) {
  return Response.json(payload, { status })
}

function streamFixture(fetch: typeof globalThis.fetch, onUnauthorized?: () => void) {
  const sources: MockEventSource[] = []
  const eventSource = vi.fn(() => {
    const source = new MockEventSource()
    sources.push(source)
    return source
  })
  const api = createHouseApiClient({ fetch, eventSource, onUnauthorized })
  const onPoll = vi.fn()
  const onEvent = vi.fn<(event: HouseEvent) => void>()
  const onConnectionChange = vi.fn()
  const onReconnect = vi.fn()
  const onError = vi.fn()
  const subscription = api.subscribe({ onPoll, onEvent, onConnectionChange, onReconnect, onError })
  return { api, eventSource, sources, onPoll, onEvent, onConnectionChange, onReconnect, onError, subscription }
}

afterEach(() => vi.useRealTimers())

describe('House B1c shared API', () => {
  it('uses all documented routes, transports and credentials', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      if (String(url).endsWith('/export/l3')) return new Response(new Blob(['png'], { type: 'image/png' }))
      if (String(url).endsWith('/verify') || init?.method === 'DELETE') return new Response(null, { status: 204 })
      return json(state)
    })
    const { api, eventSource, subscription } = streamFixture(fetch)
    const draft = { blueprint, expectedDraftUpdatedAt: null }
    const publish = { blueprint, expectedPublishedRevision: 0 }
    const schedule = { slots: [], expectedUpdatedAt: null }
    await api.verifyPasscode('test')
    await api.bootstrap()
    await api.state()
    await api.getDraft()
    await api.saveDraft(draft)
    await api.deleteDraft()
    await api.previewPublish(publish)
    await api.publish(publish)
    await api.templates()
    await api.saveSchedule(schedule)
    const prompt = { kind: 'l1', text: '新的总览' } as const
    await api.saveBakedPrompts(prompt)
    const profile = { agentName: '小鱼', avatarUrl: null }
    await api.saveAgentProfile(profile)
    await api.getSettings()
    const settings = { commands: { status: '/看看', wake: '/叫醒' } }
    await api.saveSettings(settings)
    await api.logs()
    await api.setLogDebug(true)
    await api.exportLogs()
    expect((await api.exportL3()).type).toBe('image/png')
    expect(fetch.mock.calls.map(([path, init]) => [init?.method, path, init?.credentials])).toEqual([
      ['POST', '/api/house/auth/verify', 'include'], ['GET', '/api/house/bootstrap', 'include'],
      ['GET', '/api/house/state', 'include'], ['GET', '/api/house/draft', 'include'],
      ['PUT', '/api/house/draft', 'include'], ['DELETE', '/api/house/draft', 'include'],
      ['POST', '/api/house/draft/preview-publish', 'include'], ['POST', '/api/house/publish', 'include'],
      ['GET', '/api/house/templates', 'include'], ['PUT', '/api/house/schedule', 'include'],
      ['PUT', '/api/house/baked-prompts', 'include'], ['PUT', '/api/house/agent-profile', 'include'],
      ['GET', '/api/house/settings', 'include'], ['PUT', '/api/house/settings', 'include'],
      ['GET', '/api/house/logs', 'include'], ['PUT', '/api/house/logs/debug', 'include'],
      ['GET', '/api/house/logs/export-data', 'include'], ['GET', '/api/house/export/l3', 'include'],
    ])
    expect(eventSource).toHaveBeenCalledWith('/api/house/events', { withCredentials: true })
    expect(fetch.mock.calls[4]?.[1]?.body).toBe(JSON.stringify(draft))
    expect(fetch.mock.calls[6]?.[1]?.body).toBe(JSON.stringify(publish))
    expect(fetch.mock.calls[9]?.[1]?.body).toBe(JSON.stringify(schedule))
    expect(fetch.mock.calls[10]?.[1]?.body).toBe(JSON.stringify(prompt))
    expect(fetch.mock.calls[11]?.[1]?.body).toBe(JSON.stringify(profile))
    expect(fetch.mock.calls[13]?.[1]?.body).toBe(JSON.stringify(settings))
    expect(fetch.mock.calls[15]?.[1]?.body).toBe(JSON.stringify({ enabled: true }))
    expect(Object.keys(HOUSE_API_ROUTES)).toHaveLength(19)
    subscription.close()
  })

  it('surfaces structured 409 data and never automatically retries an unauthorized write', async () => {
    const conflicts: HouseConflict[] = [
      { code: 'conflict', message: 'draft changed', kind: 'draft', latest: { blueprint, draftUpdatedAt: 'snapshot' } },
      { code: 'conflict', message: 'published changed', kind: 'published', latest: { blueprint, revision: 4 } },
      { code: 'conflict', message: 'schedule changed', kind: 'schedule', latest: { schedule: null } },
    ]
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ code: 'unauthorized' }, 401))
      .mockResolvedValueOnce(json({ code: 'unauthorized' }, 401))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    for (const conflict of conflicts) fetch.mockResolvedValueOnce(json(conflict, 409))
    const onUnauthorized = vi.fn()
    const api = createHouseApiClient({ fetch, onUnauthorized })
    const draft = { blueprint, expectedDraftUpdatedAt: null }
    await expect(api.saveDraft(draft)).rejects.toBeInstanceOf(HouseApiError)
    await expect(api.state()).rejects.toMatchObject({ status: 401 })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    await api.verifyPasscode('test')
    expect(fetch).toHaveBeenCalledTimes(3)
    const writes = [() => api.saveDraft(draft), () => api.publish({ blueprint, expectedPublishedRevision: 0 }),
      () => api.saveSchedule({ slots: [] })]
    for (const [i, write] of writes.entries()) {
      const error: unknown = await write().catch(failure => failure)
      expect(error).toBeInstanceOf(HouseApiConflict)
      expect(error).toMatchObject({ status: 409, conflict: conflicts[i] })
    }
    expect(draft.blueprint).toBe(blueprint)
  })
})

describe('House B1c SSE fallback', () => {
  it('delivers named events, retries at 1s/2s/4s, polls at 5s and stops polling on reconnection', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn<typeof globalThis.fetch>(async () => json(state))
    const mock = streamFixture(fetch)
    const first = mock.sources[0]!
    first.open()
    const payloads = [
      { worldState: null, recentActivityLog: state.recentActivityLog },
      { blueprintId: 'bp_new', revision: 1 },
      { bakedHouse: { sourceRevision: 1, l1StaticPrompt: '新的总览' } },
      { schedule: { schemaVersion: HOUSE_SCHEMA_VERSION, slots: [] } },
      { houseModuleEnabled: false },
      { ts: 0, source: 'core', module: 'sidecar', level: 'info', msg: '服务已就绪' },
    ]
    for (const [i, type] of HOUSE_EVENT_TYPES.entries()) {
      first.emit(type, JSON.stringify(payloads[i]))
      expect(mock.onEvent).toHaveBeenLastCalledWith({ type, data: payloads[i] })
    }
    first.emit('state.mutated', '{bad')
    expect(mock.onError).toHaveBeenCalledWith(expect.any(SyntaxError))
    expect(mock.onEvent).toHaveBeenCalledTimes(HOUSE_EVENT_TYPES.length)
    first.lose()
    expect(first.closed).toBe(true)
    await vi.advanceTimersByTimeAsync(999)
    expect(mock.sources).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    mock.sources[1]!.lose()
    await vi.advanceTimersByTimeAsync(2000)
    mock.sources[2]!.lose()
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(mock.onPoll).toHaveBeenCalledWith(state)
    await vi.advanceTimersByTimeAsync(2000)
    expect(mock.sources).toHaveLength(4)
    mock.sources[3]!.open()
    expect(mock.onReconnect).toHaveBeenCalledTimes(1)
    expect(mock.onConnectionChange.mock.calls.flat()).toEqual(['connecting', 'online', 'reconnecting', 'online'])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    mock.subscription.close()
    expect(mock.sources[3]!.closed).toBe(true)
  })

  it('discovers a Cookie expiry through fallback, cancels retries, and resumes on successful unlock', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ code: 'unauthorized' }, 401))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    const unauthorized = vi.fn()
    const mock = streamFixture(fetch, unauthorized)
    mock.sources[0]!.lose()
    await vi.advanceTimersByTimeAsync(1000)
    mock.sources[1]!.lose()
    await vi.advanceTimersByTimeAsync(2000)
    mock.sources[2]!.lose()
    await vi.advanceTimersByTimeAsync(2000)
    expect(unauthorized).toHaveBeenCalledTimes(1)
    expect(mock.onConnectionChange).toHaveBeenLastCalledWith('locked')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mock.sources).toHaveLength(3)
    expect(fetch).toHaveBeenCalledTimes(1)
    await mock.api.verifyPasscode('test')
    expect(mock.sources).toHaveLength(4)
    mock.sources[3]!.open()
    expect(mock.onConnectionChange).toHaveBeenLastCalledWith('online')
    mock.subscription.close()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
