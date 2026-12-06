// Importing the library does not start a listener or install signal handlers.
import { HouseCore } from './core.js'
import { HouseHttpServer as InternalHouseHttpServer } from './http-server.js'
import type { HouseConfig } from './types.js'

export { HouseCore }
export { HouseStorage } from './storage.js'
export { createHouseSidecar } from './sidecar.js'
export { HOUSE_DEFAULT_TEMPLATES, HouseSettingsSchema, resolveHouseSettings } from './settings.js'
export { HOUSE_V1_MOVE_ARGS, HOUSE_V1_MOVE_DESCRIPTION } from './v1-protocol.js'
export type { HouseCommitToken, HouseReanchorPlan, HouseReanchorToken } from './core.js'
export type { PositionMoveArgs, PositionMoveResult } from './core-contract.js'
export type { HouseSettingsPatch, HouseTemplateKey } from './settings.js'
export type { HouseConfig }
export type { HouseSidecar, HouseSidecarOptions, HouseSidecarRequestLog } from './sidecar.js'
export type {
  HouseV1Features, HouseV1MetaResponse, HouseV1ContextRequest, HouseV1ContextResponse,
  HouseV1IngressRequest, HouseV1IngressResponse, HouseV1MoveRequest, HouseV1MoveResponse,
  HouseV1CompleteRequest, HouseV1CompleteResponse, HouseV1Image,
} from './v1-protocol.js'

export interface HouseConsoleServerOptions {
  dataDir?: string
  staticDir?: string
  warn?(message: string): void
  onError?(error: unknown): void
}

export interface HouseConsoleAddress { address: string; family: string; port: number }

export interface HouseConsoleServer {
  start(config?: HouseConfig['webUi']): Promise<void>
  reconfigure(config: HouseConfig['webUi']): Promise<void>
  address(): HouseConsoleAddress | null
  stop(): Promise<void>
}

/** Creates an isolated House WebUI/API HTTP server bound to the provided core without exposing Node HTTP types. */
export function createHouseConsoleServer(core: HouseCore, options?: HouseConsoleServerOptions): HouseConsoleServer {
  return new InternalHouseHttpServer(core, options)
}
