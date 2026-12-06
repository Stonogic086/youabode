import type { AdapterDiagnosticInfo, HouseDiagnosticSummary, HouseLogEntry } from './log-protocol.js'

export const HOUSE_LOG_MAX_BYTES: 1_887_436
export function formatDiagnosticLog(options: {
  summary: HouseDiagnosticSummary | null
  coreEntries: readonly HouseLogEntry[]
  adapterInfo?: AdapterDiagnosticInfo
  adapterEntries: readonly HouseLogEntry[]
  maxBytes?: number
  now?: Date
}): { filename: string; text: string }
