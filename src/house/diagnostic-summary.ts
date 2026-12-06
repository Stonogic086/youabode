import pkg from '../../package.json' with { type: 'json' }
import type { HouseDebugState, HouseDiagnosticSummary } from '../house-web/core/log-protocol.js'
import { worldStatus } from './fsm.js'
import type { HouseData } from './storage.js'

export function diagnosticSummary(data: HouseData, now: number, ready: boolean, features: readonly string[],
  debug: HouseDebugState): HouseDiagnosticSummary {
  const scopes = Object.values(data.l2Mailbox?.scopes ?? {}).filter(scope => scope.expiresAt > now)
  return {
    version: pkg.version, nodeVersion: process.version, platform: process.platform, arch: process.arch,
    apiMajor: 1, ready, features: [...features],
    publishedRev: data.blueprint?.revision ?? null, roomCount: Object.keys(data.baked?.rooms ?? {}).length,
    scheduleEnabled: Boolean(data.config.enabled && data.schedule?.slots.length), dnd: worldStatus(data).dnd,
    activeSessions: scopes.length,
    pendingCount: scopes.reduce((sum, scope) => sum + scope.messages.filter(message => message.expiresAt > now).length, 0),
    debug,
  }
}
