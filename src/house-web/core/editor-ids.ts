import type { Blueprint, Floor } from '../../house/types.ts'

const floorIdPrefixes = { edge: 'e', opening: 'op', room: 'r' } as const
export type FloorIdKind = keyof typeof floorIdPrefixes

type FloorMarks = Record<FloorIdKind, number>

function sequence(id: string, prefix?: string): number {
  const match = /^(.*)_(\d+)$/.exec(id)
  if (!match || (prefix !== undefined && match[1] !== prefix)) return 0
  const n = Number(match[2])
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

function nextSequence(n: number): number {
  if (n >= Number.MAX_SAFE_INTEGER) throw new RangeError('House ID space exhausted')
  return n + 1
}

function maxId(items: readonly { id: string }[], prefix: string, high: number): number {
  return items.reduce((max, { id }) => Math.max(max, sequence(id, prefix)), high)
}

function floorMarks(floor: Floor): FloorMarks {
  const marks = floor.idHighWaterMarks
  return {
    edge: maxId(floor.edges, floorIdPrefixes.edge, marks?.edge ?? 0),
    opening: maxId(floor.openings, floorIdPrefixes.opening, marks?.opening ?? 0),
    room: maxId(floor.roomSeeds, floorIdPrefixes.room, marks?.room ?? 0),
  }
}

export function allocateFloorId(floor: Floor, kind: FloorIdKind): { id: string; floor: Floor } {
  const number = nextSequence(floorMarks(floor)[kind])
  return {
    id: `${floorIdPrefixes[kind]}_${number}`,
    floor: { ...floor, idHighWaterMarks: { ...floor.idHighWaterMarks, [kind]: number } },
  }
}

export function retainFloorIds(next: Floor, ...history: Floor[]): Floor {
  const marks: NonNullable<Floor['idHighWaterMarks']> = {}
  for (const floor of [next, ...history]) {
    const observed = floorMarks(floor)
    for (const kind of Object.keys(floorIdPrefixes) as FloorIdKind[]) {
      if (observed[kind] > (marks[kind] ?? 0)) marks[kind] = observed[kind]
    }
  }
  const stored = next.idHighWaterMarks
  if ((Object.keys(floorIdPrefixes) as FloorIdKind[]).every(kind => (stored?.[kind] ?? 0) === (marks[kind] ?? 0))) return next
  return { ...next, idHighWaterMarks: marks }
}

function entityMarks(blueprints: Blueprint[]): Record<string, number> {
  const marks: Record<string, number> = Object.create(null)
  const remember = (key: string, seq: number) => {
    if (Number.isSafeInteger(seq) && seq > (marks[key] ?? 0)) marks[key] = seq
  }
  for (const blueprint of blueprints) {
    for (const [key, seq] of Object.entries(blueprint.meta.entityIdHighWaterMarks ?? {})) remember(key, seq)
    for (const { id, catalogId } of blueprint.floors[0].entities) {
      const number = sequence(id)
      if (number) {
        remember(catalogId, number)
        remember(id.slice(0, id.lastIndexOf('_')), number)
      }
    }
  }
  return marks
}

/** Compute a candidate ID without consuming it. Only applying a placement advances history. */
export function nextEntityId(blueprint: Blueprint, catalogId: string): string {
  return `${catalogId}_${nextSequence(entityMarks([blueprint])[catalogId] ?? 0)}`
}

/** Retain numbers across imports, draft reloads and undo/redo while preserving any IDs supplied by an import. */
export function retainEditorIds(next: Blueprint, ...history: Blueprint[]): Blueprint {
  const marks = entityMarks([next, ...history])
  const stored = next.meta.entityIdHighWaterMarks
  const same = Object.keys(marks).length === Object.keys(stored ?? {}).length
    && Object.entries(marks).every(([id, n]) => stored?.[id] === n)
  const floor = retainFloorIds(next.floors[0], ...history.map(blueprint => blueprint.floors[0]))
  if (same && floor === next.floors[0]) return next
  return { ...next, meta: same ? next.meta : { ...next.meta, entityIdHighWaterMarks: marks }, floors: [floor] }
}

/** Track IDs removed by any operation, even when the incoming draft predates high-water marks. */
export function replaceEditorFloor(blueprint: Blueprint, floor: Floor): Blueprint {
  if (blueprint.floors[0] === floor) return blueprint
  return retainEditorIds({ ...blueprint, floors: [floor] }, blueprint)
}
