import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { HouseValidationError } from './core-contract.js'
import { validSlotNote } from './house-text.js'
import { errorDetails } from './log-redaction.js'
import type { HouseLogger } from './logger.js'
import { isValidTimeZone } from './house-time.js'
import { resolveHouseSettings, type HouseSettingsPatch } from './settings.js'
import { HOUSE_SCHEMA_VERSION as v } from './types.js'
import type { BakedHouse, Blueprint, DiffFingerprint, HouseConfig, RecentActivityLog, Schedule, SessionLedger, WorldState } from './types.js'
import type { HouseV1L2Data } from './v1-l2-mailbox.js'
import type { HouseV1History } from './v1-idempotency.js'

export interface RuntimeWorld extends WorldState { scheduleCursorAt?: string }
interface L1Version { revision: number; blueprintId: string; savedAt: string; l1StaticPrompt: string; diffFingerprint: DiffFingerprint }
interface SessionIndexRow { createdAt: string; lastActiveAt: string; generation?: number }
interface SessionIndex {
  schemaVersion: typeof v
  globalSeq: number
  sessions: Record<string, SessionIndexRow>
  generations?: Record<string, number>
  lastDraftUpdatedAt?: string
}
export interface HouseData {
  config: HouseConfig
  draft: Blueprint | null
  blueprint: Blueprint | null
  baked: BakedHouse | null
  history: { schemaVersion: typeof v; maxEntries: number; snapshots: L1Version[] }
  world: RuntimeWorld | null
  recent: RecentActivityLog
  schedule: Schedule | null
  index: SessionIndex
  ledgers: Map<string, SessionLedger>
  idempotency: HouseV1History | null
  l2Mailbox: HouseV1L2Data | null
}

const files = {
  config: 'house_config.json', draft: 'draft_blueprint.json', blueprint: 'blueprint.json', baked: 'baked_house.json',
  history: 'l1_history.json', world: 'world_state.json', recent: 'recent_activity_log.json',
  schedule: 'schedule.json', index: 'active_sessions_index.json', idempotency: 'idempotency.v1.json',
  l2Mailbox: 'mailbox.v1.json',
} as const
const journalName = '.house-transaction.json'
const documentNames = new Set<string>(Object.values(files))
const ledgerPattern = /^session_ledger_[A-Za-z0-9_-]+\.json$/u
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const encode = (document: unknown) => JSON.stringify(document) + '\n'
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

function ledgerName(sessionId: string): string {
  const slug = /^[A-Za-z0-9_-]{1,160}$/u.test(sessionId) && !sessionId.startsWith('_hashed_') ? sessionId : `_hashed_${sha(sessionId)}`
  return `session_ledger_${slug}.json`
}

export function defaultHouseDataDir(): string { return join(homedir(), '.youabode', 'data') }

export function newHouseData(config?: HouseSettingsPatch): HouseData {
  return { config: resolveHouseSettings(config), draft: null, blueprint: null, baked: null,
    history: { schemaVersion: v, maxEntries: 5, snapshots: [] }, world: null,
    recent: { schemaVersion: v, entries: [] }, schedule: null,
    index: { schemaVersion: v, globalSeq: 0, sessions: {} }, ledgers: new Map(), idempotency: null, l2Mailbox: null }
}

async function atomicWrite(path: string, body: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  const file = await open(temporary, 'wx', 0o600)
  try {
    try { await file.writeFile(body, 'utf8'); await file.sync() } finally { await file.close() }
    await rename(temporary, path)
  } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error }) }
}

async function remove(path: string): Promise<void> {
  await unlink(path).catch(error => { if (!missing(error)) throw error })
}

interface Journal { schemaVersion: typeof v; changes: Record<string, string | null> }

/** Owns the one mutation queue and the last completed persisted snapshot. */
export class HouseStorage {
  readonly dataDir: string
  private tail: Promise<void> = Promise.resolve()
  private data: HouseData
  private pendingFailure: unknown
  private quarantined = false

  constructor(directory = defaultHouseDataDir(), private readonly config?: HouseSettingsPatch, private readonly logger?: HouseLogger) {
    this.dataDir = resolve(directory)
    this.data = newHouseData(config)
  }

  view(): HouseData { return this.data }

  enqueue<T>(work: () => Promise<T> | T): Promise<T> {
    const run = this.tail.then(work)
    this.tail = run.then(() => undefined, () => undefined)
    return run
  }

  async flush(): Promise<void> {
    await this.tail
    const failure = this.pendingFailure
    this.pendingFailure = undefined
    if (failure !== undefined) throw failure
  }

  observeDetached<T>(operation: Promise<T>, onError: (error: unknown) => void): void {
    void operation.catch(error => {
      this.pendingFailure = error
      onError(error)
    }).catch(() => undefined)
  }

  async load(): Promise<void> {
    try { await this.loadDocuments() }
    catch (error) {
      this.logger?.emit('io', { file: 'dataDir', ...errorDetails(error) })
      throw error
    }
    this.logger?.emit('loaded', { publishedRev: this.data.blueprint?.revision ?? 0, hasDraft: !!this.data.draft })
  }

