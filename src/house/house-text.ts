export const DEFAULT_HOUSE_AGENT_NAME = '肥鱼'
export const HOUSE_REMODEL_PREFIX = '你的房屋被重新装修了：'

export function formatHouseRemodelNotice(diff: string): string {
  return diff.startsWith(HOUSE_REMODEL_PREFIX) ? diff : `${HOUSE_REMODEL_PREFIX}${diff}`
}

export const HOUSE_TEXT_LIMITS = {
  agentName: 5, houseName: 15, roomName: 5, activity: 5, furnitureName: 10, note: 20, slotNote: 200, statusText: 80,
} as const

export function houseTextLength(text: string): number {
  return Array.from(text).length
}

export function validSlotNote(note: unknown): boolean {
  return note == null || (typeof note === 'string' && houseTextLength(note) <= HOUSE_TEXT_LIMITS.slotNote)
}

const PROTOCOL_DELIMITERS: Readonly<Record<string, string>> = {
  '[': '［', ']': '］', '{': '｛', '}': '｝', '<': '＜', '>': '＞', '【': '〔', '】': '〕',
}

/** Clean only machine-facing text. Notes remain unmodified editor data. */
export function sanitizePromptText(text: string): string {
  return text.replace(/[\r\n\t\u2028\u2029]+/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[\[\]{}<>【】]/gu, mark => PROTOCOL_DELIMITERS[mark]!)
    .trim()
}
