import { createHash } from 'node:crypto'
import { retainEditorIds } from '../house-web/core/editor-ids.js'
import type {
  DraftSnapshot, HouseBootstrap, HouseStateSnapshot, HouseTemplate, PublishPreview, PublishRequest, PublishResult,
  SaveBakedPromptsRequest, SaveBakedPromptsResult, SaveDraftRequest, SaveScheduleRequest, SaveScheduleResult,
} from '../house-web/core/http-protocol.js'
import {
  HOUSE_SCHEDULE_DAYS, scheduleChangeAffectsNow, scheduleSlotAt, validateSchedule,
} from '../house-web/core/schedule-validator.js'
import { bakeHouse, computeHouseDiff, HouseBakeError } from './baker.js'
import { invalidShapeIssues, parseBlueprintShape } from './blueprint-shape.js'
import { HOUSE_CATALOG } from './catalog.js'
import { HouseConflictError, HouseValidationError } from './core-contract.js'
import { alignSchedule, initialWorld, occurrences, retimePending, settleSchedule, type Emit } from './fsm.js'
import { normalizeBlueprintCoords } from './geometry.js'
import { houseTextLength } from './house-text.js'
import { isValidTimeZone, resolveHouseTimeZone } from './house-time.js'
import { anchorFirstPublication } from './ledger.js'
import { defaultSchedule, placeNames, reanchorSchedule, reanchorWorld } from './reanchor.js'
import { formatLocalIso, houseHostMeta, sanitizePromptText, validStatusTemplate } from './settings.js'
import type { HouseData } from './storage.js'
import { createEmptyBlueprint, starterOneBedroom, starterTwoBedroom } from './templates.js'
import { HOUSE_SCHEMA_VERSION as v } from './types.js'
import type { AffectedScheduleSlot, BakedHouse, Blueprint, Schedule, ScheduleSlot, ValidationResult, WorldState } from './types.js'
import { validateBlueprint } from './validator.js'

function revision(data: HouseData): number { return data.blueprint?.revision ?? 0 }
function timestamp(now: number, last?: string, timeZone?: string): string {
  return formatLocalIso(Math.max(now, (last ? Date.parse(last) || 0 : -Infinity) + 1), timeZone)
}

function exposedWorld(data: HouseData): WorldState | null {
  if (!data.world) return null
  const { scheduleCursorAt: _, ...world } = data.world
  return world
}

export function stateSnapshot(data: HouseData): HouseStateSnapshot {
  return { worldState: exposedWorld(data), recentActivityLog: data.recent, publishedRevision: revision(data), houseModuleEnabled: data.config.enabled }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .filter(([, item]) => item !== undefined).map(([key, item]) => [key, canonical(item)]))
  }
  return value
}

function blueprintHash(blueprint: Blueprint): string {
  const { meta: { updatedAt: _time, entityIdHighWaterMarks: _marks, ...meta }, floors } = normalizeBlueprintCoords(blueprint)
  const floorsWithoutCounters = floors.map(({ idHighWaterMarks: _counters, ...floor }) => floor)
  return createHash('sha256').update(JSON.stringify(canonical({ meta, floors: floorsWithoutCounters }))).digest('hex')
}

export function blueprintBootstrap(data: HouseData): HouseBootstrap {
  const { draft, blueprint, baked, config } = data
  return { hasPublishedBlueprint: Boolean(blueprint && baked),
    hasUnpublishedDraft: Boolean(draft && (!blueprint || blueprintHash(draft) !== blueprintHash(blueprint))),
    catalog: HOUSE_CATALOG, publishedBlueprint: blueprint, bakedHouse: baked, worldState: exposedWorld(data),
    schedule: data.schedule, recentActivityLog: data.recent,
    hostMeta: houseHostMeta(config) }
}

export function blueprintDraft(data: HouseData, now: number): DraftSnapshot {
  const tz = resolveHouseTimeZone(data.schedule?.timeZone)
  return { blueprint: data.draft ?? data.blueprint ?? createEmptyBlueprint(formatLocalIso(now, tz)), draftUpdatedAt: data.draft?.meta.updatedAt ?? null }
}

