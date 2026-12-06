import type { CommandAliases } from './command-aliases.js'
export const HOUSE_SCHEMA_VERSION = '1.0' as const
export type HouseSchemaVersion = typeof HOUSE_SCHEMA_VERSION

export interface Point { x: number; y: number }
export type Cell = Point
export type EdgeAxis = 'h' | 'v'
export type Facing = 'N' | 'S' | 'E' | 'W'
export type Rotation = 0 | 90 | 180 | 270
export type EdgeKind = 'solid_wall' | 'glass_partition' | 'railing' | 'virtual_divider'
export type OpeningKind = 'main_entrance' | 'door' | 'open_arch' | 'window' | 'floor_window'
export type Placement = 'floor' | 'surface' | 'wall'
export type ViewFacing = 'toward' | 'away'
export type RoomType = 'living_room' | 'bedroom' | 'kitchen' | 'bathroom' | 'study' | 'dining_room'
  | 'balcony' | 'hallway' | 'storage' | 'guest_room' | 'other'
export type WallStyle = 'white' | 'beige' | 'red' | 'blue' | 'green' | 'purple' | 'concrete' | 'gold' | 'war_brick'
export type FlooringMaterial = 'wood_oak' | 'wood_dark' | 'tile_white' | 'tile_gray' | 'concrete_floor' | 'tatami' | 'carpet'

export type ModularRole = 'primary' | 'accessory'

export interface CatalogModularGroup { label: string }

export interface FurnitureCatalogEntry {
  defaultName: string
  placement: Placement
  baseW: number
  baseH: number
  visualW?: number
  visualH?: number
  salience: number | null
  viewFacing: ViewFacing
  tags: readonly string[]
  modularGroup?: string
  /** Entries with a group default to primary. */
  modularRole?: ModularRole
  measureWord?: string
  allowResize?: boolean
  minGrids?: number
  maxGrids?: number
}

export interface CatalogEdge {
  label: string
  allowExterior: boolean
  blocksWalking: boolean
  blocksSight: boolean
  allowWallMount: boolean
  exteriorDaylight: boolean
}

export interface CatalogOpening {
  label: string
  defaultSpan: number
  edgeKinds: readonly EdgeKind[]
  allowExterior: boolean
  allowInterior: boolean
  passable: boolean
  exteriorDaylight: boolean
}

export interface CatalogWallStyle {
  label: string
  tier: 'default' | 'normal' | 'special'
  color: string
  pattern?: 'concrete' | 'metallic' | 'broken_brick'
}

export interface Catalog {
  schemaVersion: HouseSchemaVersion
  furniture: Readonly<Record<string, FurnitureCatalogEntry>>
  modularGroups: Readonly<Record<string, CatalogModularGroup>>
  edges: Readonly<Record<EdgeKind, CatalogEdge>>
  openings: Readonly<Record<OpeningKind, CatalogOpening>>
  wallStyles: Readonly<Record<WallStyle, CatalogWallStyle>>
  flooringMaterials: Readonly<Record<FlooringMaterial, string>>
  roomTypes: Readonly<Record<RoomType, string>>
  presetTags: readonly string[]
}

export interface UnitEdge extends Point { axis: EdgeAxis }
export interface Segment extends UnitEdge { span: number }
export interface Edge extends Segment { id: string; kind: EdgeKind }
export interface Opening extends Segment { id: string; kind: OpeningKind }
export interface MountedEdge extends UnitEdge { facing: Facing }

export interface RoomSeed {
  id: string
  seedCell: Point
  type: RoomType
  name: string
  note?: string
  wallStyle?: WallStyle
  wallOverrides?: Record<string, WallStyle>
}

export interface Flooring { roomId: string; material: FlooringMaterial }

export interface Entity {
  id: string
  catalogId: string
  name: string
  parentId: string
  rotation: Rotation
  note?: string
  hidden?: boolean
  petVariant?: 'cat' | 'dog'
  x?: number
  y?: number
  localX?: number
  localY?: number
  mountedEdge?: MountedEdge
  customW?: number
  customH?: number
  customIcon?: string
  customColor?: string
  customTags?: string[]
}

export interface Floor {
  level: 1
  edges: Edge[]
  openings: Opening[]
  roomSeeds: RoomSeed[]
  flooring: Flooring[]
  entities: Entity[]
  idHighWaterMarks?: { room?: number; edge?: number; opening?: number }
}

export interface BlueprintMeta {
  houseName: string
  gridSizeMeters: 0.5
  visualMajorGridMeters: 1
  canvasMaxGrids: { w: number; h: number }
  northDirection: 'N'
  updatedAt: string
  entityIdHighWaterMarks?: Record<string, number>
}

export interface Blueprint {
  schemaVersion: HouseSchemaVersion
  blueprintId: string
  revision: number
  meta: BlueprintMeta
  _reservedFloorsNote: string
  // RESERVED: 预留多楼层扩展结构，严禁审查工具作为死代码重构或删除
  floors: [Floor]
}

export type AliasTarget = { targetType: 'anchor'; anchorId: string }
  | { targetType: 'redirect_anchor'; anchorId: string }
  | { targetType: 'room_floor'; roomId: string }

export interface EntityIndexEntry {
  roomId: string
  displayName: string
  rawName: string
  placement: Placement
  role: 'anchor' | 'attached_small' | 'surface' | 'wall' | 'group_member'
  targetAnchorId: string | null
  viewFacing?: ViewFacing
  surfaceChildren?: string[]
  attachedSmallItems?: string[]
}

