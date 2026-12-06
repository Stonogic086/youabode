import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { mergeLogSnapshots, type HouseDebugState, type HouseLogEntry } from '../house-web/core/log-protocol.js'
import { createLogRedactor, errorDetails } from './log-redaction.js'

import { HOUSE_LOG_MAX_BYTES } from '../house-web/core/diagnostic-export.mjs'

export { HOUSE_LOG_MAX_BYTES }
const debugDuration = 30 * 60 * 1_000
const memoryLimit = 500
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

const events = {
  ready: ['sidecar', 'info', '服务已就绪', 'host', 'port', 'features'],
  closing: ['sidecar', 'info', '服务正在关闭', 'reason'],
  startup: ['sidecar', 'error', '服务启动失败', 'code', 'error'],
  loaded: ['storage', 'info', '存储加载完成', 'publishedRev', 'hasDraft'],
  fallback: ['storage', 'warn', '存储校验触发回退', 'file', 'reason'],
  io: ['storage', 'error', '存储读写失败', 'file', 'code', 'error'],
  completed: ['http', 'debug', '接口请求完成', 'route', 'status', 'elapsedMs'],
  rejected: ['http', 'warn', '接口请求被拒或中断', 'route', 'status', 'code', 'elapsedMs'],
  internal: ['http', 'error', '接口处理内部异常', 'route', 'status', 'error', 'stack'],
  switched: ['schedule', 'info', '作息状态已切换', 'slot', 'dnd', 'deferred'],
  evaluated: ['schedule', 'debug', '作息评估完成', 'dnd', 'touchActivity'],
  held: ['l2', 'info', '免打扰期间已代收留言', 'epoch', 'pendingCount'],
  woke: ['l2', 'info', '已触发强制唤醒', 'epoch', 'claimedCount'],
  settled: ['l2', 'info', '代收批次状态已结算', 'epoch', 'outcome', 'remaining'],
  reanchored: ['l2', 'info', '会话重锚完成', 'epoch', 'clearedPending'],
  l2Rejected: ['l2', 'warn', '代收操作被拒', 'action', 'code', 'epoch'],
  l2Checked: ['l2', 'debug', '代收状态检查完成', 'readyCount'],
  saved: ['console', 'info', '控制台配置已保存', 'target', 'rev'],
  debug: ['console', 'info', '详细追踪状态已变更', 'enabled', 'reason'],
} as const

export interface HouseLogContext { req: string; scope?: string; code?: string; fault?: unknown }
export const houseLogContext: {
  getStore(): HouseLogContext | undefined
  run<T>(context: HouseLogContext, work: () => T): T
  exit<T>(work: () => T): T
} = new AsyncLocalStorage<HouseLogContext>()

/** Keeps the recent log window, serial disk history and temporary Debug state for one core. */
export class HouseLogger {
  private readonly memory: HouseLogEntry[] = []
  private readonly listeners = new Set<(entry: HouseLogEntry) => void>()
  private readonly directory: string | undefined
  private readonly paths: string[]
  private readonly redactor
  private queue = Promise.resolve()
  private expiresAt: number | null = null
  private timer?: ReturnType<typeof setTimeout>
  private persistenceError = false

  constructor(dataDir?: string, private readonly now: () => number = Date.now, redactDir = dataDir) {
    this.directory = dataDir && join(dataDir, 'logs')
    this.paths = this.directory ? ['youabode.jsonl', 'youabode.1.jsonl', 'youabode.2.jsonl'].map(file => join(this.directory!, file)) : []
    this.redactor = createLogRedactor(redactDir)
  }

  protect(value: string) { this.redactor.protect(value) }

  debugState(): HouseDebugState {
    if (this.expiresAt !== null && this.expiresAt <= this.now()) houseLogContext.exit(() => this.setDebug(false, 'expired'))
    return { enabled: this.expiresAt !== null, expiresAt: this.expiresAt }
  }

  setDebug(enabled: boolean, reason = 'manual'): HouseDebugState {
    const changed = enabled !== (this.expiresAt !== null)
    clearTimeout(this.timer)
    this.timer = undefined
    this.expiresAt = enabled ? this.now() + debugDuration : null
    if (enabled) {
      this.timer = setTimeout(() => houseLogContext.exit(() => this.setDebug(false, 'expired')), debugDuration)
      this.timer.unref()
    }
    if (changed || enabled) this.emit('debug', { enabled, reason })
    return { enabled, expiresAt: this.expiresAt }
  }

  emit(event: keyof typeof events, input: Record<string, unknown> = {}, context = houseLogContext.getStore()) {
    const [module, level, msg, ...allowed] = events[event]
    if (level === 'debug' && !this.debugState().enabled) return
    const meta = this.redactor.meta(allowed, input)
    const req = context?.req.slice(0, 8)
    const scope = context?.scope?.slice(0, 8)
    const entry: HouseLogEntry = { ts: this.now(), level, source: 'core', module, msg,
      ...((req && /^[a-f\d]{8}$/iu.test(req)) && { req }),
      ...((scope && /^[a-f\d]{8}$/iu.test(scope)) && { scope }),
      ...(Object.keys(meta).length && { meta }),
    }
    const path = this.paths[0]
    if (path) {
      this.queue = this.queue.then(async () => {
        await this.append(path, JSON.stringify(entry) + '\n')
        this.persistenceError = false
      }).catch(error => this.reportPersistenceError(error))
    }
    this.remember(entry)
  }

  recent(): HouseLogEntry[] { return structuredClone(this.memory) }

  subscribe(listener: (entry: HouseLogEntry) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async history(): Promise<HouseLogEntry[]> {
    const read = this.queue.then(async () => {
      const disk: HouseLogEntry[] = []
      for (const path of [...this.paths].reverse()) {
        try {
          for (const line of (await readFile(path, 'utf8')).split('\n')) {
            if (!line) continue
            try { disk.push(JSON.parse(line) as HouseLogEntry) } catch { /* Ignore a partial final write. */ }
          }
        } catch (error) { if (!missing(error)) this.reportPersistenceError(error) }
      }
      return mergeLogSnapshots(disk, this.recent())
    })
    this.queue = read.then(() => undefined, () => undefined)
    return read
  }

  async stop(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    this.expiresAt = null
    await this.queue
  }

  private remember(entry: HouseLogEntry) {
    if (this.memory.length === memoryLimit) this.memory.shift()
    this.memory.push(entry)
    for (const listener of this.listeners) {
      try { listener(structuredClone(entry)) } catch { /* Logging observers are isolated. */ }
    }
  }

  private reportPersistenceError(error: unknown) {
    if (this.persistenceError) return
    this.persistenceError = true
    const [module, level, msg, ...allowed] = events.io
    this.remember({ ts: this.now(), level, source: 'core', module, msg,
      meta: this.redactor.meta(allowed, { file: 'youabode.jsonl', ...errorDetails(error) }) })
  }

  private async append(path: string, line: string) {
    await mkdir(this.directory!, { recursive: true, mode: 0o700 })
    const size = await stat(path).then(file => file.size, error => { if (!missing(error)) throw error; return 0 })
    if (size + Buffer.byteLength(line) > HOUSE_LOG_MAX_BYTES) {
      await rename(this.paths[1]!, this.paths[2]!).catch(error => { if (!missing(error)) throw error })
      await rename(path, this.paths[1]!)
    }
    await appendFile(path, line, { mode: 0o600, encoding: 'utf8' })
  }
}
