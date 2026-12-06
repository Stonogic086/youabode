import { createHouseEventStream } from './api-events.ts'
import type { HouseEventHandlers, HouseEventsSubscription, HouseEventSourceFactory } from './api-events.ts'
import { HOUSE_API_ROUTES } from './http-protocol.ts'
import type { HouseApiRequests, HouseApiResults, HouseConflict } from './http-protocol.ts'

export * from './http-protocol.ts'
export type { HouseConnectionState, HouseEventHandlers, HouseEventsSubscription } from './api-events.ts'

/** Exposes the HTTP status and response body of a failed house API request to the console. */
export class HouseApiError extends Error {
  constructor(readonly status: number, readonly body: unknown, message = `House API HTTP ${status}`) {
    super(message)
    this.name = 'HouseApiError'
  }
}

/** Supplies the server's latest snapshot to the editor when an optimistic write conflicts. */
export class HouseApiConflict extends HouseApiError {
  constructor(readonly conflict: HouseConflict) {
    super(409, conflict, conflict.message)
    this.name = 'HouseApiConflict'
  }
}

export interface HouseApiClientOptions {
  baseUrl?: string
  fetch?: typeof fetch
  eventSource?: HouseEventSourceFactory
  /** Show the unlock modal in place. Failed writes are never silently retried. */
  onUnauthorized?(): void
}

type ApiRoute = keyof HouseApiResults

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isConflict(value: unknown): value is HouseConflict {
  if (!isObject(value) || value.code !== 'conflict' || typeof value.message !== 'string' || !isObject(value.latest)) return false
  switch (value.kind) {
    case 'draft': return isObject(value.latest.blueprint) && (value.latest.draftUpdatedAt === null || typeof value.latest.draftUpdatedAt === 'string')
    case 'published': return typeof value.latest.revision === 'number' && (isObject(value.latest.blueprint) || value.latest.blueprint === null)
    case 'schedule': return isObject(value.latest.schedule) || value.latest.schedule === null
    default: return false
  }
}

export function createHouseApiClient(options: HouseApiClientOptions = {}) {
  const baseUrl = options.baseUrl?.replace(/\/+$/, '') ?? ''
  const url = (path: string) => `${baseUrl}${path}`
  const request = options.fetch ?? globalThis.fetch.bind(globalThis)
  const open = options.eventSource ?? ((path, init) => new EventSource(path, init))
  const streams = new Set<ReturnType<typeof createHouseEventStream>>()
  let locked = false
  let authGeneration = 0

  function lock() {
    if (locked) return
    locked = true
    for (const stream of streams) stream.lock()
    options.onUnauthorized?.()
  }

  async function call<K extends ApiRoute>(
    key: K,
    body: K extends keyof HouseApiRequests ? HouseApiRequests[K] : undefined,
    signal?: AbortSignal,
  ): Promise<HouseApiResults[K]> {
    const generation = authGeneration
    const route = HOUSE_API_ROUTES[key]
    const response = await request(url(route.path), {
      method: route.method,
      credentials: 'include',
      cache: 'no-store',
      signal,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    if (!response.ok) {
      if (response.status === 401 && generation === authGeneration && !signal?.aborted) lock()
      const payload: unknown = await response.json().catch(() => null)
      if (response.status === 409 && isConflict(payload)) throw new HouseApiConflict(payload)
      const message = isObject(payload) && typeof payload.message === 'string' ? payload.message : undefined
      throw new HouseApiError(response.status, payload, message)
    }
    if (route.format === 'empty') return undefined as HouseApiResults[K]
    if (route.format === 'png') return await response.blob() as HouseApiResults[K]
    return await response.json() as HouseApiResults[K]
  }

  function subscribe(handlers: HouseEventHandlers): HouseEventsSubscription {
    const stream = createHouseEventStream({ url, open, state: signal => call('state', undefined, signal) }, handlers)
    streams.add(stream)
    stream.start(locked)
    return {
      close() {
        streams.delete(stream)
        stream.close()
      },
    }
  }

  return {
    async verifyPasscode(passcode: string, signal?: AbortSignal): Promise<void> {
      await call('verifyPasscode', { passcode }, signal)
      authGeneration++
      if (!locked) return
      locked = false
      for (const stream of streams) stream.unlock()
    },
    bootstrap: (signal?: AbortSignal) => call('bootstrap', undefined, signal),
    state: (signal?: AbortSignal) => call('state', undefined, signal),
    subscribe,
    getDraft: (signal?: AbortSignal) => call('getDraft', undefined, signal),
    saveDraft: (body: HouseApiRequests['saveDraft'], signal?: AbortSignal) => call('saveDraft', body, signal),
    deleteDraft: (signal?: AbortSignal) => call('deleteDraft', undefined, signal),
    previewPublish: (body: HouseApiRequests['previewPublish'], signal?: AbortSignal) => call('previewPublish', body, signal),
    publish: (body: HouseApiRequests['publish'], signal?: AbortSignal) => call('publish', body, signal),
    templates: (signal?: AbortSignal) => call('templates', undefined, signal),
    saveBakedPrompts: (body: HouseApiRequests['saveBakedPrompts'], signal?: AbortSignal) => call('saveBakedPrompts', body, signal),
    saveAgentProfile: (body: HouseApiRequests['saveAgentProfile'], signal?: AbortSignal) => call('saveAgentProfile', body, signal),
    saveSchedule: (body: HouseApiRequests['saveSchedule'], signal?: AbortSignal) => call('saveSchedule', body, signal),
    getSettings: (signal?: AbortSignal) => call('getSettings', undefined, signal),
    saveSettings: (body: HouseApiRequests['saveSettings'], signal?: AbortSignal) => call('saveSettings', body, signal),
    logs: (signal?: AbortSignal) => call('logs', undefined, signal),
    setLogDebug: (enabled: boolean, signal?: AbortSignal) => call('setLogDebug', { enabled }, signal),
    exportLogs: (signal?: AbortSignal) => call('exportLogs', undefined, signal),
    exportL3: (signal?: AbortSignal) => call('exportL3', undefined, signal),
  }
}

export type HouseApiClient = ReturnType<typeof createHouseApiClient>
