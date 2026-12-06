import type { CommandAliases } from '../../house/command-aliases.js'
import type { HouseDebugState, HouseLogEntry, HouseLogSnapshot, HouseRecentLogs } from './log-protocol.js'
import type {
  AffectedScheduleSlot, BakedHouse, Blueprint, Catalog, RecentActivityLog, Schedule, ValidationIssue, WorldState,
} from '../../house/types.ts'

const root = '/api/house'
const draftPath = `${root}/draft`
const settingsPath = `${root}/settings`

// B2b routes and browser clients consume the same wire contract.
export const HOUSE_API_ROUTES = {
  verifyPasscode: { method: 'POST', path: `${root}/auth/verify`, format: 'empty' },
  bootstrap: { method: 'GET', path: `${root}/bootstrap`, format: 'json' },
  state: { method: 'GET', path: `${root}/state`, format: 'json' },
  events: { method: 'GET', path: `${root}/events`, format: 'sse' },
  getDraft: { method: 'GET', path: draftPath, format: 'json' },
  saveDraft: { method: 'PUT', path: draftPath, format: 'json' },
  deleteDraft: { method: 'DELETE', path: draftPath, format: 'empty' },
  previewPublish: { method: 'POST', path: `${draftPath}/preview-publish`, format: 'json' },
  publish: { method: 'POST', path: `${root}/publish`, format: 'json' },
  templates: { method: 'GET', path: `${root}/templates`, format: 'json' },
  saveBakedPrompts: { method: 'PUT', path: `${root}/baked-prompts`, format: 'json' },
  saveAgentProfile: { method: 'PUT', path: `${root}/agent-profile`, format: 'json' },
  saveSchedule: { method: 'PUT', path: `${root}/schedule`, format: 'json' },
  getSettings: { method: 'GET', path: settingsPath, format: 'json' },
  saveSettings: { method: 'PUT', path: settingsPath, format: 'json' },
  logs: { method: 'GET', path: `${root}/logs`, format: 'json' },
  setLogDebug: { method: 'PUT', path: `${root}/logs/debug`, format: 'json' },
  exportLogs: { method: 'GET', path: `${root}/logs/export-data`, format: 'json' },
  exportL3: { method: 'GET', path: `${root}/export/l3`, format: 'png' },
} as const

export interface HouseBootstrap {
  hasPublishedBlueprint: boolean
  hasUnpublishedDraft: boolean
  catalog: Catalog
  publishedBlueprint: Blueprint | null
  bakedHouse: BakedHouse | null
  worldState: WorldState | null
  schedule: Schedule | null
  recentActivityLog: RecentActivityLog
  hostMeta: { agentName: string; avatarUrl?: string; houseModuleEnabled: boolean }
}

/** Omitted fields are preserved; null or an empty string restores the default. */
export interface SaveAgentProfileRequest {
  agentName?: string | null
  avatarUrl?: string | null
}

export interface SaveAgentProfileResponse {
  hostMeta: HouseBootstrap['hostMeta']
}

export interface HouseStateSnapshot {
  worldState: WorldState | null
  recentActivityLog: RecentActivityLog
  /** Zero until the first publication. */
  publishedRevision: number
  houseModuleEnabled: boolean
}

export interface DraftSnapshot {
  blueprint: Blueprint
  /** Null when served from the published blueprint or an empty canvas. */
  draftUpdatedAt: string | null
}

export interface SaveDraftRequest {
  blueprint: Blueprint
  /** Null expects no saved draft, omitted skips the precondition. */
  expectedDraftUpdatedAt?: string | null
}

export interface PublishRequest {
  blueprint: Blueprint
  expectedPublishedRevision: number
}

export interface PublishPreview {
  ok: boolean
  blockingErrors: ValidationIssue[]
  warnings: ValidationIssue[]
  affectedScheduleSlots: AffectedScheduleSlot[]
  willImmediatelyEnterDnd: boolean
  diffSummary: string | null
  l1StaticPromptPreview: string | null
}

export interface PublishResult {
  blueprint: Blueprint
  affectedScheduleSlots: AffectedScheduleSlot[]
}

export interface HouseTemplate {
  id: 'one-bedroom' | 'two-bedroom'
  label: string
  blueprint: Blueprint
}

export type SaveBakedPromptsRequest =
  | { kind: 'l1'; text: string }
  | { kind: 'roomView'; roomId: string; entryKey: string; text: string }
  | { kind: 'furnitureView'; anchorId: string; text: string }

export interface SaveBakedPromptsResult {
  bakedHouse: BakedHouse
}

export interface SaveScheduleRequest {
  slots: Schedule['slots']
  timeZone?: string
  /** Null expects no saved schedule, omitted skips the precondition. */
  expectedUpdatedAt?: string | null
}

export interface SaveScheduleResult {
  schedule: Schedule
  worldState: WorldState | null
}

export interface HouseConsoleSettings { commands: CommandAliases }

export interface HouseErrorBody {
  code: string
  message: string
}

export type HouseConflict = HouseErrorBody & (
  | { code: 'conflict'; kind: 'draft'; latest: DraftSnapshot }
  | { code: 'conflict'; kind: 'published'; latest: { revision: number; blueprint: Blueprint | null } }
  | { code: 'conflict'; kind: 'schedule'; latest: { schedule: Schedule | null } }
)

export const HOUSE_EVENT_TYPES = [
  'state.mutated', 'blueprint.saved', 'baked.updated', 'schedule.updated', 'config.updated', 'log',
] as const

export interface HouseEventPayloads {
  'state.mutated': Pick<HouseStateSnapshot, 'worldState' | 'recentActivityLog'>
  'blueprint.saved': { revision: number; blueprintId: string }
  'baked.updated': SaveBakedPromptsResult
  'schedule.updated': { schedule: Schedule }
  log: HouseLogEntry
  'config.updated': Pick<HouseStateSnapshot, 'houseModuleEnabled'> & Partial<SaveAgentProfileResponse & HouseConsoleSettings>
}

export type HouseEventType = typeof HOUSE_EVENT_TYPES[number]
export type HouseEvent = {
  [Type in HouseEventType]: { type: Type; data: HouseEventPayloads[Type] }
}[HouseEventType]

export interface HouseApiRequests {
  verifyPasscode: { passcode: string }
  saveDraft: SaveDraftRequest
  previewPublish: PublishRequest
  publish: PublishRequest
  saveBakedPrompts: SaveBakedPromptsRequest
  saveAgentProfile: SaveAgentProfileRequest
  saveSettings: HouseConsoleSettings
  setLogDebug: { enabled: boolean }
  saveSchedule: SaveScheduleRequest
}

export interface HouseApiResults {
  verifyPasscode: void
  bootstrap: HouseBootstrap
  state: HouseStateSnapshot
  getDraft: DraftSnapshot
  saveDraft: DraftSnapshot
  deleteDraft: void
  previewPublish: PublishPreview
  publish: PublishResult
  templates: { templates: HouseTemplate[] }
  saveBakedPrompts: SaveBakedPromptsResult
  saveAgentProfile: SaveAgentProfileResponse
  saveSchedule: SaveScheduleResult
  getSettings: HouseConsoleSettings
  saveSettings: HouseConsoleSettings
  logs: HouseRecentLogs
  setLogDebug: HouseDebugState
  exportLogs: HouseLogSnapshot
  exportL3: Blob
}
