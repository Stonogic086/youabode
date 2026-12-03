import type { ScheduleSlot } from '../../house/types.ts'
import { HOUSE_TEXT_LIMITS, houseTextLength, validSlotNote } from '../../house/house-text.ts'
import { zonedMinutesOfDay } from '../../house/house-time.ts'

const minutesPerDay = 24 * 60

export const HOUSE_SCHEDULE_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export const HOUSE_SCHEDULE_TIMEOUTS = { idleEnterMinutes: 0, forceEnterMinutes: 0 } as const
export const HOUSE_SLEEP_SCHEDULE_TIMEOUTS = { idleEnterMinutes: 5, forceEnterMinutes: 15 } as const

export type ScheduleIssue = {
  message: string
} & (
  | { code: 'too_few_slots' | 'main_sleep_count' | 'no_awake_slot' }
  | { code: 'main_sleep_locked' | 'main_sleep_removed' | 'invalid_slot_id' | 'invalid_slot_flags'
    | 'duplicate_slot_id' | 'invalid_start_time' | 'activity_length' | 'status_length' | 'slot_note_length'
    | 'invalid_timeout' | 'idle_exceeds_force' | 'sleep_requires_dnd'; slotId: string }
  | { code: 'start_time_order' | 'duplicate_start_time'; slotId: string; relatedSlotId: string }
  | { code: 'slot_gap'; slotId: string; relatedSlotId: string; gapMinutes: number; forceEnterMinutes: number }
)

export interface ScheduleValidationResult {
  ok: boolean
  issues: ScheduleIssue[]
}

/** NaN is returned for an invalid time in the v1 HH:MM clock. */
export function minutesFromStartTime(time: string): number {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
}

export function sortScheduleSlots<T extends Pick<ScheduleSlot, 'startTime'>>(slots: readonly T[]): T[] {
  return [...slots].sort((a, b) => a.startTime < b.startTime ? -1 : a.startTime > b.startTime ? 1 : 0)
}

/** Supply the persisted slots when saving an existing schedule to protect its locked slot identity. */
export function validateSchedule(slots: readonly ScheduleSlot[], previousSlots?: readonly ScheduleSlot[]): ScheduleValidationResult {
  const issues: ScheduleIssue[] = []
  if (slots.length < 2) issues.push({ code: 'too_few_slots', message: '至少保留两段作息' })
  const mainSleep = slots.filter(slot => slot.deletable === false)
  if (mainSleep.length !== 1) issues.push({ code: 'main_sleep_count', message: '需保留唯一不可删除的主睡觉时段' })
  for (const slot of mainSleep) {
    if (slot.dnd !== true || slot.isSleep !== true) {
      issues.push({ code: 'main_sleep_locked', slotId: slot.slotId, message: '主睡觉的免打扰和睡眠状态必须开启' })
    }
  }
  const previousMain = previousSlots?.find(slot => slot.deletable === false)
  if (previousMain && !mainSleep.some(slot => slot.slotId === previousMain.slotId)) {
    issues.push({ code: 'main_sleep_removed', slotId: previousMain.slotId, message: '原主睡觉时段不可删除或替换' })
  }
  if (!slots.some(slot => slot.isSleep === false)) {
    issues.push({ code: 'no_awake_slot', message: '至少保留一段清醒活动' })
  }

  const ids = new Set<string>()
  const times = new Map<number, string>()
  const timed: Array<{ slot: ScheduleSlot; minutes: number }> = []
  for (const slot of slots) {
    const { slotId, activity, startTime, statusText, idleEnterMinutes, forceEnterMinutes } = slot
    if (typeof slotId !== 'string' || !slotId.trim()) issues.push({ code: 'invalid_slot_id', slotId, message: '时段标识不能为空' })
    if (ids.has(slotId)) issues.push({ code: 'duplicate_slot_id', slotId, message: '时段标识重复' })
    ids.add(slotId)
    if ([slot.dnd, slot.isSleep, slot.deletable].some(flag => typeof flag !== 'boolean')) {
      issues.push({ code: 'invalid_slot_flags', slotId, message: '时段开关须为布尔值' })
    }
    if (slot.deletable !== false && slot.isSleep && !slot.dnd) {
      issues.push({ code: 'sleep_requires_dnd', slotId, message: '属于睡眠的时段必须开启免打扰' })
    }
    const minutes = typeof startTime === 'string' ? minutesFromStartTime(startTime) : NaN
    if (Number.isNaN(minutes)) {
      issues.push({ code: 'invalid_start_time', slotId, message: '开始时间须为 00:00 至 23:59 的 HH:MM' })
    } else {
      const duplicate = times.get(minutes)
      const previous = timed.at(-1)
      if (duplicate !== undefined) {
        issues.push({ code: 'duplicate_start_time', slotId, relatedSlotId: duplicate, message: '开始时间重复' })
      } else {
        times.set(minutes, slotId)
      }
      if (previous && minutes < previous.minutes) {
        issues.push({ code: 'start_time_order', slotId, relatedSlotId: previous.slot.slotId, message: '开始时间须升序排列' })
      }
      timed.push({ slot, minutes })
    }
    if (typeof activity !== 'string' || !activity.trim() || houseTextLength(activity) > HOUSE_TEXT_LIMITS.activity) {
      issues.push({ code: 'activity_length', slotId, message: `活动名须为 1–${HOUSE_TEXT_LIMITS.activity} 字` })
    }
    if (statusText != null && (typeof statusText !== 'string' || houseTextLength(statusText) > HOUSE_TEXT_LIMITS.statusText)) {
      issues.push({ code: 'status_length', slotId, message: `/状态文案最多 ${HOUSE_TEXT_LIMITS.statusText} 字` })
    }
    if (!validSlotNote(slot.note)) {
      issues.push({ code: 'slot_note_length', slotId, message: `备注最多 ${HOUSE_TEXT_LIMITS.slotNote} 字` })
    }
    if (![idleEnterMinutes, forceEnterMinutes].every(minutes => Number.isSafeInteger(minutes) && minutes >= 0)) {
      issues.push({ code: 'invalid_timeout', slotId, message: '超时分钟须为非负整数' })
    } else if (idleEnterMinutes > forceEnterMinutes) {
      issues.push({ code: 'idle_exceeds_force', slotId, message: '无人打扰进入时间不得大于强制进入时间' })
    }
  }

  if (timed.length >= 2) {
    timed.sort((a, b) => a.minutes - b.minutes)
    for (const [index, previous] of timed.entries()) {
      const next = timed[(index + 1) % timed.length]!
      const gapMinutes = next.minutes - previous.minutes + (index === timed.length - 1 ? minutesPerDay : 0)
      const { forceEnterMinutes, slotId } = previous.slot
      if (gapMinutes > 0 && gapMinutes <= forceEnterMinutes) {
        issues.push({
          code: 'slot_gap', slotId, relatedSlotId: next.slot.slotId, gapMinutes, forceEnterMinutes,
          message: `相邻时段仅相隔 ${gapMinutes} 分钟，必须大于前一段强制进入时间 ${forceEnterMinutes} 分钟`,
        })
      }
    }
  }
  return { ok: issues.length === 0, issues }
}

