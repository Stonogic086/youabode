import { HOUSE_API_ROUTES, HOUSE_EVENT_TYPES } from './http-protocol.ts'
import type { HouseEvent, HouseStateSnapshot } from './http-protocol.ts'

export type HouseConnectionState = 'connecting' | 'online' | 'reconnecting' | 'locked'

export interface HouseEventSource {
  onopen: ((event: Event) => void) | null
  onerror: ((event: Event) => void) | null
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void
  close(): void
}

export type HouseEventSourceFactory = (url: string, options: EventSourceInit) => HouseEventSource

export interface HouseEventHandlers {
  onEvent(event: HouseEvent): void
  onPoll?(state: HouseStateSnapshot): void
  onConnectionChange?(state: HouseConnectionState): void
  /** Refetch bootstrap here if any publications or schedule events might have been missed. */
  onReconnect?(): void
  onError?(error: unknown): void
}

export interface HouseEventsSubscription {
  close(): void
}

interface HouseEventsPorts {
  url(path: string): string
  open: HouseEventSourceFactory
  state(signal: AbortSignal): Promise<HouseStateSnapshot>
}

const initialRetryMs = 1_000
const maxRetryMs = 30_000
const pollMs = 5_000

export function createHouseEventStream(ports: HouseEventsPorts, handlers: HouseEventHandlers) {
  let status: HouseConnectionState | undefined
  let source: HouseEventSource | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let inFlight: AbortController | undefined
  let retryDelay = initialRetryMs
  let interrupted = false
  let closed = false

  function setStatus(next: HouseConnectionState) {
    if (next === status) return
    status = next
    handlers.onConnectionChange?.(next)
  }

  function stopSource() {
    const active = source
    source = undefined
    active?.close()
  }

  function stopPolling() {
    clearTimeout(pollTimer)
    pollTimer = undefined
    inFlight?.abort()
    inFlight = undefined
  }

  function schedulePoll() {
    if (closed || status !== 'reconnecting' || pollTimer !== undefined || inFlight) return
    pollTimer = setTimeout(() => {
      pollTimer = undefined
      const controller = new AbortController()
      inFlight = controller
      void ports.state(controller.signal).then(
        snapshot => {
          if (!controller.signal.aborted && !closed && status === 'reconnecting') handlers.onPoll?.(snapshot)
        },
        error => {
          if (!controller.signal.aborted) handlers.onError?.(error)
        },
      ).finally(() => {
        if (inFlight === controller) {
          inFlight = undefined
          schedulePoll()
        }
      })
    }, pollMs)
  }

  function lostConnection() {
    stopSource()
    if (closed || status === 'locked') return
    interrupted = true
    setStatus('reconnecting')
    if (closed || status !== 'reconnecting') return
    if (retryTimer === undefined) {
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        connect()
      }, retryDelay)
      retryDelay = Math.min(maxRetryMs, retryDelay * 2)
    }
    schedulePoll()
  }

  function connect() {
    if (closed || status === 'locked') return
    let active: HouseEventSource
    try {
      active = ports.open(ports.url(HOUSE_API_ROUTES.events.path), { withCredentials: true })
    } catch (error) {
      handlers.onError?.(error)
      lostConnection()
      return
    }
    source = active
    active.onopen = () => {
      if (source !== active) return
      retryDelay = initialRetryMs
      const resync = interrupted
      interrupted = false
      stopPolling()
      setStatus('online')
      if (resync && !closed) handlers.onReconnect?.()
    }
    active.onerror = () => {
      if (source === active) lostConnection()
    }
    for (const type of HOUSE_EVENT_TYPES) {
      active.addEventListener(type, event => {
        if (source !== active) return
        let data: unknown
        try {
          data = JSON.parse(event.data)
          if (data === null || typeof data !== 'object' || Array.isArray(data)) {
            throw new TypeError(`Invalid house event JSON object (${type})`)
          }
        } catch (error) {
          handlers.onError?.(error)
          return
        }
        handlers.onEvent({ type, data } as HouseEvent)
      })
    }
  }

  function stopTransports() {
    stopSource()
    clearTimeout(retryTimer)
    retryTimer = undefined
    stopPolling()
  }

  return {
    start(locked: boolean) {
      if (locked) {
        this.lock()
      } else {
        setStatus('connecting')
        connect()
      }
    },
    lock() {
      if (closed) return
      interrupted = true
      stopTransports()
      setStatus('locked')
    },
    unlock() {
      if (closed || status !== 'locked') return
      retryDelay = initialRetryMs
      setStatus('reconnecting')
      connect()
      schedulePoll()
    },
    close() {
      closed = true
      stopTransports()
    },
  }
}