export function makeTemplates(now: number, timeZone?: string): { templates: HouseTemplate[] } {
  const updatedAt = formatLocalIso(now, resolveHouseTimeZone(timeZone))
  return { templates: [{ id: 'one-bedroom', label: '精简一居室', blueprint: starterOneBedroom(updatedAt) },
    { id: 'two-bedroom', label: '两室一厅', blueprint: starterTwoBedroom(updatedAt) }] }
}

function withIdHistory(data: HouseData, blueprint: Blueprint): Blueprint {
  return retainEditorIds(blueprint, ...[data.blueprint, data.draft].filter(item => item?.blueprintId === blueprint.blueprintId) as Blueprint[])
}

export function putDraft(data: HouseData, request: SaveDraftRequest, now: number): DraftSnapshot {
  const latest = blueprintDraft(data, now)
  if (request.expectedDraftUpdatedAt !== undefined && request.expectedDraftUpdatedAt !== latest.draftUpdatedAt) {
    throw new HouseConflictError({ code: 'conflict', message: '草稿已变更', kind: 'draft', latest })
  }
  const parsed = parseBlueprintShape(request.blueprint)
  if (!parsed.success) throw new HouseValidationError({ code: 'invalid_blueprint', message: '图纸格式不合法',
    blockingErrors: invalidShapeIssues(request.blueprint, parsed.error) })
  const draft = withIdHistory(data, parsed.data)
  draft.meta.updatedAt = timestamp(now, data.index.lastDraftUpdatedAt ?? latest.draftUpdatedAt ?? undefined, resolveHouseTimeZone(data.schedule?.timeZone))
  data.index.lastDraftUpdatedAt = draft.meta.updatedAt
  data.draft = draft
  return blueprintDraft(data, now)
}

type Publication = { preview: PublishPreview; plan: null | { blueprint: Blueprint; baked: BakedHouse; schedule: Schedule } }

function previewFrom(result: ValidationResult): PublishPreview {
  return { ...result, affectedScheduleSlots: [], willImmediatelyEnterDnd: false, diffSummary: null, l1StaticPromptPreview: null }
}

export function preparePublication(data: HouseData, request: PublishRequest, now: number): Publication {
  const publishedRevision = revision(data)
  if (request.expectedPublishedRevision !== publishedRevision) {
    throw new HouseConflictError({ code: 'conflict', message: '已发布图纸版本已变更', kind: 'published',
      latest: { revision: publishedRevision, blueprint: data.blueprint } })
  }
  const parsed = parseBlueprintShape(request.blueprint)
  if (!parsed.success) return { preview: previewFrom({ ok: false, blockingErrors: invalidShapeIssues(request.blueprint, parsed.error), warnings: [] }), plan: null }
  const draft = withIdHistory(data, parsed.data)
  const timeZone = resolveHouseTimeZone(data.schedule?.timeZone)
  const updatedAt = timestamp(now, data.blueprint?.meta.updatedAt, timeZone)
  const blueprint = { ...draft, revision: publishedRevision + 1, meta: { ...draft.meta, updatedAt } }
  const preview = previewFrom(validateBlueprint(blueprint))
  if (!preview.ok) return { preview, plan: null }
  let baked: BakedHouse
  try { baked = bakeHouse(blueprint, updatedAt) } catch (error) {
    if (error instanceof HouseBakeError) return { preview: previewFrom(error.validation), plan: null }
    throw error
  }
  let schedule: Schedule, affected: AffectedScheduleSlot[]
  if (data.schedule && data.baked) ({ schedule, affected } = reanchorSchedule(data.schedule, data.baked, baked))
  else ({ schedule, affected } = defaultSchedule(blueprint, baked, updatedAt, timeZone))
  const effectiveTimeZone = resolveHouseTimeZone(schedule.timeZone)
  if (data.schedule && JSON.stringify(schedule.slots) !== JSON.stringify(data.schedule.slots)) {
    schedule.updatedAt = timestamp(now, data.schedule.updatedAt, effectiveTimeZone)
  }
  const candidate = scheduleSlotAt(schedule.slots, new Date(now), effectiveTimeZone)
  return { preview: { ...preview, affectedScheduleSlots: affected,
    willImmediatelyEnterDnd: Boolean(data.config.enabled && !data.world && candidate?.dnd),
    diffSummary: data.baked ? computeHouseDiff(data.baked.diffFingerprint, baked.diffFingerprint) : null,
    l1StaticPromptPreview: baked.l1StaticPrompt }, plan: { blueprint, baked, schedule } }
}

