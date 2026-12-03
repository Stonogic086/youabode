export const DEFAULT_HOUSE_TIME_ZONE = 'Asia/Shanghai'

export interface ZonedDateTimeParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  millisecond: number
  offsetMinutes: number
  timeZone: string
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()
const pad = (value: number, length = 2) => String(value).padStart(length, '0')

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone)
  if (!formatter) {
    if (formatterCache.size >= 128) formatterCache.clear()
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatterCache.set(timeZone, formatter)
  }
  return formatter
}

/** Validate an IANA time zone name via Intl without host-only Node APIs. */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Read the runtime/browser default IANA time zone when valid. */
export function getBrowserTimeZone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return isValidTimeZone(tz) ? tz : undefined
  } catch {
    return undefined
  }
}

/** Resolve the effective house time zone: explicit tz -> valid process.env.TZ -> Asia/Shanghai. */
export function resolveHouseTimeZone(tz?: string): string {
  if (isValidTimeZone(tz)) return tz
  const envTz = typeof process !== 'undefined' ? process?.env?.TZ : undefined
  if (isValidTimeZone(envTz)) return envTz
  return DEFAULT_HOUSE_TIME_ZONE
}

function toTimestamp(value: number | Date): number {
  const ms = typeof value === 'number' ? value : value.getTime()
  if (!Number.isFinite(ms)) throw new RangeError('Invalid time value')
  return ms
}

function wallClockAsUtcMs(
  year: number, month: number, day: number,
  hour = 0, minute = 0, second = 0, millisecond = 0,
): number {
  const utc = new Date(0)
  utc.setUTCFullYear(year, month - 1, day)
  utc.setUTCHours(hour, minute, second, millisecond)
  return utc.getTime()
}

/** Extract wall-clock calendar fields and UTC offset at an instant in the resolved time zone. */
export function getZonedParts(value: number | Date, timeZone?: string): ZonedDateTimeParts {
  const ms = toTimestamp(value)
  const tz = resolveHouseTimeZone(timeZone)
  const date = new Date(ms)
  const parts = getFormatter(tz).formatToParts(date)
  const num = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(item => item.type === type)!.value)
  const year = num('year')
  const month = num('month')
  const day = num('day')
  const hour = num('hour') % 24
  const minute = num('minute')
  const second = num('second')
  const millisecond = date.getUTCMilliseconds()
  const offsetMinutes = Math.round((wallClockAsUtcMs(year, month, day, hour, minute, second, millisecond) - date.getTime()) / 60_000)
  return { year, month, day, hour, minute, second, millisecond, offsetMinutes, timeZone: tz }
}

/** Return the minute of day [0, 1439] in the target time zone. */
export function zonedMinutesOfDay(value: number | Date, timeZone?: string): number {
  const { hour, minute } = getZonedParts(value, timeZone)
  return hour * 60 + minute
}

/** Format HH:MM clock text in the target time zone. */
export function formatZonedClock(value: number | Date | string, timeZone?: string): string {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (!Number.isFinite(parsed)) return value.slice(11, 16)
    const { hour, minute } = getZonedParts(parsed, timeZone)
    return `${pad(hour)}:${pad(minute)}`
  }
  const { hour, minute } = getZonedParts(value, timeZone)
  return `${pad(hour)}:${pad(minute)}`
}

/** Add delta days to a calendar Y-M-D date in pure UTC arithmetic. */
export function addDaysToCalendarDate(year: number, month: number, day: number, deltaDays: number): { year: number; month: number; day: number } {
  const utc = new Date(0)
  utc.setUTCFullYear(year, month - 1, day + deltaDays)
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() }
}

const zonedOffsetMs = (ms: number, tz: string) => getZonedParts(ms, tz).offsetMinutes * 60_000

/**
 * Convert a zoned wall-clock date/time to UTC epoch milliseconds.
 * Safely disambiguates DST jumps: picks the earlier instant on repeated fall-back hours,
 * and advances past the gap on skipped spring-forward hours.
 */
export function zonedDateTimeToUtcMs(
  parts: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number; millisecond?: number },
  timeZone?: string,
): number {
  const tz = resolveHouseTimeZone(timeZone)
  const target = wallClockAsUtcMs(
    parts.year, parts.month, parts.day,
    parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0, parts.millisecond ?? 0,
  )
  const c0 = target - zonedOffsetMs(target, tz)
  const cBefore = target - zonedOffsetMs(c0 - 3 * 3_600_000, tz)
  const cAfter = target - zonedOffsetMs(c0 + 3 * 3_600_000, tz)
  const candidates = [cBefore, c0, cAfter]
  const exact = candidates.filter(ms => ms + zonedOffsetMs(ms, tz) === target)
  if (exact.length > 0) return Math.min(...exact)
  return Math.max(...candidates)
}

/** Format an instant using the target (or resolved) time zone and its offset at that instant. */
export function formatLocalIso(value: number | Date, timeZone?: string): string {
  const { year, month, day, hour, minute, second, millisecond, offsetMinutes } = getZonedParts(value, timeZone)
  const magnitude = Math.abs(offsetMinutes)
  const YYYY = year >= 0 && year <= 9999 ? pad(year, 4) : `${year < 0 ? '-' : '+'}${pad(Math.abs(year), 6)}`
  const dayPart = `${YYYY}-${pad(month)}-${pad(day)}`
  const timePart = `${pad(hour)}:${pad(minute)}:${pad(second)}.${pad(millisecond, 3)}`
  return `${dayPart}T${timePart}${offsetMinutes < 0 ? '-' : '+'}${pad(Math.floor(magnitude / 60))}:${pad(magnitude % 60)}`
}
