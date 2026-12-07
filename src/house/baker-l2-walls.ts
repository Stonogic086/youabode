import { HOUSE_CATALOG } from './catalog.js'
import { compareId, dot, edgeSides, LEFT, minus, OPPOSITE, RIGHT, VECTOR, type Direction, type Point } from './baker-grid.js'
import { angle, type Zone } from './baker-l2-visibility.js'
import type { Topology } from './baker-l2-topology.js'
import { attachmentPhrases, countByKey, countItemNames, isWindow, parenthetical, type Thing, type Things } from './baker-l2-items.js'
import type { Item } from './baker-prepass.js'
import type { Room, Scene } from './baker-scene.js'
import type { Entry, Walkable } from './baker-walkable.js'

export function deviation(p: Point, a: Point, b: Point): number {
  const ap = minus(p, a), ab = minus(b, a), d2 = dot(ab, ab)
  if (!d2) return Math.hypot(ap.x, ap.y)
  const t = Math.max(0, Math.min(1, dot(ap, ab) / d2))
  return Math.hypot(ap.x - ab.x * t, ap.y - ab.y * t)
}

export const orderLocal = (zone: Zone, axis: Direction, sign = 1) => (a: Thing, b: Thing) =>
  sign * dot(minus(a.center, b.center), VECTOR[axis]) || b.weight - a.weight || compareId(a.id, b.id)
const cornerPrefix = (corner?: boolean) => corner ? '墙角的' : ''
const childCornerPrefix = (things: Things) => (child: Item) => cornerPrefix(things.byId.get(child.id)?.corner)

function itemName(thing: Thing, things: Things): string {
  const item = thing.item!
  const prefix = childCornerPrefix(things)
  return cornerPrefix(thing.corner) + item.display + parenthetical(attachmentPhrases(item,
    child => things.byId.get(child.id)?.zone === thing.zone, child => prefix(child) + child.display, prefix))
}

function nearPhrase(near: Item[] | undefined, things: Things): string {
  if (!near?.length) return ''
  const prefix = childCornerPrefix(things)
  return parenthetical([`旁有${countItemNames(near, child => prefix(child) + child.display, prefix)}`])
}

function featureName(thing: Thing, things: Things): string {
  return thing.feature!.name + nearPhrase(thing.near, things)
}

function words(thing: Thing, things: Things, island: boolean, scene?: Scene): [string, string] {
  if (thing.item) {
    const label = itemName(thing, things)
    if (thing.item.placement === 'wall') return ['挂着', label]
    const detached = (thing.wallDistance ?? 0) > 0
    if (thing.outer && scene) {
      const kind = scene.edges.get(thing.outer.key)?.kind
      if (kind === 'railing') return [detached ? '栏杆近旁摆着' : '靠栏杆摆着', label]
      if (kind === 'glass_partition') return [detached ? '玻璃隔断近旁摆着' : '靠玻璃隔断摆着', label]
      if (kind === 'virtual_divider') return ['靠交界处摆着', label]
    }
    return [island ? '摆着' : detached ? '近旁摆着' : '靠着', label]
  }
  if (isWindow(thing.feature!)) return ['开着', `一扇${featureName(thing, things)}`]
  return [thing.feature!.kind === 'inner' ? '开着' : '', featureName(thing, things)]
}

function joinWords(sequence: Array<[string, string]>): string {
  let previous: string | undefined
  return sequence.map(([verb, label]) => {
    const piece = previous === undefined ? verb + label : verb && verb === previous ? `、${label}` : `，${verb}${label}`
    previous = verb
    return piece
  }).join('')
}

export function renderThings(list: Thing[], things: Things, { island = false, scene, fused }: {
  island?: boolean; scene?: Scene; fused?: ReadonlyMap<Thing, Thing[]>
} = {}): string {
  const sequence = list.map(thing => {
    const fusion = fused?.get(thing), { feature, item } = thing
    if (fusion) {
      const name = feature!.name
      return {
        verb: '',
        label: `开着一扇${featureName(thing, things)}，${name}前${joinWords(fusion.map(child =>
          [(child.wallDistance ?? 0) > 0 ? '摆着' : '靠着', itemName(child, things)]))}`,
      }
    }
    const [verb, label] = words(thing, things, island, scene)
    if (feature?.measureWord && feature.noun && !thing.near?.length) {
      const { kind, noun, measureWord } = feature
      return { verb, label, key: JSON.stringify(['opening', verb, kind, noun, measureWord]), noun, measureWord }
    }
    if (item && (item.placement === 'wall' || item.placement === 'floor' && item.attachment &&
        !item.small.length && !item.surface.some(child => !child.absorbedByModularGroup))) {
      const prefix = cornerPrefix(thing.corner), noun = item.name, measureWord = item.measureWord ?? '个'
      return { verb, label, key: JSON.stringify(['item', verb, prefix, noun, measureWord]), prefix, noun, measureWord }
    }
    return { verb, label }
  })
  return joinWords(countByKey(sequence, value => value.key).map(({ value, count }) => [
    value.verb, count === 1 ? value.label : `${value.prefix ?? ''}${count}${value.measureWord}${value.noun}`,
  ]))
}

