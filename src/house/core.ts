import { ZodError } from 'zod'
import type {
  SaveAgentProfileRequest, SaveAgentProfileResponse,
  DraftSnapshot, HouseBootstrap, HouseStateSnapshot, HouseTemplate, PublishPreview, PublishRequest, PublishResult,
  SaveBakedPromptsRequest, SaveBakedPromptsResult, SaveDraftRequest, SaveScheduleRequest, SaveScheduleResult,
} from '../house-web/core/http-protocol.js'
import type {
  HouseCommitToken, HouseCoreEvent, HouseCoreOptions, HouseForceWakeResult, HouseReanchorPlan, HouseReanchorToken,
  HouseStatus, PositionMoveArgs, PositionMoveResult,
} from './core-contract.js'
import { HouseStorage, type HouseData } from './storage.js'
import { HouseValidationError } from './core-contract.js'
import { houseHostMeta, resolveHouseSettings, type HouseSettingsPatch } from './settings.js'
import {
  alignSchedule, applyReplyTime, forceWake, nextScheduleDeadline, setDnd, settleSchedule, worldStatus,
} from './fsm.js'
import {
  commitReanchor, contextSnapshot, dropLedger, nextLedgerExpiry, peekLedger, pruneLedgers, registerSession,
  resetLedgerBaselines,
} from './ledger.js'
import {
  blueprintBootstrap, blueprintDraft, makeTemplates, preparePublication, publishBlueprint, putBakedPrompts, putDraft, putSchedule, stateSnapshot,
} from './core-blueprints.js'
import type { HouseConfig } from './types.js'
import { executeV1L2, listV1L2Ready, readV1L2State, type HouseV1L2Command } from './v1-l2-operations.js'
import { nextV1L2Expiry, pruneV1L2 } from './v1-l2-mailbox.js'
import { renderFrozenContext, type FrozenHouseContext, type V1ContextOptions } from './v1-context.js'
import { commitHouseReply, executeV1Command, moveInHouseTurn, type HouseV1Command } from './v1-operations.js'

export * from './core-contract.js'

const changed = (before: unknown, after: unknown) => JSON.stringify(before) !== JSON.stringify(after)

/** Portable runtime. Every mutation, including browser CAS, shares the storage queue. */
export class HouseCore {
  private readonly storage: HouseStorage
  private readonly now: () => number
  private readonly listeners = new Set<(event: HouseCoreEvent) => void>()
  private readonly usedTurns = new Map<string, Map<string, number>>()
  private timer?: ReturnType<typeof setTimeout>
  private started = false

  constructor(private readonly options: HouseCoreOptions = {}) {
    this.now = options.now ?? Date.now
    this.storage = new HouseStorage(options.dataDir, options.config)
  }

  start(): Promise<void> {
    return this.storage.enqueue(async () => {
      if (this.started) return
      await this.storage.load()
      this.started = true
      try {
        const now = this.now()
        await this.apply((data, emit) => {
          pruneV1L2(data, now)
          this.applyConfig(data, this.storage.initialConfig(), now, emit)
          if (data.config.enabled) { pruneLedgers(data, now); settleSchedule(data, now, emit) }
        })
      } catch (error) { this.started = false; throw error }
    })
  }

  async stop(): Promise<void> {
    await this.storage.enqueue(() => {
      this.started = false
      clearTimeout(this.timer)
      this.timer = undefined
      this.usedTurns.clear()
    })
    await this.flushPersistence()
  }

  flushPersistence(): Promise<void> { return this.storage.flush() }