export function publishBlueprint(data: HouseData, request: PublishRequest, now: number, emit: Emit): PublishResult {
  const { preview, plan } = preparePublication(data, request, now)
  if (!plan) throw new HouseValidationError({ code: 'invalid_blueprint', message: '图纸未通过发布校验',
    blockingErrors: preview.blockingErrors, warnings: preview.warnings })
  const { blueprint, baked, schedule } = plan
  const old = data.baked
  if (old) data.history.snapshots = [...data.history.snapshots, { revision: old.sourceRevision,
    blueprintId: old.sourceBlueprintId, savedAt: old.bakedAt, l1StaticPrompt: old.l1StaticPrompt,
    diffFingerprint: old.diffFingerprint }].slice(-data.history.maxEntries)
  data.blueprint = blueprint
  data.baked = baked
  data.draft = null
  data.schedule = schedule
  if (data.world && old) {
    reanchorWorld(data.world, old, baked, baked.bakedAt)
    if (data.config.enabled) settleSchedule(data, now, emit)
  } else {
    data.world = initialWorld(baked, now, resolveHouseTimeZone(schedule.timeZone))
    if (data.config.enabled) alignSchedule(data, now, emit, false)
  }
  if (blueprint.revision === 1) anchorFirstPublication(data)
  return { blueprint, affectedScheduleSlots: preview.affectedScheduleSlots }
}

function normalizeEditablePromptText(text: string, maxChars: number): string | null {
  const cleaned = text.replace(/\r\n?/gu, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\p{Cf}]/gu, '').trim()
  return cleaned && houseTextLength(cleaned) <= maxChars ? cleaned : null
}

export function putBakedPrompts(data: HouseData, request: SaveBakedPromptsRequest): SaveBakedPromptsResult {
  const baked = data.baked
  if (!baked) throw new HouseValidationError({ code: 'no_published_blueprint', message: '请先发布房屋图纸' })
  if ((request.kind === 'roomView' && (!Object.hasOwn(baked.roomViews, request.roomId)
    || !Object.hasOwn(baked.roomViews[request.roomId]!, request.entryKey)))
    || (request.kind === 'furnitureView' && !Object.hasOwn(baked.furnitureViews, request.anchorId))) {
    throw new HouseValidationError({ code: 'invalid_prompt_target', message: '指定的文案视角不存在' })
  }
  const maxChars = request.kind === 'l1' ? 4000 : 2000
  const text = normalizeEditablePromptText(request.text, maxChars)
  if (text === null) throw new HouseValidationError({ code: 'invalid_prompt_text', message: `文案须为 1 至 ${maxChars} 字` })

  const overrides = baked.promptOverrides ??= {}
  switch (request.kind) {
    case 'l1':
      baked.l1StaticPrompt = text
      overrides.l1StaticPrompt = text
      break
    case 'roomView': {
      const { roomId, entryKey } = request
      baked.roomViews[roomId]![entryKey] = text
      const rooms = overrides.roomViews
      const entries = rooms && Object.hasOwn(rooms, roomId) ? rooms[roomId] : undefined
      overrides.roomViews = { ...rooms, [roomId]: { ...entries, [entryKey]: text } }
      break
    }
    case 'furnitureView':
      baked.furnitureViews[request.anchorId] = text
      overrides.furnitureViews = { ...overrides.furnitureViews, [request.anchorId]: text }
      break
  }
  return { bakedHouse: baked }
}

const stringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