function windowFusion(list: Thing[], things: Things, scene: Scene): string {
  const fused = new Map<Thing, Thing[]>(), hidden = new Set<Thing>()
  for (const item of list) {
    if (item.item?.placement !== 'floor') continue
    const normal = item.outer!.normal, R = VECTOR[RIGHT[normal]]
    const box = item.item.wallAnchor?.box ?? item.item.box
    const slice = (a: Point, b: Point) => [dot(a, R), dot(b, R)].sort((a, b) => a - b)
    const f = slice({ x: box.left, y: box.top }, { x: box.right, y: box.bottom })
    for (const window of list) {
      const feature = window.feature
      if (!feature || !isWindow(feature) || window.outer?.normal !== normal ||
          dot(window.outer.from, VECTOR[normal]) !== dot(item.outer!.from, VECTOR[normal])) continue
      const opening = scene.openings.get(window.outer!.key)!
      const end = { x: opening.x + (opening.axis === 'h' ? opening.span : 0), y: opening.y + (opening.axis === 'v' ? opening.span : 0) }
      const w = slice(opening, end)
      const fraction = (Math.min(f[1]!, w[1]!) - Math.max(f[0]!, w[0]!)) / Math.min(f[1]! - f[0]!, w[1]! - w[0]!)
      if (fraction < .5) continue
      if (!fused.has(window)) fused.set(window, [])
      fused.get(window)!.push(item)
      hidden.add(item)
      break
    }
  }
  return renderThings(list.filter(item => !hidden.has(item)), things, { scene, fused })
}

export function orthogonalWalls(scene: Scene, room: Room, walk: Walkable, topology: Topology, things: Things,
  zone: Zone, entries: Thing[], entry: Entry | null): string[] {
  const F = zone.facing, R = RIGHT[F], entrySide = entry?.viewUnits.some(key => topology.outerKeys.has(key))
  const groups: Array<[Direction, string, Direction, number]> = [
    [R, '左手边墙', F, 1], [OPPOSITE[F], '正对面墙', R, 1], [LEFT[F], '右手边墙', F, -1],
    [F, zone.depth ? '拐口这侧墙' : entrySide ? '进门这侧墙' : '身后外墙', R, -1],
  ]
  const result: string[] = [], zoneCells = new Set(zone.keys)
  for (const [normal, label, axis, sign] of groups) {
    let list = entries.filter(item => item.outer?.normal === normal).sort(orderLocal(zone, axis, sign))
    const units = topology.outerLoop.edges.filter(edge => edge.normal === normal && edgeSides(edge.key).some(cell => zoneCells.has(cell)))
    if (!units.length) continue
    const kind = scene.edges.get(units[0]!.key)?.kind
    const allKind = units.every(unit => scene.edges.get(unit.key)?.kind === kind)
    const direction = label.replace(/墙$/, '')
    if (allKind && (kind === 'railing' || kind === 'glass_partition') && !units.some(unit => scene.openings.has(unit.key))) {
      result.push(`${direction}${HOUSE_CATALOG.edges[kind].label}${list.length ? `，${windowFusion(list, things, scene)}` : ''}`)
      continue
    }
    if (allKind && kind === 'virtual_divider') {
      const link = walk.transitionByEdge.get(units[0]!.key)
      const same = link && units.every(unit => walk.transitionByEdge.get(unit.key) === link && link.clearUnits.includes(unit.key))
      if (same) {
        const neighbor = scene.roomById.get(link.roomA === room.id ? link.roomB : link.roomA)!
        const opening = list.find(thing => thing.feature?.id === link.id)
        list = list.filter(thing => thing !== opening)
        if (entry?.id !== link.id || list.length) result.push(`${direction}与${neighbor.name}开放式相连` +
          nearPhrase(opening?.near, things) +
          (list.length ? `，${windowFusion(list, things, scene)}` : ''))
        continue
      }
    }
    if (!list.length) continue
    if (normal === F && entry && !zone.depth && entrySide) {
      const split = dot(entry.point, VECTOR[R])
      const left = list.filter(item => dot(item.center, VECTOR[R]) < split)
      const right = list.filter(item => dot(item.center, VECTOR[R]) >= split)
      const parts = [[left, '门左手边'], [right, '门右手边']] as const
      result.push(`${label}的${parts.flatMap(([items, side]) => items.length ? [`${side}${windowFusion(items, things, scene)}`] : []).join('，')}`)
    } else result.push(label + windowFusion(list, things, scene))
  }
  return result
}

export function curvedWalls(scene: Scene, topology: Topology, things: Things, zone: Zone,
  entries: Thing[], entry: Entry | null): string[] {
  const loop = topology.outerLoop.edges
  const distances = new Map(loop.map((edge, i) => [edge.key, i]))
  const p = entry?.point ?? zone.position
  const first = loop.reduce((best, edge) => deviation(p, edge.from, edge.to) < deviation(p, best.from, best.to) ? edge : best)
  const start = distances.get(first.key)!
  const groups: Array<{ name: string; items: Thing[] }> = []
  const names = ['左侧环墙', '正对面环墙', '右侧环墙', '门侧环墙']
  const s = (thing: Thing) => (distances.get(thing.outer!.key)! - start + loop.length) % loop.length
  const seenNames = new Set<string>()
  for (const item of entries.sort((a, b) => s(a) - s(b) || b.weight - a.weight || compareId(a.id, b.id))) {
    const A = angle(item.center, zone.center, zone.facing)
    const name = names[A >= -135 && A < -45 ? 0 : A >= -45 && A <= 45 ? 1 : A > 45 && A <= 135 ? 2 : 3]!
    const previous = groups.at(-1)
    if (previous?.name === name || name !== '门侧环墙' && seenNames.has(name)) previous!.items.push(item)
    else {
      seenNames.add(name)
      groups.push({ name, items: [item] })
    }
  }
  if (groups.length > 1 && groups[0]!.name === '门侧环墙') {
    const head = groups.shift()!
    if (groups.at(-1)!.name === head.name) groups.at(-1)!.items.push(...head.items)
    else groups.push(head)
  }
  return groups.map(group => group.name + windowFusion(group.items, things, scene))
}
