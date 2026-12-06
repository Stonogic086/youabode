import { rotationFacing } from './geometry.js'
import { compareId, edgeBox, edgeFacing, edgeMidpoint, edgeSides, lineVisible, move, OPPOSITE, shapeDistance, VECTOR,
  type Box, type Point } from './baker-grid.js'
import { attachmentPhrases, countByKey, interiorSample, isWindow, type Feature } from './baker-l2-items.js'
import type { Topology } from './baker-l2-topology.js'
import { angle } from './baker-l2-visibility.js'
import { itemDistance, type Item } from './baker-prepass.js'
import type { Room } from './baker-scene.js'

interface Candidate {
  id: string
  name: string
  point: Point
  distance: number
  weight: number
  window: boolean
  mergeKey?: string
  noun?: string
  measureWord?: string
}
const byPriority = (a: Candidate, b: Candidate) => b.weight - a.weight || a.distance - b.distance || compareId(a.id, b.id)
const distinctByPriority = (candidates: Candidate[]) =>
  countByKey(candidates.sort(byPriority), candidate => candidate.mergeKey ?? candidate.id).map(({ value }) => value)

function nearestVisible(source: Item, samples: Array<{ point: Point; box: Box }>, opaque: Uint8Array) {
  let best: { point: Point; distance: number } | undefined
  for (const { point, box } of samples) {
    const distance = shapeDistance(source.box, box, source.exact)
    if (distance > 6 || (best && distance >= best.distance) || !lineVisible(source.center, point, opaque)) continue
    best = { point, distance }
  }
  return best
}

export function bakeFurnitureViews(room: Room, anchors: Item[], items: Item[], features: Feature[],
  topology: Topology, opaque: Uint8Array, selectedAnchorId?: string): Record<string, string> {
  const result: Record<string, string> = Object.create(null)
  const mounted = items.filter(item => item.placement === 'wall')
  const openings = features.filter(feature => feature.kind !== 'outside' && feature.kind !== 'inner' && feature.kind !== 'blocked_divider')
  for (const item of anchors) {
    if (selectedAnchorId !== undefined && item.id !== selectedAnchorId) continue
    const candidates: Candidate[] = []
    for (const next of [...anchors, ...mounted]) {
      if (next === item) continue
      const distance = itemDistance(item, next)
      if (distance > 6 || !lineVisible(item.center, next.center, opaque)) continue
      const measureWord = next.measureWord ?? '个'
      candidates.push({ id: next.id, name: next.display, point: next.center, distance, weight: next.salience, window: false,
        ...(next.placement === 'wall' && { mergeKey: JSON.stringify(['item', next.name, measureWord]), noun: next.name, measureWord }) })
    }
    for (const feature of openings) {
      const samples = feature.units.map(key => {
        const cell = edgeSides(key).find(side => room.cellSet.has(side))!
        return { point: move(edgeMidpoint(key), VECTOR[edgeFacing(key, cell)], .05), box: edgeBox(key) }
      })
      const near = nearestVisible(item, samples, opaque)
      const { kind, noun, measureWord } = feature
      if (near) candidates.push({ ...near, id: feature.id, name: feature.name, point: feature.center,
        weight: feature.weight, window: isWindow(feature),
        ...(measureWord && noun && { mergeKey: JSON.stringify(['opening', kind, noun, measureWord]), noun, measureWord }) })
    }
    for (const wall of topology.structures) {
      const near = nearestVisible(item, interiorSample(wall, item.center), opaque)
      if (near) candidates.push({ ...near, id: wall.id, name: wall.name, point: wall.center, weight: 50, window: false })
    }
    const away = item.viewFacing === 'away', rotation = rotationFacing(item.rotation)
    const facing = away ? rotation : OPPOSITE[rotation]
    const clauses = [away ? `你坐到${item.display}上` : `你来到${item.display}前，面朝${item.display}`]
    const attachments = attachmentPhrases(item, () => true, child => child.display)
    // Near-view convention puts surface contents before adjacent floor items.
    if (item.surface.some(child => !child.absorbedByModularGroup)) clauses.push(attachments.pop()!)
    clauses.push(...attachments)
    const sectorCandidates: Candidate[][] = [[], [], [], []]
    candidates.sort((a, b) => a.distance - b.distance || b.weight - a.weight || compareId(a.id, b.id))
    for (const next of candidates) {
      const A = angle(next.point, item.center, facing)
      const i = Math.abs(A) <= 45 ? 0 : A >= -135 && A < -45 ? 1 : A > 45 && A <= 135 ? 2 : 3
      sectorCandidates[i]!.push(next)
    }
    const labels = ['前方', '左手边', '右手边', '身后']
    const active = sectorCandidates.slice(0, 3).some(sector => sector.length) ? [0, 1, 2] : [3]
    for (const i of active) {
      const sector = sectorCandidates[i]!, near = sector[0]
      if (!near) continue
      const name = (candidate: Candidate) => {
        if (!candidate.mergeKey) return candidate.name
        const count = sector.filter(next => next.mergeKey === candidate.mergeKey && (next.distance <= 1) === (candidate.distance <= 1)).length
        return count >= 2 ? `${count}${candidate.measureWord}${candidate.noun}` : candidate.name
      }
      const adjacent = near.distance <= 1
      const verb = i === 0 && near.window ? adjacent ? '正对着' : '对着' : adjacent ? '紧挨着' : '不远处是'
      if (i === 0 && !adjacent && !near.window) {
        const extra = distinctByPriority(sector.filter(next => next !== near && next.distance > 1 && next.weight > 50 &&
          !next.window && (!near.mergeKey || next.mergeKey !== near.mergeKey))).slice(0, 1)
        clauses.push(`${labels[i]}${verb}${[near, ...extra].map(name).join('和')}`)
        continue
      }
      clauses.push(`${labels[i]}${verb}${name(near)}`)
      if (i === 0 && adjacent) {
        const far = distinctByPriority(sector.filter(next => next.distance > 1 && next.weight > 50)).slice(0, 2)
        if (far.length) clauses.push(`再往前是${far.map(name).join('和')}`)
      }
    }
    result[item.id] = clauses.join('，') + '。'
  }
  return result
}
