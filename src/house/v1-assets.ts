import { randomBytes } from 'node:crypto'
import type { HouseCore } from './core.js'
import { renderHouseL3Png } from './http-l3-png.js'
import { HouseV1Error, type HouseV1Image } from './v1-protocol.js'

const ttl = 5 * 60_000
const maxHandles = 1024
const maxBytes = 4 * 1024 * 1024

/** Each handler has one authorized house/credential. Handles never name files or external URLs. */
export function createHouseV1Assets(core: HouseCore, now: () => number) {
  const handles = new Map<string, { rev: number; expiresAt: number }>()
  const missing = () => new HouseV1Error(404, 'asset_not_found')
  return {
    issue(rev: number): HouseV1Image {
      const at = now()
      for (const [id, row] of handles) if (row.expiresAt <= at) handles.delete(id)
      if (handles.size >= maxHandles) handles.delete(handles.keys().next().value!)
      const id = randomBytes(24).toString('base64url')
      handles.set(id, { rev, expiresAt: at + ttl })
      return { id, mimeType: 'image/png' }
    },
    async get(id: string): Promise<Buffer> {
      const handle = handles.get(id)
      if (!handle || handle.expiresAt <= now()) throw missing()
      const { publishedBlueprint, bakedHouse } = await core.bootstrap()
      if (!publishedBlueprint || !bakedHouse || publishedBlueprint.revision !== handle.rev) throw missing()
      const bytes = renderHouseL3Png(publishedBlueprint, bakedHouse)
      if (!bytes || bytes.length > maxBytes || handle.expiresAt <= now()) throw missing()
      return bytes
    },
  }
}