  private async loadDocuments(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    const journal = await this.read<Journal>(journalName)
    if (journal) {
      if (!journal.changes || Object.entries(journal.changes).some(([file, body]) =>
        (!documentNames.has(file) && !ledgerPattern.test(file)) || (typeof body !== 'string' && body !== null))) {
        throw new Error('house_storage_invalid_transaction')
      }
      await this.materialize(journal)
      this.logger?.emit('fallback', { file: journalName, reason: 'journal_replayed' })
    }
    this.quarantined = false
    const data = newHouseData()
    data.config = await this.read<HouseConfig>(files.config) ?? data.config
    data.draft = await this.read<Blueprint>(files.draft)
    data.blueprint = await this.read<Blueprint>(files.blueprint)
    data.baked = await this.read<BakedHouse>(files.baked)
    data.history = await this.read<HouseData['history']>(files.history) ?? data.history
    data.world = await this.read<RuntimeWorld>(files.world)
    data.recent = await this.read<RecentActivityLog>(files.recent) ?? data.recent
    data.schedule = await this.read<Schedule>(files.schedule)
    if (data.schedule && data.schedule.timeZone !== undefined && !isValidTimeZone(data.schedule.timeZone)) {
      throw new HouseValidationError({ code: 'invalid_schedule', message: '作息文件 schedule.json 中的 timeZone 无效' })
    }
    if (data.schedule?.slots.some(slot => !validSlotNote(slot.note))) {
      throw new HouseValidationError({ code: 'invalid_schedule', message: '作息文件 schedule.json 中的备注无效' })
    }
    data.index = await this.read<SessionIndex>(files.index) ?? data.index
    data.idempotency = await this.read<HouseV1History>(files.idempotency)
    data.l2Mailbox = await this.read<HouseV1L2Data>(files.l2Mailbox)
    for (const id of Object.keys(data.index.sessions)) {
      const ledger = await this.read<SessionLedger>(ledgerName(id))
      if (ledger?.sessionId === id) data.ledgers.set(id, ledger)
    }
    this.data = data
  }

  initialConfig(): HouseConfig { return resolveHouseSettings(this.config, this.data.config) }

  async mutate<T>(work: (draft: HouseData) => T, after?: (before: HouseData, next: HouseData) => void): Promise<T> {
    if (this.quarantined) throw new Error('house_storage_restart_required')
    const before = this.data, next = structuredClone(before)
    const result = work(next)
    const changes: Journal['changes'] = {}
    const compare = (file: string, oldValue: unknown, value: unknown) => {
      const body = value == null ? null : encode(value)
      if (body !== (oldValue == null ? null : encode(oldValue))) changes[file] = body
    }
    for (const key of Object.keys(files) as (keyof typeof files)[]) compare(files[key], before[key], next[key])
    for (const id of new Set([...before.ledgers.keys(), ...next.ledgers.keys()])) {
      compare(ledgerName(id), before.ledgers.get(id), next.ledgers.get(id))
    }
    if (Object.keys(changes).length) {
      const journal: Journal = { schemaVersion: v, changes }
      try {
        await atomicWrite(join(this.dataDir, journalName), encode(journal))
        try { await this.syncDirectory(); await this.materialize(journal) }
        catch (error) { this.quarantined = true; throw error }
      } catch (error) {
        this.logger?.emit('io', { file: journalName, ...errorDetails(error) })
        throw error
      }
    }
    this.data = next
    after?.(before, next)
    return structuredClone(result)
  }

  private async syncDirectory(): Promise<void> {
    // Windows and select filesystems don't expose a directory fsync handle.
    if (process.platform === 'win32') return
    const directory = await open(this.dataDir, 'r')
    try { await directory.sync().catch(error => {
      if (!['EINVAL', 'ENOTSUP', 'EBADF'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    }) } finally { await directory.close() }
  }

  private async materialize(journal: Journal): Promise<void> {
    for (const [file, body] of Object.entries(journal.changes)) {
      const path = join(this.dataDir, file)
      if (body === null) await remove(path)
      else await atomicWrite(path, body)
    }
    await this.syncDirectory()
    await remove(join(this.dataDir, journalName))
    await this.syncDirectory()
  }

  private async read<T>(file: string): Promise<T | null> {
    const path = join(this.dataDir, file)
    const raw = await readFile(path, 'utf8').catch(error => { if (!missing(error)) throw error; return null })
    if (raw === null) return null
    const safeFile = ledgerPattern.test(file) ? 'session_ledger.json' : file
    let value: { schemaVersion?: unknown } | null
    try { value = JSON.parse(raw) }
    catch (error) {
      this.logger?.emit('fallback', { file: safeFile, reason: 'invalid_json' })
      throw error
    }
    if (value?.schemaVersion === v) return value as T
    // Only the known same-shape numeric version is migrated. Preserve unknown originals before stopping.
    await atomicWrite(`${path}.bak`, raw)
    this.logger?.emit('fallback', { file: safeFile, reason: value?.schemaVersion === 1 ? 'schema_migrated' : 'schema_unsupported' })
    if (value?.schemaVersion !== 1) throw new Error(`house_storage_schema_unsupported:${file}`)
    const migrated = { ...value, schemaVersion: v } as T
    await atomicWrite(path, encode(migrated))
    return migrated
  }
}
