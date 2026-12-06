import { compareId } from './baker-grid.js'
import { effectiveEntityName, getFurniture, getModularRole } from './catalog.js'
import { adjacentCells, cellKey } from './geometry.js'
import type { Entity, ModularRole, Point, UnitEdge } from './types.js'

type NamedPart = { name: string; measureWord: string }

export interface ModularMemberInput {
  id: string
  catalogId: string
  name: string
  roomId: string
  modularGroup: string
  modularRole: ModularRole
  measureWord: string
  salience: number
  cells: readonly Point[]
  surface?: readonly NamedPart[]
  sort: readonly number[]
}

type Ordered = Pick<ModularMemberInput, 'sort' | 'id'>
export function compareMemberOrder(a: Ordered, b: Ordered) {
  for (let i = 0; i < Math.min(a.sort.length, b.sort.length); i++) {
    const diff = a.sort[i]! - b.sort[i]!
    if (diff) return diff
  }
  return a.sort.length - b.sort.length || compareId(a.id, b.id)
}

export function isModularSurfaceAccessory(entity: Entity, host: Entity | undefined): boolean {
  const entry = getFurniture(entity.catalogId)
  const hostEntry = host ? getFurniture(host.catalogId) : undefined
  return !entity.hidden && entry?.placement === 'surface' && !!entry.modularGroup
    && getModularRole(entity.catalogId) === 'accessory' && !!host && !host.hidden
    && hostEntry?.placement === 'floor' && hostEntry.modularGroup === entry.modularGroup
    && getModularRole(host.catalogId) === 'primary'
}

export function indexModularSurfaces(entities: readonly Entity[], clean = (s: string) => s) {
  const byId = new Map(entities.map(e => [e.id, e]))
  const parents = new Map<string, NamedPart[]>()
  for (const e of entities.filter(e => isModularSurfaceAccessory(e, byId.get(e.parentId)))
    .sort((a, b) => (a.localY ?? 0) - (b.localY ?? 0) || (a.localX ?? 0) - (b.localX ?? 0) || compareId(a.id, b.id))) {
    const entry = getFurniture(e.catalogId)!
    const parts = parents.get(e.parentId) ?? []
    parts.push({ name: clean(effectiveEntityName(e)) || entry.defaultName, measureWord: entry.measureWord ?? '个' })
    parents.set(e.parentId, parts)
  }
  return parents
}

function kind(p: NamedPart) { return JSON.stringify([p.name, p.measureWord]) }

function summarize(parts: readonly NamedPart[]) {
  const rows = new Map<string, { part: NamedPart; count: number }>()
  for (const part of parts) {
    const key = kind(part), row = rows.get(key)
    if (row) row.count++
    else rows.set(key, { part, count: 1 })
  }
  return [...rows.values()].map(({ part, count }) => count === 1 ? part.name : count + part.measureWord + part.name)
}

function describe(primary: string, parts: readonly NamedPart[]) {
  const names = summarize(parts)
  return names.length ? '带' + names.join('、') + '的' + primary : primary
}

// Floor accessories have no parentId pointing to a primary. Follow actual unblocked seams,
// assigning each to the closest primary in member hops; ties use the stable primary order.
function accessoryOwners(members: ModularMemberInput[], primaries: ModularMemberInput[], links: readonly UnitEdge[]) {
  const cells = new Map(members.flatMap(m => m.cells.map(p => [cellKey(p), m] as const)))
  const neighbors = new Map(members.map(m => [m, new Set<ModularMemberInput>()]))
  for (const edge of links) {
    const [left, right] = adjacentCells(edge), a = cells.get(cellKey(left)), b = cells.get(cellKey(right))
    if (a && b) { neighbors.get(a)!.add(b); neighbors.get(b)!.add(a) }
  }
  const queue = [...primaries], owners = new Map(queue.map(m => [m, m]))
  for (const m of queue) for (const neighbor of neighbors.get(m)!) if (!owners.has(neighbor)) {
    owners.set(neighbor, owners.get(m)!)
    queue.push(neighbor)
  }
  return owners
}

export function formatModularGroupNames(members: readonly ModularMemberInput[], links: readonly UnitEdge[] = []) {
  const sorted = [...members].sort(compareMemberOrder)
  const primaries = sorted.filter(m => m.modularRole === 'primary').sort((a, b) => b.salience - a.salience)
  const accessories = sorted.filter(m => m.modularRole === 'accessory')
  const counts = new Map<string, number>()
  for (const m of primaries) counts.set(m.name, (counts.get(m.name) ?? 0) + 1)
  const baseName = [...primaries].sort((a, b) => counts.get(b.name)! - counts.get(a.name)!)[0]!.name
  let label: string
  if (primaries.every(p => p.catalogId === primaries[0]!.catalogId && p.name === primaries[0]!.name)) {
    label = describe((primaries.length > 1 ? '成组' : '') + baseName,
      [...sorted.flatMap(m => m.surface ?? []), ...accessories])
  } else {
    const owners = accessoryOwners(sorted, primaries, links)
    const owned = new Map(primaries.map(p => [p, [] as ModularMemberInput[]]))
    for (const part of accessories) {
      const owner = owners.get(part)
      if (!owner) throw new Error(`Missing modular link for accessory: ${part.id}`)
      owned.get(owner)!.push(part)
    }
    const items = primaries.map(p => {
      const floorParts = owned.get(p)!
      const name = describe(p.name, [
        ...(p.surface ?? []),
        ...floorParts.flatMap(part => part.surface ?? []),
        ...floorParts,
      ])
      return { name, measureWord: p.measureWord }
    })
    label = summarize(items).join('和')
  }
  return { baseName, canvasLabel: label, bakedName: label }
}
