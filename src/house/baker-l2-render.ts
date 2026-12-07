import { DEFAULT_WALL_STYLE, HOUSE_CATALOG } from './catalog.js'
import {
  boxOf, centerOf, compareId, dot, edgeSides, LEFT, minus, OPPOSITE, RIGHT, VECTOR,
  type Direction, type Point,
} from './baker-grid.js'
import type { Room, Scene } from './baker-scene.js'
import { probeEntrance, loopCorners, type Topology, type WallNode } from './baker-l2-topology.js'
import { angle, splitVisibility, type Turn, type Zone } from './baker-l2-visibility.js'
import { assignThings, zonePosition, type Feature, type Thing, type Things } from './baker-l2-items.js'
import type { Index, Items } from './baker-prepass.js'
import { defaultCell, type Entry, type Walkable } from './baker-walkable.js'

import { curvedWalls, deviation, orderLocal, orthogonalWalls, renderThings } from './baker-l2-walls.js'

function simplify(points: Point[], start: number, end: number, output: Point[]): void {
  let threshold = 2, split = -1
  for (let i = start + 1; i < end; i++) {
    const distance = deviation(points[i]!, points[start]!, points[end]!)
    if (distance > threshold) {
      threshold = distance
      split = i
    }
  }
  if (split === -1) output.push(points[start]!)
  else {
    simplify(points, start, split, output)
    simplify(points, split, end, output)
  }
}

export function outlineMetrics(topology: Topology) {
  const edges = topology.outerLoop.edges
  const convex = edges.filter((edge, i) => RIGHT[edges.at(i - 1)!.tangent] === edge.tangent).map(edge => edge.from)
  const first = convex.sort((a, b) => a.y - b.y || a.x - b.x)[0]!
  const corners = loopCorners(topology.outerLoop)
  const start = corners.indexOf(first)
  const points = [...corners.slice(start), ...corners.slice(0, start), first], reduced: Point[] = []
  simplify(points, 0, points.length - 1, reduced)
  if (reduced.length < 3) reduced.splice(0, reduced.length, ...points.slice(0, -1))
  const prev = minus(reduced[0]!, reduced.at(-1)!), next = minus(reduced[1]!, reduced[0]!)
  if (dot(prev, next) >= Math.cos(5 * Math.PI / 180) * Math.hypot(prev.x, prev.y) * Math.hypot(next.x, next.y)) reduced.shift()
  let diagonal = 0, perimeter = 0
  reduced.forEach((p, i) => {
    const { x, y } = minus(reduced[(i + 1) % reduced.length]!, p)
    const length = Math.hypot(x, y)
    perimeter += length
    if (Math.min(Math.abs(x), Math.abs(y)) > Math.tan(Math.PI / 18) * Math.max(Math.abs(x), Math.abs(y))) diagonal += length
  })
  const rdpEdges = reduced.length, diagonalRatio = perimeter ? diagonal / perimeter : 0
  return { rdpEdges, diagonalRatio, isCurvedRoom: rdpEdges >= 6 && diagonalRatio >= .3 }
}

const wallLabel = (wall: WallNode) => wall.name === '中央封闭墙体' ? '中央墙体' : wall.name
const structurePhrase = (wall: WallNode) => wall.kind === 'inner_core' ? wall.name : `一道${wall.name}`
const structurePresence = (wall: WallNode) => wall.name === '天井' ? '是一处天井' : `立着${structurePhrase(wall)}`
const leadStructurePresence = (wall: WallNode) => wall.name === '天井' ? '设有天井' : `立着${structurePhrase(wall)}`
function interiorWalls(zone: Zone, zones: Zone[], topology: Topology, list: Thing[], things: Things): string[] {
  const selected = new Set(zone.keys)
  const wallNames = [['前侧', OPPOSITE[zone.facing]], ['左侧', LEFT[zone.facing]],
    ['右侧', RIGHT[zone.facing]], ['背面', zone.facing]] as const
  const result: string[] = []
  for (const wall of topology.structures) {
    const items = list.filter(item => item.inner?.wall === wall)
    if (!items.length && !wall.units.some(key => edgeSides(key).some(cell => selected.has(cell)))) continue
    if (!items.length) {
      const owner = zones.find(zone => {
        const cells = new Set(zone.keys)
        return wall.units.some(key => edgeSides(key).some(cell => cells.has(cell)))
      })
      if (owner === zone) result.push(`${zonePosition(wall.center, zone, zones.length > 1)}${structurePresence(wall)}`)
      continue
    }
    const holes = items.filter(item => item.feature?.kind === 'inner')
    if (holes.length) result.push(`${wall.name}上${renderThings(holes, things)}`)
    for (const [label, normal] of wallNames) {
      const group = items.filter(item => item.inner?.normal === normal && !holes.includes(item)).sort(orderLocal(zone, zone.facing))
      if (group.length) result.push(`${wall.name}${label}${renderThings(group, things)}`)
    }
  }
  return result
}