  subscribe(listener: (event: HouseCoreEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  get dataDir(): string { return this.storage.dataDir }

  getConfig(): HouseConfig { return structuredClone(this.storage.view().config) }

  updateConfig(patch: HouseSettingsPatch): Promise<HouseConfig> {
    return this.run((data, now, emit) => {
      this.applyConfig(data, resolveHouseSettings(patch, data.config), now, emit)
      return data.config
    }, false)
  }

  async saveAgentProfile(request: SaveAgentProfileRequest): Promise<SaveAgentProfileResponse> {
    const patch: HouseSettingsPatch = {}
    if (Object.hasOwn(request, 'agentName')) patch.agentName = request.agentName ?? ''
    if (Object.hasOwn(request, 'avatarUrl')) patch.avatarUrl = request.avatarUrl ?? ''
    try { return { hostMeta: houseHostMeta(await this.updateConfig(patch)) } }
    catch (error) {
      if (error instanceof ZodError) throw new HouseValidationError({ code: 'invalid_agent_profile', message: error.issues[0]!.message })
      throw error
    }
  }

  bootstrap(): Promise<HouseBootstrap> { return this.run(data => blueprintBootstrap(data)) }
  state(): Promise<HouseStateSnapshot> { return this.run(data => stateSnapshot(data)) }
  getDraft(): Promise<DraftSnapshot> { return this.read((data, now) => blueprintDraft(data, now)) }
  saveDraft(request: SaveDraftRequest): Promise<DraftSnapshot> { return this.run((data, now) => putDraft(data, request, now), false) }
  deleteDraft(): Promise<void> { return this.run(data => { data.draft = null }, false) }
  previewPublish(request: PublishRequest): Promise<PublishPreview> {
    return this.read((data, now) => preparePublication(data, request, now).preview)
  }
  publish(request: PublishRequest): Promise<PublishResult> {
    return this.run((data, now, emit) => publishBlueprint(data, request, now, emit), false)
  }
  saveBakedPrompts(request: SaveBakedPromptsRequest): Promise<SaveBakedPromptsResult> {
    return this.run(data => putBakedPrompts(data, request), false)
  }
  saveSchedule(request: SaveScheduleRequest): Promise<SaveScheduleResult> {
    return this.run((data, now, emit) => putSchedule(data, request, now, emit))
  }
  getTemplates(): { templates: HouseTemplate[] } { return makeTemplates(this.now(), this.storage.view().schedule?.timeZone) }

  /** Freeze all fields against one storage view. Only a delta needs to register a session. */
  readV1Context(sessionId: string, options: V1ContextOptions): Promise<FrozenHouseContext> {
    const freeze = (data: HouseData, now: number) => renderFrozenContext(data, now, sessionId, options)
    if (options.mode === 'delta') return this.withPreparedSession(sessionId, freeze)
    if (options.snapshot?.touchActivity !== false) {
      return this.run((data, now) => {
        if (data.config.enabled && data.world && data.baked && data.blueprint) applyReplyTime(data, now)
        return freeze(data, now)
      })
    }
    return this.read((data, now) => {
      if (!this.started) throw new Error('house_core_not_started')
      return freeze(data, now)
    })
  }

  getL1StaticPrompt(): string | null {
    const data = this.storage.view()
    return this.started && data.config.enabled ? data.baked?.l1StaticPrompt ?? null : null
  }

  peek(sessionId: string): { text: string | null; commitToken: HouseCommitToken | null } {
    if (!this.getL1StaticPrompt()) return { text: null, commitToken: null }
    const now = this.now()
    const data = this.storage.view()
    const result = peekLedger(data, sessionId, now)
    this.detached(this.run(next => {
      if (!next.config.enabled) return
      pruneLedgers(next, now)
      registerSession(next, sessionId, now, result.commitToken)
    }, false))
    return result
  }

  /** Await before entering a synchronous host freeze when a session may be new. */
  prepareSession(sessionId: string): Promise<void> {
    return this.withPreparedSession(sessionId, () => {})
  }

  private withPreparedSession<T>(sessionId: string, freeze: (data: HouseData, now: number) => T): Promise<T> {
    return this.run((data, now) => {
      registerSession(data, sessionId, now)
      return freeze(data, now)
    })
  }

  commit(sessionId: string, token: HouseCommitToken | null, repliedAt: number): Promise<void> {
    return this.run((data, now, emit) => {
      commitHouseReply(data, now, emit, sessionId, token, repliedAt)
    }, false)
  }

  // A peek never consumes any ledger records, so a failed inference needs no compensating mutation.
  rollback(_sessionId: string): void {}
  recordModelReply(sessionId: string, repliedAt: number): Promise<void> { return this.commit(sessionId, null, repliedAt) }

  prepareReanchorSnapshot(sessionId: string): HouseReanchorPlan | null {
    if (!this.getL1StaticPrompt()) return null
    const plan = contextSnapshot(this.storage.view(), sessionId, this.now())
    return plan && { ...plan, commit: () => this.commitReanchorSnapshot(sessionId, plan.token) }
  }

  commitReanchorSnapshot(sessionId: string, token: HouseReanchorToken): Promise<void> {
    return this.run((data, now) => {
      if (!data.config.enabled) return
      pruneLedgers(data, now)
      commitReanchor(data, sessionId, token, now)
    }, false)
  }

  buildReanchorSnapshot(sessionId: string): string | null {
    const plan = this.prepareReanchorSnapshot(sessionId)
    if (!plan) return null
    this.detached(plan.commit())
    return plan.text
  }

  dropSessionLedger(sessionId: string): Promise<void> {
    return this.run(data => { dropLedger(data, sessionId); this.usedTurns.delete(sessionId) }, false)
  }

  queryStatus(): Promise<HouseStatus> { return this.run(data => worldStatus(data)) }

  triggerForceWake(sessionId: string, callerDisplayName: string): Promise<HouseForceWakeResult> {
    return this.run((data, now, emit) => forceWake(data, now, sessionId, callerDisplayName, emit))
  }

  positionMove(sessionId: string, turnId: string | number, args: PositionMoveArgs): Promise<PositionMoveResult> {
    return this.run((data, now, emit) => moveInHouseTurn(data, now, emit, sessionId, args, {
      count: () => this.usedTurns.get(sessionId)?.get(String(turnId)) ?? 0,
      record: () => {
        const key = String(turnId)
        const turns = this.usedTurns.get(sessionId) ?? new Map<string, number>()
        turns.set(key, (turns.get(key) ?? 0) + 1)
        this.usedTurns.set(sessionId, turns)
        if (turns.size > 256) turns.delete(turns.keys().next().value!)
      },
    }))
  }

  /** Apply the operation and its replay record in the same journal transaction. */
  runV1Command(command: HouseV1Command) {
    return this.run((data, now, emit) => executeV1Command(data, now, emit, command), false)
  }

  readV1L2State(session: string) {
    return this.read((data, now) => readV1L2State(data, session, now))
  }

  listV1L2Ready(owner: string) {
    return this.read((data, now) => listV1L2Ready(data, owner, now))
  }

  runV1L2(command: HouseV1L2Command) {
    return this.run((data, now, emit) => executeV1L2(data, now, emit, command))
  }

  private applyConfig(data: HouseData, config: HouseConfig, now: number, emit: (event: HouseCoreEvent) => void): void {
    const enabled = data.config.enabled
    data.config = config
    if (!data.world || enabled === config.enabled) return
    if (!config.enabled) {
      data.world.pendingTransition = null
      setDnd(data.world, false, emit)
    } else {
      alignSchedule(data, now, emit, false)
      resetLedgerBaselines(data, now)
    }
  }

  private read<T>(work: (data: HouseData, now: number) => T): Promise<T> {
    return this.storage.enqueue(() => structuredClone(work(this.storage.view(), this.now())))
  }

  private run<T>(work: (data: HouseData, now: number, emit: (event: HouseCoreEvent) => void) => T, settle = true): Promise<T> {
    return this.storage.enqueue(() => {
      if (!this.started) throw new Error('house_core_not_started')
      const now = this.now()
      return this.apply((data, emit) => {
        pruneV1L2(data, now)
        if (settle && data.config.enabled) { pruneLedgers(data, now); settleSchedule(data, now, emit) }
        return work(data, now, emit)
      })
    })
  }

  private apply<T>(work: (data: HouseData, emit: (event: HouseCoreEvent) => void) => T): Promise<T> {
    const events: HouseCoreEvent[] = []
    return this.storage.mutate(data => work(data, event => events.push(event)), (before, data) => {
      if (changed(before.config, data.config)) {
        const profileChanged = before.config.agentName !== data.config.agentName || before.config.avatarUrl !== data.config.avatarUrl
        events.push({ type: 'config.updated', data: { houseModuleEnabled: data.config.enabled,
          ...(profileChanged && { hostMeta: houseHostMeta(data.config) }) } })
      }
      if (changed(before.blueprint, data.blueprint) && data.blueprint) {
        const { revision, blueprintId } = data.blueprint
        events.push({ type: 'blueprint.saved', data: { revision, blueprintId } })
      } else if (data.baked && changed(before.baked, data.baked)) {
        events.push({ type: 'baked.updated', data: { bakedHouse: data.baked } })
      }
      if (changed(before.schedule, data.schedule) && data.schedule) events.push({ type: 'schedule.updated', data: { schedule: data.schedule } })
      if (changed(before.world, data.world) || changed(before.recent, data.recent) || before.config.enabled !== data.config.enabled) {
        const { worldState, recentActivityLog } = stateSnapshot(data)
        events.push({ type: 'state.mutated', data: { worldState, recentActivityLog } })
      }
      this.armTimer(data)
      for (const event of events) for (const listener of [...this.listeners]) {
        try { listener(structuredClone(event)) } catch (error) { this.report(error) }
      }
    })
  }

  private armTimer(data: HouseData): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.started) return
    const now = this.now()
    const houseDue = data.config.enabled ? Math.min(nextScheduleDeadline(data, now), nextLedgerExpiry(data)) : Infinity
    const due = Math.min(houseDue, nextV1L2Expiry(data))
    if (!Number.isFinite(due)) return
    this.timer = setTimeout(() => { this.detached(this.run(() => undefined)) }, Math.min(2 ** 31 - 1, Math.max(1, due - now)))
    this.timer.unref?.()
  }

  private report(error: unknown): void { try { this.options.onError?.(error) } catch { /* Observer failures cannot alter a commit. */ } }
  private detached<T>(task: Promise<T>): void { this.storage.observeDetached(task, error => this.report(error)) }
}
