import { z } from 'zod'
import {
  DEFAULT_COMMAND_ALIASES, INVALID_COMMAND_ALIAS, distinctCommandAliases, effectiveCommandAliases, validCommandAlias,
} from './command-aliases.js'
import type { HouseBootstrap } from '../house-web/core/http-protocol.ts'
import { DEFAULT_HOUSE_AGENT_NAME, HOUSE_TEXT_LIMITS, houseTextLength, sanitizePromptText } from './house-text.ts'
import { HOUSE_SCHEMA_VERSION, type HouseConfig } from './types.ts'

export { DEFAULT_HOUSE_AGENT_NAME } from './house-text.ts'
export { formatLocalIso } from './house-time.ts'

export const HOUSE_DEFAULT_TEMPLATES = {
  statusDefault: '正在{{活动}}\n位置：{{房间}}的{{落脚点}}',
  wakeSleepCaller: '手机铃声把你吵醒了，{{唤醒者}}找你有急事{{时间后缀}}',
  wakeSleepOther: '手机铃声把你吵醒了，{{唤醒者}}找你有急事{{时间后缀}}',
  wakeActivityCaller: '你正在{{活动}}，管家把手机递给你说{{唤醒者}}找你有急事{{时间后缀}}',
  wakeActivityOther: '你正在{{活动}}，管家把手机递给你说{{唤醒者}}找你有急事{{时间后缀}}',
  wakeTimeSuffixSleepElapsed: '，此前你已入睡{{N}}分钟',
  wakeTimeSuffixSleepRemaining: '，距你平时起床还有{{N}}分钟',
  wakeTimeSuffixActivityElapsed: '，你刚{{活动}}了{{N}}分钟',
  wakeTimeSuffixActivityRemaining: '，距你{{活动}}完还有{{N}}分钟',
  recoverSleepInPlace: '你放下手机，再次入睡',
  recoverSleepReturn: '你回到{{原房间}}{{原落脚点}}，放下手机，再次入睡',
  recoverActivityInPlace: '你把手机重新交还给管家，继续{{活动}}',
  recoverActivityReturn: '你回到{{原房间}}{{原落脚点}}，把手机重新交还给管家，继续{{活动}}',
  physiologicalHint: '你隐约觉得差不多该去{{活动}}了',
} as const

export type HouseTemplateKey = keyof typeof HOUSE_DEFAULT_TEMPLATES
export const HOUSE_DEFAULT_WEB_UI = { host: '127.0.0.1', port: 18790, passcode: '' } as const
const slotPattern = /\{\{([^{}]+)\}\}/gu

function validTemplate(value: string, keys: readonly string[], limit = 400): boolean {
  return houseTextLength(value) <= limit && value.trim().length > 0
    && [...value.matchAll(slotPattern)].every(match => keys.includes(match[1]!))
    && !/[{}]/u.test(value.replace(slotPattern, ''))
}

const templateKeys = Object.keys(HOUSE_DEFAULT_TEMPLATES) as HouseTemplateKey[]
const templateSchema = Object.fromEntries(templateKeys.map(key => [key, z.string().refine(value => validTemplate(
  value, [...HOUSE_DEFAULT_TEMPLATES[key].matchAll(slotPattern)].map(match => match[1]!),
  key === 'statusDefault' ? HOUSE_TEXT_LIMITS.statusText : undefined,
), '模板含未知占位符或长度不合法').optional()])) as Record<HouseTemplateKey, z.ZodOptional<z.ZodString>>

function validAvatarUrl(value: string): boolean {
  if (value === '') return true
  if (value.startsWith('data:')) {
    return value.length <= 262144 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/u.test(value)
  }
  return value.length <= 2048 && /^https?:\/\/[^/\\\s]/iu.test(value) && !/[\s\\\p{Cc}]/u.test(value) && URL.canParse(value)
}