function zoneText(scene: Scene, room: Room, walk: Walkable, zone: Zone, zones: Zone[], topology: Topology,
  things: Things, entry: Entry | null, curved: boolean) {
  const list = things.byZone[zone.id]!, outer = list.filter(item => item.outer)
  const exterior = curved ? curvedWalls(scene, topology, things, zone, outer, entry) :
    orthogonalWalls(scene, room, walk, topology, things, zone, outer, entry)
  const interior = interiorWalls(zone, zones, topology, list, things)
  const islands = list.filter(item => !item.outer && !item.inner).sort((a, b) =>
    dot(minus(a.center, b.center), VECTOR[zone.facing]) || dot(minus(a.center, b.center), VECTOR[RIGHT[zone.facing]]) || compareId(a.id, b.id))
  const byPosition = new Map<string, Thing[]>()
  for (const item of islands) {
    if (!byPosition.has(item.position ?? '正中')) byPosition.set(item.position ?? '正中', [])
    byPosition.get(item.position ?? '正中')!.push(item)
  }
  return [...exterior, ...interior, ...[...byPosition].map(([position, group]) =>
    position + renderThings(group, things, { island: true }))].join('；') || '空旷无物'
}

const turnText: Record<Turn, string> = {
  straight: '往里看', turn_left: '向左拐入，面朝里侧看去', turn_right: '向右拐入，面朝里侧看去', turn_back: '折返绕入内侧看去',
}
const branchNames: Record<Turn, string> = { turn_left: '左支', straight: '前支', turn_right: '右支', turn_back: '后支' }

function transitionText(zone: Zone, content: string): string {
  const blocker = zone.blocker ? wallLabel(zone.blocker) : '拐角'
  if (zone.allPortalsBlocked) return `${blocker}后方目前通道受阻，里侧${content}`
  if (zone.activePortals.length >= 2) return `从两侧绕过${blocker}${turnText[zone.turn]}：${content}`
  const parent = zone.parent!, point = zone.activePortals[0]!.point
  if (zone.blocker) {
    const direction = minus(point, zone.blocker.center), x = dot(direction, VECTOR[RIGHT[parent.facing]]), y = dot(direction, VECTOR[parent.facing])
    const end = Math.abs(x) > Math.abs(y) ? x < 0 ? '左侧' : '右侧' : y < 0 ? '前端' : '后端'
    return `从${blocker}${end}绕过${turnText[zone.turn]}：${content}`
  }
  const a = angle(point, parent.position, parent.facing)
  const side = a >= -25 && a <= 25 ? '正前方' : a >= -70 && a < -25 ? '左前方' :
    a > 25 && a <= 70 ? '右前方' : a >= -135 && a < -70 ? '左侧' : a > 70 && a <= 135 ? '右侧' : '后方'
  return `从${side}拐角${turnText[zone.turn]}：${content}`
}

function summarizeDeep(zone: Zone, zones: Zone[], things: Things): string {
  const byTurn = new Map<Turn, Thing[]>()
  for (const child of zones) {
    if (child.depth <= 1) continue
    let branch = child
    while (branch.parent!.depth > 1) branch = branch.parent!
    if (branch.parent !== zone) continue
    if (!byTurn.has(branch.turn)) byTurn.set(branch.turn, [])
    byTurn.get(branch.turn)!.push(...things.byZone[child.id]!)
  }
  const summary = (Object.keys(branchNames) as Turn[]).flatMap(turn => {
    const list = byTurn.get(turn)
    if (!list) return []
    const targets = [...new Set(list.filter(item => item.feature?.target && item.feature.kind !== 'blocked_divider').map(item => item.feature!.target!))]
    const blocked = [...new Set(list.filter(item => item.feature?.kind === 'blocked_divider').map(item => item.feature!.name))]
    const names = list.filter(item => item.item?.placement === 'floor' && !item.item.attachment)
      .sort((a, b) => b.weight - a.weight || compareId(a.id, b.id)).slice(0, 4).map(item => item.item!.display)
    const content = [targets.length ? `通向${targets.join('、')}` : '', names.length ? `摆着${names.join('、')}` : '', ...blocked].filter(Boolean).join('，')
    return [`${branchNames[turn]}深处${content || '为空区'}`]
  })
  return summary.length ? `。继续往里还有多道曲折拐角：${summary.join('；')}` : ''
}