function prepareSchedule(slots: ScheduleSlot[], data: HouseData): ScheduleSlot[] {
  if (!Array.isArray(slots) || slots.some(slot => !slot || typeof slot !== 'object' || !stringOrNull(slot.roomId)
    || !stringOrNull(slot.anchorId) || !stringOrNull(slot.statusText) || (slot.reviewReason !== undefined && !stringOrNull(slot.reviewReason))
    || (slot.needsReview !== undefined && typeof slot.needsReview !== 'boolean'))) {
    throw new HouseValidationError({ code: 'invalid_schedule', message: '作息表格式不合法' })
  }
  const checked = validateSchedule(slots, data.schedule?.slots)
  if (!checked.ok) throw new HouseValidationError({ code: 'invalid_schedule', message: '作息表未通过校验', issues: checked.issues })
  const baked = data.baked
  return slots.map(slot => {
    const { slotId, activity, startTime, roomId, anchorId, dnd, isSleep, deletable, idleEnterMinutes, forceEnterMinutes, statusText,
      needsReview, reviewReason } = slot
    const cleanActivity = sanitizePromptText(activity)
    if (!cleanActivity || (statusText !== null && !validStatusTemplate(statusText))) {
      throw new HouseValidationError({ code: 'invalid_schedule', message: '活动名称或状态文案模板不合法' })
    }
    if ((roomId !== null && (!baked || !Object.hasOwn(baked.rooms, roomId)))
      || (anchorId !== null && (!roomId || !baked?.roomAnchors[roomId]?.includes(anchorId)))) {
      throw new HouseValidationError({ code: 'invalid_schedule_location', message: '作息引用了不存在的房间或落脚点' })
    }
    const names = roomId && baked ? placeNames(baked, { roomId, anchorId }) : { roomName: null, anchorName: null }
    return { slotId, activity: cleanActivity, startTime, roomId, anchorId, ...names, dnd, isSleep, deletable, idleEnterMinutes,
      forceEnterMinutes, statusText, note: slot.note?.trim() || null,
      needsReview: needsReview ?? false, reviewReason: needsReview ? reviewReason ?? null : null,
      days: [...HOUSE_SCHEDULE_DAYS], locationMode: 'indoor' }
  })
}

export function putSchedule(data: HouseData, request: SaveScheduleRequest, now: number, emit: Emit): SaveScheduleResult {
  const previous = data.schedule
  if (request.expectedUpdatedAt !== undefined && request.expectedUpdatedAt !== (previous?.updatedAt ?? null)) {
    throw new HouseConflictError({ code: 'conflict', message: '作息表已变更', kind: 'schedule', latest: { schedule: previous } })
  }
  if (!data.baked) throw new HouseValidationError({ code: 'no_published_blueprint', message: '请先发布房屋图纸' })
  if (request.timeZone !== undefined && !isValidTimeZone(request.timeZone)) {
    throw new HouseValidationError({ code: 'invalid_schedule', message: '作息时区不合法' })
  }
  const previousTimeZone = resolveHouseTimeZone(previous?.timeZone)
  const timeZone = request.timeZone !== undefined
    ? request.timeZone
    : (isValidTimeZone(previous?.timeZone) ? previous.timeZone : resolveHouseTimeZone())
  const slots = prepareSchedule(request.slots, data)
  const schedule: Schedule = { schemaVersion: v, timeZone, updatedAt: timestamp(now, previous?.updatedAt, timeZone), slots }
  data.schedule = schedule
  if (data.config.enabled) {
    const nowDate = new Date(now)
    if (scheduleChangeAffectsNow(previous?.slots ?? [], slots, nowDate, timeZone, previousTimeZone)) {
      alignSchedule(data, now, emit, true)
    } else {
      if (data.world && previousTimeZone !== timeZone) {
        const active = scheduleSlotAt(slots, nowDate, timeZone)
        const occ = active && occurrences(slots, now, 1, timeZone).findLast(item => item.slot === active && item.start <= now)
        data.world.scheduleCursorAt = formatLocalIso(occ?.start ?? now, timeZone)
      }
      retimePending(data)
      settleSchedule(data, now, emit)
    }
  }
  return { schedule, worldState: exposedWorld(data) }
}