/** Resolve a v1 zoned-clock slot, including the previous day's final slot before the first start. */
export function scheduleSlotAt<T extends Pick<ScheduleSlot, 'startTime'>>(
  slots: readonly T[],
  now: Date,
  timeZone?: string,
): T | undefined {
  const clockMinute = zonedMinutesOfDay(now, timeZone)
  let latest: { slot: T; minutes: number } | undefined
  let current: { slot: T; minutes: number } | undefined
  for (const slot of slots) {
    const minutes = minutesFromStartTime(slot.startTime)
    if (Number.isNaN(minutes)) continue
    if (!latest || minutes > latest.minutes) latest = { slot, minutes }
    if (minutes <= clockMinute && (!current || minutes > current.minutes)) current = { slot, minutes }
  }
  return (current ?? latest)?.slot
}

export function scheduleChangeAffectsNow(
  previous: readonly ScheduleSlot[],
  next: readonly ScheduleSlot[],
  now: Date,
  timeZone?: string,
  previousTimeZone = timeZone,
): boolean {
  const before = scheduleSlotAt(previous, now, previousTimeZone)
  const after = scheduleSlotAt(next, now, timeZone)
  if (!before || !after) return before !== after
  return before.slotId !== after.slotId || before.startTime !== after.startTime || before.activity !== after.activity
    || before.roomId !== after.roomId || before.anchorId !== after.anchorId || before.dnd !== after.dnd || before.isSleep !== after.isSleep
}

/** Compare against actual DND, not against the nominal DND of the old slot. */
export function willFlipDndNow(
  currentDnd: boolean,
  slots: readonly ScheduleSlot[],
  now = new Date(),
  previousSlots?: readonly ScheduleSlot[],
  timeZone?: string,
  previousTimeZone = timeZone,
): boolean {
  if (previousSlots && !scheduleChangeAffectsNow(previousSlots, slots, now, timeZone, previousTimeZone)) return false
  const target = scheduleSlotAt(slots, now, timeZone)
  return target !== undefined && target.dnd !== currentDnd
}