const entryAction: Record<Entry['kind'], string> = {
  main_entrance: '推开入户大门进入', door: '推门进入', open_arch: '拉开玻璃推拉门进入', virtual_divider: '步入',
}

function leadText(room: Room, topology: Topology, things: Things, zones: Zone[], facing: Direction,
  entry: Entry | null, neck: boolean, curved: boolean) {
  const action = entry ? entryAction[entry.kind] : '置身'
  let text = (neck ? action.replace(/进入|步入/, v => `经门廊${v}`) : action) + room.name + (entry ? '' : '内')
  if (!curved && entry && entry.viewUnits.some(key => topology.outerKeys.has(key))) {
    const run = things.runs.find(run => run.units.some(unit => entry.viewUnits.includes(unit.key)))
    if (run && run.units.length >= 5) {
      const R = VECTOR[RIGHT[facing]], min = Math.min(dot(run.units[0]!.from, R), dot(run.units.at(-1)!.to, R))
      const ratio = (dot(entry.point, R) - min) / run.units.length
      if (ratio < .4 || ratio > .6) {
        const side = ratio < .4 ? '左' : '右'
        text += entry.kind === 'virtual_divider' ? `，入口偏靠${side}侧` : `，门开在靠${side}侧`
      }
    }
  }
  const box = boxOf(room.cells, true), x = box.right - box.left, y = box.bottom - box.top
  const depth = Math.max(...zones.map(zone => zone.depth)), wide = facing === 'E' || facing === 'W'
  const ratio = wide ? x / y : y / x, aspect = ratio > 1.4 ? '，房间偏狭长' : ratio < .72 ? '，房间横向偏宽' : ''
  const hasCore = topology.structures.some(wall => wall.name === '中央封闭墙体')
  let mentioned: WallNode | undefined
  if (hasCore) text += '，这是一个回字形环状空间，中央立着封闭墙体'
  else if (depth >= 2) text += '，这是一个多级曲折的异形空间'
  else if (zones.length >= 3) text += '，房间呈凹凸多拐角格局'
  else if (zones.length === 2 && zones[1]!.blockerKind === 'outer_corner') text += '，房间呈 L 型'
  else if (zones.length === 2 && zones[1]!.blocker) {
    mentioned = zones[1]!.blocker
    text += `${aspect}，房内${leadStructurePresence(mentioned)}`
  } else if (curved) text += '，这是一个轮廓近似弧形的不规则空间'
  else if (room.cells.length / (x * y) >= .8) text += aspect
  else text += '，这是一个不规则通透空间'
  const pillarCount = topology.structures.filter(wall => wall.name === '立柱' && wall !== mentioned).length
  const lightwellCount = topology.structures.filter(wall => wall.name === '天井' && wall !== mentioned).length
  if (pillarCount && !hasCore) text += `，房内立着${pillarCount > 1 ? `${pillarCount}根` : ''}立柱`
  if (lightwellCount) {
    text += `，${hasCore || pillarCount || mentioned ? '另' : '房内'}设有${lightwellCount > 1 ? `${lightwellCount}处` : ''}天井`
  }
  if (room.wallStyle !== DEFAULT_WALL_STYLE) text += `，墙面是${HOUSE_CATALOG.wallStyles[room.wallStyle].label}`
  return `${text}。`
}

export function bakeRoomView(scene: Scene, room: Room, walk: Walkable, topology: Topology, opaque: Uint8Array,
  collection: Items, index: Index, features: Feature[], entry: Entry | null, metrics = outlineMetrics(topology)): string {
  const { point, enteredViaNeck } = entry ? probeEntrance(entry, topology) :
    { point: centerOf(defaultCell(room, walk.walkable)), enteredViaNeck: false }
  const facing = entry?.facing ?? 'N'
  const { zones, assigned } = splitVisibility(scene, room, topology, opaque, walk.walkable, point, facing)
  const things = assignThings(scene, room, topology, features, collection, index, zones, assigned, entry)
  const curved = metrics.isCurvedRoom
  const text = (zone: Zone) => zoneText(scene, room, walk, zone, zones, topology, things, entry, curved)
  let result = leadText(room, topology, things, zones, facing, entry, enteredViaNeck, curved)
  result += (zones.length > 1 ? '眼前区域：' : '') + text(zones[0]!)
  const first = zones.filter(zone => zone.depth === 1).sort((a, b) => angle(a.position, point, facing) - angle(b.position, point, facing) || a.id - b.id)
  for (const zone of first) result += `。${transitionText(zone, text(zone))}${summarizeDeep(zone, zones, things)}`
  return result + '。'
}