const commandAlias = z.string().refine(validCommandAlias, INVALID_COMMAND_ALIAS)
const commandAliasesSchema = z.strictObject({
  status: commandAlias.optional(), wake: commandAlias.optional(),
}).refine(distinctCommandAliases, INVALID_COMMAND_ALIAS)

export const HouseSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  webUi: z.object({
    host: z.string().trim().min(1).optional(), port: z.number().int().min(1).max(65535).optional(),
    passcode: z.string().max(512).optional(),
  }).optional(),
  agentName: z.string().trim().refine(value => houseTextLength(value) <= HOUSE_TEXT_LIMITS.agentName,
    `显示名称最多 ${HOUSE_TEXT_LIMITS.agentName} 字`).optional(),
  avatarUrl: z.string().refine(validAvatarUrl, '头像须为 HTTP(S) 地址或有效大小的 PNG、JPEG、WebP、GIF 图片数据').optional(),
  templates: z.object(templateSchema).optional(),
  commandAliases: commandAliasesSchema.optional(),
})

export type HouseSettingsPatch = Omit<Partial<HouseConfig>, 'webUi'> & { webUi?: Partial<HouseConfig['webUi']> }

export function resolveHouseSettings(patch: HouseSettingsPatch = {}, base?: HouseConfig): HouseConfig {
  const value = HouseSettingsSchema.parse(patch)
  const agentName = Object.hasOwn(patch, 'agentName') ? value.agentName : base?.agentName
  const avatarUrl = Object.hasOwn(patch, 'avatarUrl') ? value.avatarUrl : base?.avatarUrl
  const { status, wake } = effectiveCommandAliases(value.commandAliases ?? base?.commandAliases)
  const commandAliases = {
    ...(status !== DEFAULT_COMMAND_ALIASES.status && { status }),
    ...(wake !== DEFAULT_COMMAND_ALIASES.wake && { wake }),
  }
  return {
    schemaVersion: HOUSE_SCHEMA_VERSION,
    enabled: value.enabled ?? base?.enabled ?? true,
    webUi: { ...HOUSE_DEFAULT_WEB_UI, ...base?.webUi, ...value.webUi },
    agentName: agentName || DEFAULT_HOUSE_AGENT_NAME,
    ...(avatarUrl && validAvatarUrl(avatarUrl) ? { avatarUrl } : {}),
    templates: { ...HOUSE_DEFAULT_TEMPLATES, ...base?.templates, ...value.templates },
    ...(Object.keys(commandAliases).length && { commandAliases }),
  }
}

export function houseHostMeta(config: HouseConfig): HouseBootstrap['hostMeta'] {
  return { agentName: config.agentName || DEFAULT_HOUSE_AGENT_NAME,
    ...(config.avatarUrl && { avatarUrl: config.avatarUrl }), houseModuleEnabled: config.enabled }
}

export function renderHouseTemplate(config: HouseConfig, key: HouseTemplateKey, values: Record<string, string>): string {
  const template = config.templates[key] ?? HOUSE_DEFAULT_TEMPLATES[key]
  const literal = (part: string): string => {
    const clean = sanitizePromptText(part)
    if (!clean) return /\s/u.test(part) ? ' ' : ''
    return `${/^\s/u.test(part) ? ' ' : ''}${clean}${/\s$/u.test(part) ? ' ' : ''}`
  }
  let offset = 0, result = ''
  for (const match of template.matchAll(slotPattern)) {
    result += literal(template.slice(offset, match.index)) + (values[match[1]!] ?? '')
    offset = match.index + match[0].length
  }
  return (result + literal(template.slice(offset))).trim()
}

export function validStatusTemplate(template: string): boolean {
  return validTemplate(template, ['活动', '房间', '落脚点'], HOUSE_TEXT_LIMITS.statusText)
}

export function renderStatus(template: string, values: { 活动: string; 房间: string; 落脚点: string }): string {
  return (values.落脚点 ? template : template.replaceAll('的{{落脚点}}', ''))
    .replace(slotPattern, (_, name: keyof typeof values) => values[name] ?? '')
}

export { sanitizePromptText }