export interface ShortestPathEntry {
  reachable: boolean
  steps: number | null
  finalEntryDoorId: string | null
  blockedReason: string | null
}

export interface BakedRoom {
  name: string
  type: RoomType
  adjacentRoomIds: string[]
}

export interface DiffRoomFingerprint {
  id: string
  name: string
  type: RoomType
  areaSqm: number
  wallStyle: WallStyle
  flooring: FlooringMaterial | null
  reachable: boolean
}

export interface DiffAnchorFingerprint {
  id: string
  roomId: string
  roomName: string
  displayName: string
  memberIds: string[]
  isBlocked: boolean
}

export interface DiffFingerprint {
  houseName: string
  rooms: DiffRoomFingerprint[]
  anchors: DiffAnchorFingerprint[]
  blockedTransitions: Array<{ fromRoomId: string; toRoomId: string; reason: string }>
}

export interface BakedPromptOverrides {
  l1StaticPrompt?: string
  roomViews?: Record<string, Record<string, string>>
  furnitureViews?: Record<string, string>
}

export interface BakedHouse {
  promptOverrides?: BakedPromptOverrides
  schemaVersion: HouseSchemaVersion
  sourceBlueprintId: string
  sourceRevision: number
  bakedAt: string
  mainEntranceRoomId: string
  l1StaticPrompt: string
  rooms: Record<string, BakedRoom>
  roomCells: Record<string, Point[]>
  defaultEntryDoor: Record<string, string | null>
  shortestPathEntryMatrix: Record<string, Record<string, ShortestPathEntry>>
  blockedAnchors: Record<string, Record<string, string[]>>
  roomAnchors: Record<string, string[]>
  anchorNames: Record<string, string>
  groupMembers: Record<string, string[]>
  roomViews: Record<string, Record<string, string>>
  furnitureViews: Record<string, string>
  aliasMap: Record<string, Record<string, AliasTarget>>
  ambiguousNames: Record<string, Record<string, string[]>>
  entityIndex: Record<string, EntityIndexEntry>
  diffFingerprint: DiffFingerprint
}

export type ScheduleDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface ScheduleSlot {
  slotId: string
  activity: string
  startTime: string
  roomId: string | null
  roomName: string | null
  anchorId: string | null
  anchorName: string | null
  dnd: boolean
  isSleep: boolean
  deletable: boolean
  idleEnterMinutes: number
  forceEnterMinutes: number
  statusText: string | null
  note?: string | null
  needsReview?: boolean
  reviewReason?: string | null
  days: ScheduleDay[]
  locationMode: 'indoor'
}

export interface Schedule {
  schemaVersion: HouseSchemaVersion
  timeZone?: string
  slots: ScheduleSlot[]
  updatedAt?: string
}

export interface HouseAgentState {
  currentRoomId: string
  currentRoomName: string
  currentAnchorId: string | null
  currentAnchorName: string | null
  currentActivity: string
  activeSlotId: string | null
  dnd: boolean
  isSleep: boolean
  lastReplyAt: string | null
}

export interface PendingTransition {
  transitionId: string
  kind: 'schedule_transition' | 'force_wake_window'
  originIsSleep: boolean
  originRoomId: string
  originAnchorId: string | null
  targetSlotId: string
  targetActivity: string
  targetRoomId: string
  targetAnchorId: string | null
  scheduledAt: string
  idleDeadlineAt: string
  forceDeadlineAt: string
  hintInjectedSessions: string[]
}

export interface WorldState {
  schemaVersion: HouseSchemaVersion
  locationMode: 'indoor'
  hasPendingDndUnread: boolean
  lastSeenBlueprint: { blueprintId: string; revision: number; seenAt: string }
  agent: HouseAgentState
  pendingTransition: PendingTransition | null
}

export interface SessionLedgerEntry {
  seq: number
  occurredAt: string
  timeStr: string
  room: string | null
  anchor: string | null
  event: string
  note?: string
  wakePrefix: boolean
  isMuted: boolean
}

export interface SessionLedger {
  schemaVersion: HouseSchemaVersion
  sessionId: string
  cursor: number
  previousCommittedCursor: number
  lastSeenRevision: number
  baselineInjected: boolean
  entries: SessionLedgerEntry[]
}

export interface RecentActivityEntry {
  id: string
  occurredAt: string
  kind: 'schedule' | 'move' | 'wake' | 'recover'
  roomName: string | null
  anchorName: string | null
  summary: string
  note?: string
  wakePrefix?: boolean
  activityText?: string
}

export interface RecentActivityLog {
  schemaVersion: HouseSchemaVersion
  entries: RecentActivityEntry[]
}

export interface ValidationIssue {
  code: string
  severity: 'blocking' | 'warning'
  message: string
  targetType: 'room' | 'edge' | 'opening' | 'entity' | 'house'
  targetId: string | null
  focusCell: Point | null
}

export interface ValidationResult {
  ok: boolean
  blockingErrors: ValidationIssue[]
  warnings: ValidationIssue[]
}

export interface AffectedScheduleSlot {
  slotId: string
  activity: string
  startTime: string
  changeType: 'reanchored_room' | 'fallback_room_floor' | 'fallback_main_entrance'
  reason: string
}

export interface HouseConfig {
  schemaVersion: HouseSchemaVersion
  enabled: boolean
  webUi: { host: string; port: number; passcode: string }
  agentName?: string
  avatarUrl?: string
  templates: Record<string, string>
  commandAliases?: Partial<CommandAliases>
}
