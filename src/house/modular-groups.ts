import { avg, boxCenter, boxOf } from './baker-grid.js'
import { effectiveEntityName, effectiveSalience, getFurniture, getModularRole } from './catalog.js'
import { cellKey, edgeBetween, entityWorldCells, neighbors4, unitEdgeKey, unitEdges } from './geometry.js'
import { compareMemberOrder, formatModularGroupNames, indexModularSurfaces, isModularSurfaceAccessory, type ModularMemberInput } from './modular-names.js'
import type { Entity, Floor, UnitEdge } from './types.js'

export { compareMemberOrder, formatModularGroupNames, type ModularMemberInput } from './modular-names.js'

export interface ModularCluster {
  members: ModularMemberInput[]
  links: UnitEdge[]
}

export function resolveModularClusters(inputs: readonly ModularMemberInput[], blockedEdgeKeys?: ReadonlySet<string>) {
  const ordered = inputs.filter(m => m.roomId && m.roomId !== 'r_unassigned' && m.modularGroup && m.cells.length)
    .sort(compareMemberOrder)
  const byCell = new Map<string, ModularMemberInput>()
  for (const m of ordered) for (const cell of m.cells) byCell.set(cellKey(cell), m)
  const seen = new Set<ModularMemberInput>(), clusters: ModularCluster[] = []
  for (const first of ordered) {
    if (seen.has(first)) continue
    const members = [first], links: UnitEdge[] = []
    seen.add(first)
    for (const m of members) for (const cell of m.cells) for (const p of neighbors4(cell)) {
      const next = byCell.get(cellKey(p))
      if (!next || next === m || next.roomId !== m.roomId || next.modularGroup !== m.modularGroup) continue
      const edge = edgeBetween(cell, p)
      if (blockedEdgeKeys?.has(unitEdgeKey(edge))) continue
      if (cell.x < p.x || cell.y < p.y) links.push(edge)
      if (seen.has(next)) continue
      members.push(next)
      seen.add(next)
    }
    if (members.length >= 2 && members.some(m => m.modularRole === 'primary')) {
      clusters.push({ members: members.sort(compareMemberOrder), links })
    }
  }
  return clusters
}

export function computeClusterLabelAnchor({ members }: ModularCluster) {
  const cells = members.flatMap(m => m.cells), mixed = members.some(m => m.modularRole === 'accessory')
  const mean = avg(mixed ? members.filter(m => m.modularRole === 'primary').flatMap(m => m.cells) : cells)
  const anchor = { x: mean.x + .5, y: mean.y + .5 }
  if (mixed || cells.some(p => p.x === Math.floor(anchor.x) && p.y === Math.floor(anchor.y))) {
    return { anchor, box: boxOf(cells, true) }
  }
  const boxes = members.map(m => boxOf(m.cells, true))
  const distance = (b: typeof boxes[number]) => Math.hypot(anchor.x - boxCenter(b).x, anchor.y - boxCenter(b).y)
  const box = boxes.reduce((best, b) => distance(b) < distance(best) ? b : best)
  return { anchor: boxCenter(box), box }
}

export function withPreviewEntity(entities: Entity[], ghost?: Entity) {
  return ghost ? [...entities.filter(e => e.id !== ghost.id), ghost] : entities
}

export function resolveFloorModularGroups(floor: Floor, roomByCell: ReadonlyMap<string, { id: string }>, ghost?: Entity) {
  const entities = withPreviewEntity(floor.entities, ghost), surfaces = indexModularSurfaces(entities)
  const inputs = entities.flatMap(e => {
    const entry = getFurniture(e.catalogId)
    if (e.hidden || entry?.placement !== 'floor' || !entry.modularGroup) return []
    const cells = entityWorldCells(e)
    if (!cells.length) return []
    const roomId = roomByCell.get(cellKey(cells[0]!))?.id ?? e.parentId
    if (roomByCell.size ? cells.some(p => roomByCell.get(cellKey(p))?.id !== roomId) : !floor.roomSeeds.some(s => s.id === roomId)) return []
    return [{ id: e.id, catalogId: e.catalogId, name: effectiveEntityName(e), surface: surfaces.get(e.id), cells, sort: [e.y!, e.x!],
      roomId, modularGroup: entry.modularGroup,
      modularRole: getModularRole(e.catalogId), measureWord: entry.measureWord ?? '个', salience: effectiveSalience(e) }]
  })
  const blocked = new Set(floor.edges.flatMap(edge => unitEdges(edge).map(unitEdgeKey)))
  const groups = resolveModularClusters(inputs, blocked).map(cluster => ({ ...computeClusterLabelAnchor(cluster),
    memberIds: cluster.members.map(m => m.id), links: cluster.links, canvasLabel: formatModularGroupNames(cluster.members, cluster.links).canvasLabel,
    absorbedSurfaceIds: [] as string[] }))
  const groupByEntityId = new Map(groups.flatMap(g => g.memberIds.map(id => [id, g] as const)))
  const byId = new Map(entities.map(e => [e.id, e]))
  const absorbedSurfaceIds = new Set<string>()
  for (const e of entities) {
    const group = groupByEntityId.get(e.parentId)
    if (!group || !isModularSurfaceAccessory(e, byId.get(e.parentId))) continue
    group.absorbedSurfaceIds.push(e.id)
    absorbedSurfaceIds.add(e.id)
  }
  return { groups, groupByEntityId, absorbedSurfaceIds }
}
